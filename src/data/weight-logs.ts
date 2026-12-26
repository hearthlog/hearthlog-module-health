import type { Weightlog } from '@hearthlog/sdk/data';
import type { ReadModelSession } from '@hearthlog/sdk/data';
import { withTimeout } from '@hearthlog/sdk/data';
import { sql } from 'kysely';

export type { Weightlog };

const DB_TIMEOUT_MS = 5000;

/** One weigh-in on its local date. */
export interface WeightPoint {
    date: string;
    weight: number;
}

/** The mean of every weigh-in in the seven days ending on `date`. */
export interface WeightMeanPoint {
    date: string;
    mean: number;
}

export interface WeightTrend {
    weighIns: WeightPoint[];
    mean: WeightMeanPoint[];
}

function toNumber(value: number | string | null | undefined): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

export function createWeightLogRepository(session: ReadModelSession) {
    return {
        /** The newest weigh-in, optionally at or before a local date. */
        async getLatestWeightLog(throughDate?: string): Promise<Weightlog | null> {
            let query = session.selectFrom('weight_logs')
                .selectAll();
            if (throughDate !== undefined) {
                query = query.where(sql<boolean>`substr(trim(date), 1, 10) <= ${throughDate}`);
            }
            const row = await withTimeout(
                query
                    .orderBy('date', 'desc')
                    .orderBy('created_at', 'desc')
                    .orderBy('id', 'desc')
                    .limit(1)
                    .executeTakeFirst(),
                DB_TIMEOUT_MS,
                'Latest weight log query timed out',
            );
            return row ?? null;
        },

        /** Local dates in a range that hold at least one weigh-in, oldest first. */
        async getWeighInDates(startDate: string, endDate: string): Promise<string[]> {
            const result = await withTimeout(
                session.execute(sql<{ day: string }>`
                    SELECT DISTINCT substr(trim(date), 1, 10) AS day
                    FROM ${session.table('weight_logs')} AS weigh_ins
                    WHERE substr(trim(date), 1, 10) >= ${startDate}
                        AND substr(trim(date), 1, 10) <= ${endDate}
                    ORDER BY day
                `),
                DB_TIMEOUT_MS,
                'Weigh-in date query timed out',
            );
            return result.rows.map((row) => String(row.day));
        },

        /**
         * Weigh-ins in a range plus their seven-day mean. SQLite computes the
         * mean over every weigh-in first, so the first days of the range still
         * average the days before it.
         */
        async getWeightTrend(startDate: string, endDate: string): Promise<WeightTrend> {
            const [weighIns, mean] = await Promise.all([
                withTimeout(
                    session.execute(sql<{ day: string; weight: number | string }>`
                        SELECT substr(trim(date), 1, 10) AS day, weight
                        FROM ${session.table('weight_logs')} AS weigh_ins
                        WHERE substr(trim(date), 1, 10) >= ${startDate}
                            AND substr(trim(date), 1, 10) <= ${endDate}
                        ORDER BY day, created_at, id
                    `),
                    DB_TIMEOUT_MS,
                    'Weight range query timed out',
                ),
                withTimeout(
                    session.execute(sql<{ day: string; mean: number | string }>`
                        WITH windowed AS (
                            SELECT substr(trim(date), 1, 10) AS day,
                                AVG(weight) OVER (
                                    ORDER BY julianday(substr(trim(date), 1, 10))
                                    RANGE BETWEEN 6 PRECEDING AND CURRENT ROW
                                ) AS mean
                            FROM ${session.table('weight_logs')} AS weigh_ins
                        )
                        SELECT DISTINCT day, mean FROM windowed
                        WHERE day >= ${startDate} AND day <= ${endDate}
                        ORDER BY day
                    `),
                    DB_TIMEOUT_MS,
                    'Weight mean query timed out',
                ),
            ]);
            return {
                weighIns: weighIns.rows.map((row) => ({ date: String(row.day), weight: toNumber(row.weight) })),
                mean: mean.rows.map((row) => ({ date: String(row.day), mean: toNumber(row.mean) })),
            };
        },
    };
}
