/**
 * The Log's reads: days, sittings, months and weigh-ins of a date range, the
 * foods usual at a time of day, and the food a typed word means. SQLite does
 * the sums, the grouping and the ranking.
 */

import type { CalorieEntry, FoodItem, ReadModelSession } from '@hearthlog/sdk/data';
import { withTimeout } from '@hearthlog/sdk/data';
import { sql, type RawBuilder } from 'kysely';
import { shiftLocalDate } from '../calories/logic.js';
import { foldedFoodText, foodSearchTerm } from './food-text.js';

const DB_TIMEOUT_MS = 5000;

/**
 * The portion label that marks "the rest of the day, roughly". An entry with
 * it and no library food is an estimate, and its day reads as about right.
 */
export const ESTIMATE_PORTION = 'estimate';

/** Foods logged within this many minutes of each other were one sitting. */
const SITTING_MINUTES = 45;
/** How far back the usual foods look: long enough to survive a break in logging. */
const USUAL_DAYS = 180;

/** What one day adds up to. Only days with something logged have a row. */
export interface LogDay {
    date: string;
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    entries: number;
    /** The part of the calories that is an estimate for food not listed. */
    estimate: number;
    /** Entries with energy but no nutrients, so the day's protein is a lower bound. */
    energyOnly: number;
    /** The goal in force that day; zero without one. */
    goal: number;
}

/** An entry with its sitting's number within the day, first sitting 1. */
export type LogEntry = CalorieEntry & { sitting: number };

/** A day's last weigh-in. */
export interface LogWeighIn {
    id: string;
    date: string;
    weight: number;
}

/** A weigh-in beside the one before it. */
export interface WeighInStep {
    id: string;
    date: string;
    weight: number;
    heightCm: number | null;
    /** Since the one before; null for the first. */
    change: number | null;
    previous: string | null;
    /** Days with food logged after the one before, up to this one. */
    loggedDays: number | null;
}

/** A month's finished days: today is left out, since it is still being eaten. */
export interface LogMonth {
    month: string;
    days: number;
    averageCalories: number;
}

/** A food logged before near a time of day, as its latest entry. */
export type UsualEntry = CalorieEntry & { uses: number };

/** 0 the whole name, 1 its start, 2 the start of a word in it, 3 only somewhere inside. */
export type MatchCloseness = 0 | 1 | 2 | 3;

export type FoodMatch = FoodItem & { uses: number; closeness: MatchCloseness };

export interface FoodMatches {
    foods: FoodMatch[];
    /** Earlier entries with a name but no library food, each as its latest one. */
    named: Array<CalorieEntry & { closeness: MatchCloseness }>;
}

/** A library food with how it has been eaten. */
export type LibraryFood = FoodItem & {
    uses: number;
    /** The latest day it was logged. */
    lastDate: string | null;
    /** The latest amount: grams and its name, empty for a food never logged. */
    lastGrams: number;
    lastPortion: string;
};

export const LIBRARY_GROUPS = ['all', 'month', 'once', 'never', 'favorite'] as const;
/** All of them, those eaten in the last 30 days, once, never, or starred. */
export type LibraryGroup = (typeof LIBRARY_GROUPS)[number];
export type LibraryCounts = Record<LibraryGroup, number>;

export const LIBRARY_COLUMNS = ['name', 'calories', 'protein', 'carbs', 'fat', 'uses', 'last'] as const;
export type LibraryColumn = (typeof LIBRARY_COLUMNS)[number];
export interface LibrarySort { column: LibraryColumn; desc: boolean }

function toNumber(value: number | string | null | undefined): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

const day = sql<string>`substr(trim(logged_at), 1, 10)`;
const minuteOfDay = sql<number>`(CAST(substr(trim(logged_at), 12, 2) AS INTEGER) * 60 + CAST(substr(trim(logged_at), 15, 2) AS INTEGER))`;
const isEstimate = sql<boolean>`(portion_label = ${ESTIMATE_PORTION} AND food_item_id = '')`;
const usualKey = sql<string>`CASE WHEN food_item_id != '' THEN food_item_id ELSE lower(trim(name)) END`;

