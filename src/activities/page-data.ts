import type { ReadRepositories } from '@hearthlog/sdk/data';
import { shiftDay, weekStartOf } from '@hearthlog/sdk/endless';
import type {
    ActivityEntryRow,
    ActivityGoal,
    ActivityMonthSummary,
    ActivityRangeDay,
    ActivitySession,
    ActivityTrend,
} from '../data/activities.js';
import { weekOf, type HealthWeekDay } from '../health/day.js';

/** Active days that one read of the Activity ledger fetches, rounded to whole months. */
export const ACTIVITY_BATCH_DAYS = 45;

export const EMPTY_ACTIVITY_TREND: ActivityTrend = {
    days: [],
    weekTotals: { steps: 0, exerciseMinutes: 0, workoutSessions: 0, activeCalories: 0 },
    trackedDays: 0,
    daysAtGoal: 0,
    averageSteps: 0,
    maxSteps: 0,
};

/** Everything the vertical Activity ledger renders for a loaded date span. */
export interface ActivityRange {
    from: string;
    days: ActivityRangeDay[];
    entries: ActivityEntryRow[];
    months: ActivityMonthSummary[];
}

/** Today's headline figure and the current Monday-first week for `HeaderGlance`. */
export interface ActivityGlanceData {
    todaySteps: number;
    todayExerciseMinutes: number;
    todayActiveCalories: number;
    goal: ActivityGoal | null;
    weekStart: string;
    week: HealthWeekDay[];
    trend: ActivityTrend;
    sessions: ActivitySession[];
}

export interface ActivityPageData {
    today: string;
    /** The newest stretch of the Activity ledger; older ones load as the list scrolls. */
    range: ActivityRange | null;
    /** The earliest day with any activity entry; null when the ledger is empty. */
    first: string | null;
    /** Today's summary and current week's bar chart & goals for `HeaderGlance`. */
    glance: ActivityGlanceData | null;
    /** Latest weigh-in, used to estimate active calories on new entries. */
    latestWeightLog: { weight: number } | null;
}

/** Loads one date stretch of the vertical Activity ledger from SQLite. */
export async function loadActivityRange(
    repositories: ReadRepositories,
    from: string,
    to: string,
): Promise<ActivityRange> {
    const [days, entries, months] = await Promise.all([
        repositories.activities.getActivityRangeDays(from, to),
        repositories.activities.getActivityEntriesInRange(from, to),
        repositories.activities.getActivityMonths(from, to),
    ]);
    return { from, days, entries, months };
}

/** Appends an older loaded stretch behind a newer one without duplicating overlapping days. */
export function joinActivityRanges(newer: ActivityRange, older: ActivityRange | null): ActivityRange {
    if (!older) return newer;
    const cutoffMonth = newer.from.slice(0, 7);
    return {
        from: older.from < newer.from ? older.from : newer.from,
        days: [...newer.days, ...older.days.filter((day) => day.date < newer.from)],
        entries: [...newer.entries, ...older.entries.filter((entry) => String(entry.logged_at).trim().slice(0, 10) < newer.from)],
        months: [...newer.months, ...older.months.filter((month) => month.month < cutoffMonth)],
    };
}

/** Loads today's summary and the current week's SQLite aggregates for `HeaderGlance`. */
export async function loadActivityGlance(
    repositories: ReadRepositories,
    today: string,
): Promise<ActivityGlanceData> {
    const weekStart = weekStartOf(today);
    const weekEnd = shiftDay(weekStart, 6);
    const [goal, sessions] = await Promise.all([
        repositories.activities.getLatestActivityGoal(today),
        repositories.activities.getWorkoutSessions(weekStart, weekEnd),
    ]);
    const trend = await repositories.activities.getActivityTrend(weekStart, weekEnd, Number(goal?.steps_target ?? 0));
    const byDate = new Map(trend.days.map((day) => [day.date, day]));
    const todayTotals = byDate.get(today);
    return {
        todaySteps: todayTotals?.steps ?? 0,
        todayExerciseMinutes: todayTotals?.exerciseMinutes ?? 0,
        todayActiveCalories: todayTotals?.activeCalories ?? 0,
        goal,
        weekStart,
        week: weekOf(today).map((date): HealthWeekDay => ({
            date,
            calories: 0,
            proteinG: 0,
            steps: byDate.get(date)?.steps ?? 0,
            exerciseMinutes: byDate.get(date)?.exerciseMinutes ?? 0,
            weighed: false,
        })),
        trend,
        sessions,
    };
}
