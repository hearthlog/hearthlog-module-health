/**
 * Groups the SQLite-ordered Activity range into sticky month sections and day
 * blocks for the vertical ledger. SQL owns filtering, totals, and ordering;
 * this only shapes the already-ordered rows for rendering.
 */

import { formatNumber } from '@hearthlog/sdk/format';
import type { ActivityEntryRow, ActivityMonthSummary, ActivityRangeDay } from '../data/activities.js';
import { activityEntryRow, timelineActivityKind, timelineDetail } from '../health/day.js';
import { monthTitle } from '../health/format.js';
import type { ActivityRange } from './page-data.js';

export interface ActivityDayGroup {
    date: string;
    isToday: boolean;
    steps: number;
    stepsTarget: number;
    exerciseMinutes: number;
    workoutSessions: number;
    activeCalories: number;
    entries: ActivityEntryRow[];
}

export interface ActivityMonthGroup {
    month: string;
    title: string;
    summary: ActivityMonthSummary | null;
    days: ActivityDayGroup[];
}

/**
 * Organizes loaded days & entries into month groups, newest month first.
 * Today always anchors the top of the current month once any entry exists,
 * so the ledger stays grounded in the present day.
 */
export function buildActivityLedger(
    range: ActivityRange,
    today: string,
    todayTarget: number,
): ActivityMonthGroup[] {
    if (range.days.length === 0) return [];

    const entriesByDay = new Map<string, ActivityEntryRow[]>();
    for (const entry of range.entries) {
        const day = String(entry.logged_at).trim().slice(0, 10);
        const list = entriesByDay.get(day);
        if (list) list.push(entry);
        else entriesByDay.set(day, [entry]);
    }
    const dayByDate = new Map<string, ActivityRangeDay>(range.days.map((day) => [day.date, day]));
    const summaryByMonth = new Map<string, ActivityMonthSummary>(range.months.map((month) => [month.month, month]));

    const groups: ActivityMonthGroup[] = [];
    const monthByKey = new Map<string, ActivityMonthGroup>();

    const ensureMonth = (monthKey: string): ActivityMonthGroup => {
        const existing = monthByKey.get(monthKey);
        if (existing) return existing;
        const created: ActivityMonthGroup = {
            month: monthKey,
            title: monthTitle(monthKey),
            summary: summaryByMonth.get(monthKey) ?? null,
            days: [],
        };
        monthByKey.set(monthKey, created);
        groups.push(created);
        return created;
    };

    const pushDay = (date: string, row: ActivityRangeDay | null): void => {
        const monthGroup = ensureMonth(date.slice(0, 7));
        monthGroup.days.push({
            date,
            isToday: date === today,
            steps: row?.steps ?? 0,
            stepsTarget: date === today ? (row?.stepsTarget || todayTarget) : (row?.stepsTarget ?? 0),
            exerciseMinutes: row?.exerciseMinutes ?? 0,
            workoutSessions: row?.workoutSessions ?? 0,
            activeCalories: row?.activeCalories ?? 0,
            entries: entriesByDay.get(date) ?? [],
        });
    };

    // Always anchor today at the very top of the current month.
    pushDay(today, dayByDate.get(today) ?? null);

    for (const day of range.days) {
        if (day.date === today) continue;
        pushDay(day.date, day);
    }

    return groups;
}

/** Concise month summary line shown beside the sticky serif month title. */
export function activityMonthCaption(summary: ActivityMonthSummary | null, compact = false): string {
    if (!summary || summary.activeDays <= 0) return '';
    const parts: string[] = [];
    if (!compact) parts.push(summary.activeDays === 1 ? '1 active day' : `${formatNumber(summary.activeDays)} active days`);
    if (summary.averageSteps > 0) {
        parts.push(`${formatNumber(Math.round(summary.averageSteps))} steps${compact ? '/d' : ' a day'}`);
    }
    if (summary.exerciseMinutes > 0) {
        parts.push(`${formatNumber(Math.round(summary.exerciseMinutes))} min${compact ? '' : ' exercise'}`);
    }
    return parts.join(' · ');
}

/** Support metadata shown beneath an activity entry's title. */
export function activityEntryDetail(entry: ActivityEntryRow): string {
    const row = activityEntryRow(entry);
    const kind = timelineActivityKind(row);
    const baseDetail = kind === 'steps' ? '' : timelineDetail({ ...row, calories: 0 });
    return [
        baseDetail,
        entry.notes?.trim() ?? '',
        entry.source ? `Synced · ${entry.source}` : '',
    ].filter(Boolean).join(' · ');
}
