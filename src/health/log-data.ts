import type { ReadRepositories } from '@hearthlog/sdk/data';
import type { HealthSources } from './day.js';
import type { LogRange } from './log-rows.js';

/** Days with something on them that one read of the Log holds, rounded out to whole months. */
export const LOG_BATCH_DAYS = 45;

/** The Log from one day to another, for the page and for each older stretch it scrolls into. */
export async function loadLogRange(repositories: ReadRepositories, sources: HealthSources, from: string, to: string, today: string): Promise<LogRange> {
    const [days, entries, months, weighIns, activity] = await Promise.all([
        repositories.healthLog.getLogDays(from, to),
        repositories.healthLog.getLogEntries(from, to),
        repositories.healthLog.getLogMonths(from, to, today),
        sources.body ? repositories.healthLog.getLogWeighIns(from, to) : [],
        sources.activity ? repositories.activities.getActivityTrend(from, to) : null,
    ]);
    return {
        from, days, entries, months, weighIns,
        steps: Object.fromEntries(activity?.days.map((day) => [day.date, day.activeCalories]) ?? []),
    };
}

/** An older stretch put behind a newer one. Days both hold are taken from the newer. */
export function joinRanges(newer: LogRange, older: LogRange | null): LogRange {
    if (!older) return newer;
    return {
        from: older.from < newer.from ? older.from : newer.from,
        days: [...newer.days, ...older.days.filter((day) => day.date < newer.from)],
        entries: [...newer.entries, ...older.entries.filter((entry) => String(entry.logged_at).slice(0, 10) < newer.from)],
        months: [...newer.months, ...older.months.filter((month) => month.month < newer.from.slice(0, 7))],
        weighIns: [...newer.weighIns, ...older.weighIns.filter((weighIn) => weighIn.date < newer.from)],
        steps: { ...older.steps, ...newer.steps },
    };
}
