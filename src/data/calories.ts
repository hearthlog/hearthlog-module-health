import type { CalorieEntry, FoodItem, MealSlot, NutritionGoal } from '@hearthlog/sdk/data';
import { shiftLocalDate } from '../calories/logic.js';
import type { ReadModelSession } from '@hearthlog/sdk/data';
import { withTimeout } from '@hearthlog/sdk/data';
import { sql } from 'kysely';

export type { CalorieEntry, FoodItem, MealSlot, NutritionGoal };

const DB_TIMEOUT_MS = 5000;

/** A day's summed nutrition values, aggregated in SQLite. */
export interface CalorieDailyTotals {
    date: string;
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
}

/** Seven-day trend rows plus the aggregates the diary header renders. */
export interface CalorieTrend {
    /** Only days that have entries; callers fill the empty days for display. */
    days: CalorieDailyTotals[];
    trackedDays: number;
    averageCalories: number;
    averageProteinG: number;
    maxCalories: number;
}

function toNumber(value: number | string | null | undefined): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

export function createCalorieRepository(session: ReadModelSession) {
    return {
        getFoodItems(): Promise<FoodItem[]> {
            return withTimeout(
                session.selectFrom('food_items')
                    .selectAll()
                    .orderBy('favorite', 'desc')
                    .orderBy('name', 'asc')
                    .orderBy('brand', 'asc')
                    .execute(),
                DB_TIMEOUT_MS,
                'Food library query timed out',
            );
        },

        /** Library foods by id, in no particular order. */
        getFoodItemsByIds(ids: readonly string[]): Promise<FoodItem[]> {
            if (ids.length === 0) return Promise.resolve([]);
            return withTimeout(
                session.selectFrom('food_items').selectAll().where('id', 'in', [...ids]).execute(),
                DB_TIMEOUT_MS,
                'Food lookup timed out',
            );
        },

        /** The library food that was imported from a source, if it already is one. */
        async getFoodItemBySource(provider: string, sourceId: string): Promise<FoodItem | null> {
            const row = await withTimeout(
                session.selectFrom('food_items')
                    .selectAll()
                    .where('source_provider', '=', provider)
                    .where('source_id', '=', sourceId)
                    .limit(1)
                    .executeTakeFirst(),
                DB_TIMEOUT_MS,
                'Food lookup timed out',
            );
            return row ?? null;
        },

        /** Meal slots in display order; SQL owns the ordering. */
        getMealSlots(): Promise<MealSlot[]> {
            return withTimeout(
                session.selectFrom('meal_slots')
                    .selectAll()
                    .orderBy('sort_order', 'asc')
                    .orderBy('id', 'asc')
                    .execute(),
                DB_TIMEOUT_MS,
                'Meal slot query timed out',
            );
        },

        /** One day's entries, optionally narrowed to one meal slot in SQL. */
        getCalorieEntriesForDate(date: string, mealType?: string): Promise<CalorieEntry[]> {
            const endExclusive = shiftLocalDate(date, 1);
            let query = session.selectFrom('calorie_entries')
                .selectAll()
                .where('logged_at', '>=', date)
                .where('logged_at', '<', endExclusive)
                .orderBy('logged_at', 'asc')
                .orderBy('id', 'asc');
            if (mealType !== undefined) {
                query = query.where('meal_type', '=', mealType);
            }
            return withTimeout(
                query.execute(),
                DB_TIMEOUT_MS,
                'Calorie entry query timed out',
            );
        },

        /**
         * Per-day sums for a date range, plus tracked-day count and calorie
         * average/maximum, all computed by SQLite in one query.
         */
        async getCalorieTrend(startDate: string, endDate: string): Promise<CalorieTrend> {
            const endExclusive = shiftLocalDate(endDate, 1);
            const result = await withTimeout(
                session.execute(sql<{
                    date: string;
                    calories: number | string | null;
                    protein_g: number | string | null;
                    carbs_g: number | string | null;
                    fat_g: number | string | null;
                    tracked_days: number | string | null;
                    average_calories: number | string | null;
                    average_protein_g: number | string | null;
                    max_calories: number | string | null;
                }>`
                    WITH daily AS (
                        SELECT substr(trim(logged_at), 1, 10) AS date,
                            SUM(COALESCE(calories, 0)) AS calories,
                            SUM(COALESCE(protein_g, 0)) AS protein_g,
                            SUM(COALESCE(carbs_g, 0)) AS carbs_g,
                            SUM(COALESCE(fat_g, 0)) AS fat_g
                        FROM ${session.table('calorie_entries')} AS calorie_entries
                        WHERE logged_at >= ${startDate}
                            AND logged_at < ${endExclusive}
                        GROUP BY date
                    )
                    SELECT date, calories, protein_g, carbs_g, fat_g,
                        COUNT(*) OVER () AS tracked_days,
                        AVG(calories) OVER () AS average_calories,
                        AVG(protein_g) OVER () AS average_protein_g,
                        MAX(calories) OVER () AS max_calories
                    FROM daily
                    ORDER BY date
                `),
                DB_TIMEOUT_MS,
                'Calorie trend query timed out',
            );
            const first = result.rows[0];
            return {
                days: result.rows.map((row) => ({
                    date: String(row.date),
                    calories: toNumber(row.calories),
                    proteinG: toNumber(row.protein_g),
                    carbsG: toNumber(row.carbs_g),
                    fatG: toNumber(row.fat_g),
                })),
                trackedDays: toNumber(first?.tracked_days),
                averageCalories: toNumber(first?.average_calories),
                averageProteinG: toNumber(first?.average_protein_g),
                maxCalories: toNumber(first?.max_calories),
            };
        },

        /** The latest entry of each of the given library foods, for their last portion. */
        async getLastEntriesForFoods(foodItemIds: readonly string[]): Promise<CalorieEntry[]> {
            if (foodItemIds.length === 0) return [];
            const result = await withTimeout(
                session.execute(sql<CalorieEntry>`
                    SELECT * FROM (
                        SELECT entries.*, ROW_NUMBER() OVER (PARTITION BY food_item_id ORDER BY logged_at DESC, id DESC) AS recency
                        FROM ${session.table('calorie_entries')} AS entries
                        WHERE food_item_id IN (${sql.join([...foodItemIds])})
                    ) AS ranked
                    WHERE ranked.recency = 1
                `),
                DB_TIMEOUT_MS,
                'Last portion query timed out',
            );
            return result.rows;
        },

        /** The goal effective on or before a date; SQL picks the winner. */
        async getLatestNutritionGoal(selectedDate: string): Promise<NutritionGoal | null> {
            const row = await withTimeout(
                session.selectFrom('nutrition_goals')
                    .selectAll()
                    .where('effective_from', '<', shiftLocalDate(selectedDate, 1))
                    .orderBy('effective_from', 'desc')
                    .orderBy('updated_at', 'desc')
                    .orderBy('id', 'desc')
                    .limit(1)
                    .executeTakeFirst(),
                DB_TIMEOUT_MS,
                'Nutrition goal query timed out',
            );
            return row ?? null;
        },

        /** The goal saved for exactly one effective date, if any. */
        async getNutritionGoalForDate(date: string): Promise<NutritionGoal | null> {
            const row = await withTimeout(
                session.selectFrom('nutrition_goals')
                    .selectAll()
                    .where('effective_from', '>=', date)
                    .where('effective_from', '<', shiftLocalDate(date, 1))
                    .orderBy('updated_at', 'desc')
                    .orderBy('id', 'desc')
                    .limit(1)
                    .executeTakeFirst(),
                DB_TIMEOUT_MS,
                'Nutrition goal query timed out',
            );
            return row ?? null;
        },
    };
}