export function createLogRepository(session: ReadModelSession) {
    /** The foods a search leaves, each with its uses and its latest entry. */
    function library(search: string): RawBuilder<unknown> {
        const words = foodSearchTerm(search).split(/\s+/).filter(Boolean).map((word) => word.replace(/[\\%_]/g, (character) => `\\${character}`));
        const fits = words.length === 0 ? sql`TRUE` : sql.join(words.map((word) => sql`folded LIKE ${`%${word}%`} ESCAPE '\\'`), sql` AND `);
        return sql`WITH eaten AS (
                SELECT food_item_id, logged_at, quantity_g, portion_label,
                    COUNT(*) OVER (PARTITION BY food_item_id) AS uses,
                    ROW_NUMBER() OVER (PARTITION BY food_item_id ORDER BY logged_at DESC, id DESC) AS recency
                FROM ${session.table('calorie_entries')} AS entries WHERE food_item_id != ''
            ),
            names AS MATERIALIZED (
                SELECT id, ${words.length === 0 ? sql`''` : foldedFoodText(sql<string>`name || ' ' || COALESCE(brand, '')`)} AS folded
                FROM ${session.table('food_items')} AS food_items
            ),
            library AS (
                SELECT foods.*, COALESCE(eaten.uses, 0) AS uses, substr(eaten.logged_at, 1, 10) AS "lastDate",
                    COALESCE(eaten.quantity_g, 0) AS "lastGrams", COALESCE(eaten.portion_label, '') AS "lastPortion"
                FROM names JOIN ${session.table('food_items')} AS foods ON foods.id = names.id
                LEFT JOIN eaten ON eaten.food_item_id = foods.id AND eaten.recency = 1
                WHERE ${fits}
            )`;
    }

    function inGroup(group: LibraryGroup, today: string): RawBuilder<unknown> {
        switch (group) {
            case 'month': return sql`"lastDate" > ${shiftLocalDate(today, -30)}`;
            case 'once': return sql`uses = 1`;
            case 'never': return sql`uses = 0`;
            case 'favorite': return sql`favorite`;
            default: return sql`TRUE`;
        }
    }

    /**
     * Entries of a range with their sitting. A sitting starts after a pause, or
     * where meals of one day were all written down at the same minute.
     */
    function sittings(from: string, endExclusive: string): RawBuilder<unknown> {
        return sql`
            SELECT stepped.*, SUM(starts) OVER (
                PARTITION BY day ORDER BY rough, logged_at, meal_rank, created_at, id ROWS UNBOUNDED PRECEDING
            ) AS sitting
            FROM (
                SELECT placed.*, CASE
                    WHEN LAG(minute) OVER in_order IS NULL OR rough THEN 1
                    WHEN minute - LAG(minute) OVER in_order > ${SITTING_MINUTES} THEN 1
                    WHEN minute = LAG(minute) OVER in_order AND meal_rank != LAG(meal_rank) OVER in_order THEN 1
                    ELSE 0 END AS starts
                FROM (
                    SELECT entries.*, ${day} AS day, ${minuteOfDay} AS minute, ${isEstimate} AS rough,
                        CASE meal_type WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 WHEN 'snack' THEN 3 ELSE 4 END AS meal_rank
                    FROM ${session.table('calorie_entries')} AS entries
                    WHERE logged_at >= ${from} AND logged_at < ${endExclusive}
                ) AS placed
                WINDOW in_order AS (PARTITION BY day ORDER BY rough, logged_at, meal_rank, created_at, id)
            ) AS stepped`;
    }

    return {
        /**
         * Where a stretch of the Log starts so that it holds about `days` days with
         * something on them: the first of that month. `first` is the earliest day
         * there is; both are null when nothing was logged before `before`.
         */
        async getLogStart(before: string, days: number, body: boolean): Promise<{ from: string | null; first: string | null }> {
            const weighed = body
                ? sql`UNION SELECT substr(trim(date), 1, 10) FROM ${session.table('weight_logs')} AS weigh_ins WHERE date < ${before}`
                : sql``;
            const result = await withTimeout(
                session.execute(sql<{ start: string | null; first: string | null }>`
                    WITH logged AS (
                        SELECT DISTINCT ${day} AS day FROM ${session.table('calorie_entries')} AS entries WHERE logged_at < ${before}
                        ${weighed}
                    )
                    SELECT (SELECT MIN(day) FROM (SELECT day FROM logged ORDER BY day DESC LIMIT ${days})) AS start,
                        (SELECT MIN(day) FROM logged) AS first
                `),
                DB_TIMEOUT_MS,
                'Log range query timed out',
            );
            const row = result.rows[0];
            return { from: row?.start ? `${row.start.slice(0, 7)}-01` : null, first: row?.first ?? null };
        },

        /** The days of a range with something eaten on them, newest first, with the goal each was eaten against. */
        async getLogDays(from: string, to: string): Promise<LogDay[]> {
            const result = await withTimeout(
                session.execute(sql<Record<'day' | 'calories' | 'protein_g' | 'carbs_g' | 'fat_g' | 'entries' | 'estimate' | 'energy_only' | 'goal', string | number | null>>`
                    WITH eaten AS (
                        SELECT ${day} AS day,
                            SUM(COALESCE(calories, 0)) AS calories,
                            SUM(COALESCE(protein_g, 0)) AS protein_g,
                            SUM(COALESCE(carbs_g, 0)) AS carbs_g,
                            SUM(COALESCE(fat_g, 0)) AS fat_g,
                            COUNT(*) AS entries,
                            SUM(CASE WHEN ${isEstimate} THEN calories ELSE 0 END) AS estimate,
                            SUM(CASE WHEN food_item_id = '' AND calories > 0 AND protein_g + carbs_g + fat_g = 0 THEN 1 ELSE 0 END) AS energy_only
                        FROM ${session.table('calorie_entries')} AS entries
                        WHERE logged_at >= ${from} AND logged_at < ${shiftLocalDate(to, 1)}
                        GROUP BY day
                    )
                    SELECT eaten.*, (
                        SELECT calories_target FROM ${session.table('nutrition_goals')} AS goals
                        WHERE goals.effective_from < date(eaten.day, '+1 day')
                        ORDER BY goals.effective_from DESC, goals.updated_at DESC, goals.id DESC
                        LIMIT 1
                    ) AS goal
                    FROM eaten
                    ORDER BY eaten.day DESC
                `),
                DB_TIMEOUT_MS,
                'Log days query timed out',
            );
            return result.rows.map((row) => ({
                date: String(row.day),
                calories: toNumber(row.calories),
                proteinG: toNumber(row.protein_g),
                carbsG: toNumber(row.carbs_g),
                fatG: toNumber(row.fat_g),
                entries: toNumber(row.entries),
                estimate: toNumber(row.estimate),
                energyOnly: toNumber(row.energy_only),
                goal: toNumber(row.goal),
            }));
        },

        /** Every entry of a range, newest day first and each day from morning to night, the estimate last. */
        async getLogEntries(from: string, to: string): Promise<LogEntry[]> {
            const result = await withTimeout(
                session.execute(sql<LogEntry>`
                    SELECT * FROM (${sittings(from, shiftLocalDate(to, 1))}) AS seated
                    ORDER BY day DESC, sitting, logged_at, meal_rank, created_at, id
                `),
                DB_TIMEOUT_MS,
                'Log entries query timed out',
            );
            return result.rows.map((row) => ({ ...row, sitting: toNumber(row.sitting) }));
        },

        /** Each month's finished days and what they averaged. */
        async getLogMonths(from: string, to: string, today: string): Promise<LogMonth[]> {
            const result = await withTimeout(
                session.execute(sql<{ month: string; days: number | string; average: number | string | null }>`
                    SELECT substr(day, 1, 7) AS month, COUNT(*) AS days, AVG(calories) AS average
                    FROM (
                        SELECT ${day} AS day, SUM(COALESCE(calories, 0)) AS calories
                        FROM ${session.table('calorie_entries')} AS entries
                        WHERE logged_at >= ${from} AND logged_at < ${shiftLocalDate(to, 1)}
                        GROUP BY day
                    ) AS daily
                    WHERE day < ${today}
                    GROUP BY month
                    ORDER BY month DESC
                `),
                DB_TIMEOUT_MS,
                'Log months query timed out',
            );
            return result.rows.map((row) => ({ month: String(row.month), days: toNumber(row.days), averageCalories: toNumber(row.average) }));
        },

        /** The last weigh-in of each weighed day in a range, newest first. */
        async getLogWeighIns(from: string, to: string): Promise<LogWeighIn[]> {
            const result = await withTimeout(
                session.execute(sql<{ id: string; day: string; weight: number | string }>`
                    SELECT id, day, weight FROM (
                        SELECT id, weight, substr(trim(date), 1, 10) AS day, ROW_NUMBER() OVER (
                            PARTITION BY substr(trim(date), 1, 10) ORDER BY date DESC, created_at DESC, id DESC
                        ) AS recency
                        FROM ${session.table('weight_logs')} AS weigh_ins
                        WHERE substr(trim(date), 1, 10) >= ${from} AND substr(trim(date), 1, 10) <= ${to}
                    ) AS ranked
                    WHERE recency = 1
                    ORDER BY day DESC
                `),
                DB_TIMEOUT_MS,
                'Log weigh-ins query timed out',
            );
            return result.rows.map((row) => ({ id: String(row.id), date: String(row.day), weight: toNumber(row.weight) }));
        },

        /** Every weigh-in, newest first. Food days and weigh-ins are counted along one line of dates. */
        async getWeighInSteps(): Promise<WeighInStep[]> {
            const result = await withTimeout(
                session.execute(sql<{ id: string; day: string; weight: number; height: number; change: number | null; previous: string | null; logged_days: number | null }>`
                    WITH line AS (
                        SELECT DISTINCT substr(trim(logged_at), 1, 10) AS day, 1 AS food, '' AS id, 0 AS weight, 0 AS height, '' AS date, '' AS created_at
                        FROM ${session.table('calorie_entries')} AS entries
                        UNION ALL
                        SELECT substr(trim(date), 1, 10), 0, id, weight, height, date, created_at
                        FROM ${session.table('weight_logs')} AS weigh_ins
                    ),
                    counted AS (
                        SELECT line.*, SUM(food) OVER (ORDER BY day, food DESC, date, created_at, id ROWS UNBOUNDED PRECEDING) AS food_days
                        FROM line
                    )
                    SELECT id, day, weight, height,
                        weight - LAG(weight) OVER in_order AS change,
                        LAG(day) OVER in_order AS previous,
                        food_days - LAG(food_days) OVER in_order AS logged_days
                    FROM counted
                    WHERE food = 0
                    WINDOW in_order AS (ORDER BY day, date, created_at, id)
                    ORDER BY day DESC, date DESC, created_at DESC, id DESC
                `),
                DB_TIMEOUT_MS,
                'Weigh-in history query timed out',
            );
            return result.rows.map((row) => ({
                id: String(row.id), date: String(row.day), weight: Number(row.weight), heightCm: Number(row.height) || null,
                change: row.change === null ? null : Number(row.change), previous: row.previous,
                loggedDays: row.logged_days === null ? null : Number(row.logged_days),
            }));
        },

        /** The days with food logged, oldest first. */
        async getFoodDays(through: string): Promise<string[]> {
            const result = await withTimeout(
                session.execute(sql<{ day: string }>`
                    SELECT DISTINCT substr(trim(logged_at), 1, 10) AS day
                    FROM ${session.table('calorie_entries')} AS entries
                    WHERE substr(trim(logged_at), 1, 10) <= ${through}
                    ORDER BY day
                `),
                DB_TIMEOUT_MS,
                'Food day query timed out',
            );
            return result.rows.map((row) => String(row.day));
        },

        /**
         * What usually gets logged around a minute of the day, the most frequent
         * first, leaving out what that day already has near it.
         */
        async getUsualAt(date: string, minute: number, limit = 7): Promise<UsualEntry[]> {
            const result = await withTimeout(
                session.execute(sql<UsualEntry>`
                    WITH near AS (
                        SELECT entries.*, ${usualKey} AS usual_key, ${day} AS day
                        FROM ${session.table('calorie_entries')} AS entries
                        WHERE logged_at >= ${shiftLocalDate(date, -USUAL_DAYS)} AND logged_at < ${shiftLocalDate(date, 1)}
                            AND trim(name) != '' AND NOT ${isEstimate}
                            AND ABS(${minuteOfDay} - ${minute}) <= 120
                    )
                    SELECT * FROM (
                        SELECT near.*, COUNT(*) OVER (PARTITION BY usual_key) AS uses,
                            ROW_NUMBER() OVER (PARTITION BY usual_key ORDER BY logged_at DESC, created_at DESC, id DESC) AS recency
                        FROM near
                        WHERE day < ${date}
                    ) AS ranked
                    WHERE recency = 1 AND usual_key NOT IN (SELECT usual_key FROM near WHERE day = ${date})
                    ORDER BY uses DESC, logged_at DESC
                    LIMIT ${limit}
                `),
                DB_TIMEOUT_MS,
                'Usual foods query timed out',
            );
            return result.rows.map((row) => ({ ...row, uses: toNumber(row.uses) }));
        },

        /**
         * The latest earlier sitting of two foods or more near a minute of the day,
         * to offer again. Empty once the day has something near that time itself.
         */
        async getSittingLike(date: string, minute: number): Promise<LogEntry[]> {
            const result = await withTimeout(
                session.execute(sql<LogEntry>`
                    WITH seated AS (${sittings(shiftLocalDate(date, -60), shiftLocalDate(date, 1))}),
                    chosen AS (
                        SELECT day, sitting FROM seated
                        WHERE day < ${date} AND NOT rough
                            AND NOT EXISTS (SELECT 1 FROM seated AS now WHERE now.day = ${date} AND ABS(now.minute - ${minute}) <= 60)
                        GROUP BY day, sitting
                        HAVING COUNT(*) >= 2 AND ABS(MIN(minute) - ${minute}) <= 90
                        ORDER BY day DESC, ABS(MIN(minute) - ${minute})
                        LIMIT 1
                    )
                    SELECT seated.* FROM seated JOIN chosen ON chosen.day = seated.day AND chosen.sitting = seated.sitting
                    ORDER BY logged_at, created_at, seated.id
                `),
                DB_TIMEOUT_MS,
                'Earlier sitting query timed out',
            );
            return result.rows.map((row) => ({ ...row, sitting: toNumber(row.sitting) }));
        },

        /**
         * The foods a typed name can mean: library foods first by how closely the
         * name fits, then by how often they were eaten; and named entries that have
         * no library food. Every word must be there, in any order.
         */
        async matchFoods(term: string, limit = 5): Promise<FoodMatches> {
            const words = foodSearchTerm(term).split(/\s+/).filter(Boolean);
            if (words.length === 0) return { foods: [], named: [] };
            const escaped = words.map((word) => word.replace(/[\\%_]/g, (character) => `\\${character}`));
            const whole = escaped.join(' ');
            const fits = sql.join(escaped.map((word) => sql`folded LIKE ${`%${word}%`} ESCAPE '\\'`), sql` AND `);
            const closeness = sql<MatchCloseness>`CASE
                WHEN folded = ${words.join(' ')} THEN 0
                WHEN folded LIKE ${`${whole}%`} ESCAPE '\\' THEN 1
                WHEN ${sql.join(escaped.map((word) => sql`(' ' || folded) LIKE ${`% ${word}%`} ESCAPE '\\'`), sql` AND `)} THEN 2
                ELSE 3 END`;
            // The folded name is long to work out, so each table does it once per name.
            const [foods, named] = await Promise.all([
                withTimeout(
                    session.execute(sql<FoodMatch>`
                        WITH names AS MATERIALIZED (
                            SELECT id, trim(${foldedFoodText(sql<string>`name || ' ' || COALESCE(brand, '')`)}) AS folded
                            FROM ${session.table('food_items')} AS food_items
                        ),
                        used AS (
                            SELECT food_item_id, COUNT(*) AS uses FROM ${session.table('calorie_entries')} AS entries
                            WHERE food_item_id != '' GROUP BY food_item_id
                        )
                        SELECT foods.*, COALESCE(used.uses, 0) AS uses, ${closeness} AS closeness
                        FROM names
                        JOIN ${session.table('food_items')} AS foods ON foods.id = names.id
                        LEFT JOIN used ON used.food_item_id = names.id
                        WHERE ${fits}
                        ORDER BY closeness = 3, COALESCE(used.uses, 0) = 0, closeness, uses DESC, foods.favorite DESC, foods.name, foods.brand, foods.id
                        LIMIT ${limit}
                    `),
                    DB_TIMEOUT_MS,
                    'Food match query timed out',
                ),
                withTimeout(
                    session.execute(sql<CalorieEntry & { closeness: MatchCloseness }>`
                        WITH latest AS MATERIALIZED (
                            SELECT * FROM (
                                SELECT entries.*, ROW_NUMBER() OVER (
                                    PARTITION BY lower(trim(name)) ORDER BY logged_at DESC, created_at DESC, id DESC
                                ) AS recency
                                FROM ${session.table('calorie_entries')} AS entries
                                WHERE food_item_id = '' AND trim(name) != '' AND NOT ${isEstimate}
                            ) AS ranked WHERE recency = 1
                        ),
                        names AS MATERIALIZED (SELECT latest.*, ${foldedFoodText(sql<string>`trim(name)`)} AS folded FROM latest)
                        SELECT names.*, ${closeness} AS closeness FROM names
                        WHERE ${fits}
                        ORDER BY closeness, logged_at DESC, id
                        LIMIT ${limit}
                    `),
                    DB_TIMEOUT_MS,
                    'Named entry query timed out',
                ),
            ]);
            return {
                foods: foods.rows.map((row) => ({ ...row, uses: toNumber(row.uses), closeness: toNumber(row.closeness) as MatchCloseness })),
                named: named.rows.map((row) => ({ ...row, closeness: toNumber(row.closeness) as MatchCloseness })),
            };
        },

        /**
         * The library as it has been eaten. Energy and nutrients sort by what the
         * table shows: the usual portion, or 100 g.
         */
        async getLibrary(options: { search: string; group: LibraryGroup; sort: LibrarySort; per100: boolean; today: string; limit: number }): Promise<LibraryFood[]> {
            const { group, sort, per100, today, limit } = options;
            const grams = per100 ? sql`100` : sql`CASE WHEN "lastGrams" > 0 THEN "lastGrams" ELSE default_serving_g END`;
            const by: Record<LibraryColumn, RawBuilder<unknown>> = {
                name: foldedFoodText(sql.ref('name')),
                calories: sql`calories_per_100g * ${grams}`,
                protein: sql`protein_per_100g * ${grams}`,
                carbs: sql`carbs_per_100g * ${grams}`,
                fat: sql`fat_per_100g * ${grams}`,
                uses: sql`uses`,
                last: sql`COALESCE("lastDate", '')`,
            };
            const result = await withTimeout(
                session.execute(sql<LibraryFood>`
                    ${library(options.search)}
                    SELECT * FROM library WHERE ${inGroup(group, today)}
                    ORDER BY ${by[sort.column]} ${sort.desc ? sql`DESC` : sql`ASC`}, uses DESC, "lastDate" DESC, name, brand, id
                    LIMIT ${limit}
                `),
                DB_TIMEOUT_MS,
                'Food library query timed out',
            );
            return result.rows.map((row) => ({ ...row, uses: toNumber(row.uses), lastGrams: toNumber(row.lastGrams), lastPortion: row.lastPortion ?? '' }));
        },

        /** How many foods each group holds, of those a search leaves. */
        async getLibraryCounts(search: string, today: string): Promise<LibraryCounts> {
            const count = (group: LibraryGroup) => sql`COALESCE(SUM(CASE WHEN ${inGroup(group, today)} THEN 1 ELSE 0 END), 0) AS ${sql.ref(group)}`;
            const result = await withTimeout(
                session.execute(sql<LibraryCounts>`${library(search)} SELECT ${sql.join(LIBRARY_GROUPS.map(count))} FROM library`),
                DB_TIMEOUT_MS,
                'Food library count timed out',
            );
            const row = result.rows[0];
            return Object.fromEntries(LIBRARY_GROUPS.map((group) => [group, toNumber(row?.[group])])) as LibraryCounts;
        },

        /** Every time a food was logged, newest first. */
        getFoodEntries(foodItemId: string, limit: number): Promise<CalorieEntry[]> {
            return withTimeout(
                session.selectFrom('calorie_entries').selectAll()
                    .where('food_item_id', '=', foodItemId)
                    .orderBy('logged_at', 'desc').orderBy('id', 'desc')
                    .limit(limit)
                    .execute(),
                DB_TIMEOUT_MS,
                'Food history query timed out',
            );
        },
    };
}
