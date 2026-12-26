/**
 * The Log as rows, newest first: a heading per month, today's band, a row per
 * logged day, and one row for every stretch without food. Each kind of row has
 * a known height, so the weight thread can run through them.
 */

import { shiftLocalDate } from '../calories/logic.js';
import { ESTIMATE_PORTION, type LogDay, type LogEntry, type LogMonth, type LogWeighIn } from '../data/log.js';
import { clockTime, daysBetween, monthTitle, shortDate, weekdayDate } from './format.js';

/** Everything the ledger draws, from `from` to today. */
export interface LogRange {
    from: string;
    days: LogDay[];
    entries: LogEntry[];
    months: LogMonth[];
    weighIns: LogWeighIn[];
    /** Energy of each day's synced steps, added to its goal. */
    steps: Record<string, number>;
}

export type LogRow =
    | { kind: 'month'; key: string; month: string; title: string; days: number; averageCalories: number; weightFrom: number | null; weightTo: number | null }
    | { kind: 'today' | 'day'; key: string; date: string; day: LogDay | null; budget: number; summary: string; weight: number | null; open: boolean }
    | { kind: 'entry'; key: string; date: string; entry: LogEntry; time: string }
    | { kind: 'gap'; key: string; from: string; to: string; label: string; days: number; short: boolean; weighIns: LogWeighIn[]; weight: number | null; open: boolean }
    | { kind: 'weighIn'; key: string; date: string; weight: number };

/** Up to this many empty days in a row are a quiet line, not a band. */
const SHORT_GAP_DAYS = 3;

export function isEstimate(entry: Pick<LogEntry, 'portion_label' | 'food_item_id'>): boolean {
    return entry.portion_label === ESTIMATE_PORTION && !entry.food_item_id;
}

/** "Kefírové mléko nízkotučné, 250 g (Madeta)" is "Kefírové mléko nízkotučné" in a day's summary. */
function shortName(name: string): string {
    const short = name.split(/[,(]|\s[-–]\s/)[0].replace(/\s+\d+(?:[.,]\d+)?\s*%.*$/, '').trim();
    return short || name.trim();
}

/** A day in one line: foods of a sitting joined by commas, sittings by a dot. */
export function daySummary(entries: readonly LogEntry[]): string {
    const sittings = new Map<number, string[]>();
    let rough = false;
    for (const entry of entries) {
        if (isEstimate(entry)) {
            rough = true;
            continue;
        }
        const names = sittings.get(entry.sitting) ?? [];
        const name = shortName(entry.name);
        if (!names.some((other) => other.toLocaleLowerCase() === name.toLocaleLowerCase())) names.push(name);
        sittings.set(entry.sitting, names);
    }
    const parts = [...sittings.values()].map((names) => names.map((name, index) => (index === 0 ? name : name.charAt(0).toLocaleLowerCase() + name.slice(1))).join(', '));
    if (parts.length === 0) return rough ? 'Not listed, only roughly how much' : '';
    return `${parts.join(' · ')}${rough ? ' · and more' : ''}`;
}

/** `12 Dec`, `Sat 12 Dec` for one day, `23 Nov – 20 Dec` for a stretch, `7 – 9 Dec` within a month. */
export function stretchLabel(from: string, to: string, today: string): string {
    if (from === to) return from.slice(0, 4) === today.slice(0, 4) ? weekdayDate(from) : shortDate(from, today);
    const start = from.slice(0, 7) === to.slice(0, 7) ? String(Number(from.slice(8))) : shortDate(from, to);
    return `${start} – ${shortDate(to, today)}`;
}

/**
 * Rows for a range. `complete` says the range reaches the first day there is,
 * so what lies before the earliest food can be told from days not loaded yet.
 */
export function buildLogRows(range: LogRange, today: string, open: ReadonlySet<string>, complete = true): LogRow[] {
    const rows: LogRow[] = [];
    const entriesByDay = Map.groupBy(range.entries, (entry) => String(entry.logged_at).slice(0, 10));
    const weightByDay = new Map(range.weighIns.map((weighIn) => [weighIn.date, weighIn]));
    const months = new Map(range.months.map((month) => [month.month, month]));
    const days = new Map(range.days.map((day) => [day.date, day]));
    const budgetOf = (day: LogDay | null) => (day && day.goal > 0 ? day.goal + Math.round(range.steps[day.date] ?? 0) : 0);

    let month = '';
    const heading = (date: string) => {
        const key = date.slice(0, 7);
        if (key === month) return;
        month = key;
        const weights = range.weighIns.filter((weighIn) => weighIn.date.startsWith(key));
        const stats = months.get(key);
        rows.push({
            kind: 'month', key: `month:${key}`, month: key, title: monthTitle(key),
            days: stats?.days ?? 0, averageCalories: stats?.averageCalories ?? 0,
            weightFrom: weights.length > 1 ? weights[weights.length - 1].weight : null,
            weightTo: weights.length > 1 ? weights[0].weight : null,
        });
    };
    const entryRows = (date: string) => {
        let sitting = 0;
        for (const entry of entriesByDay.get(date) ?? []) {
            const first = entry.sitting !== sitting;
            sitting = entry.sitting;
            rows.push({ kind: 'entry', key: `entry:${entry.id}`, date, entry, time: first && !isEstimate(entry) ? clockTime(String(entry.logged_at)) : '' });
        }
    };
    const gap = (from: string, to: string) => {
        const length = daysBetween(from, to) + 1;
        if (length <= 0) return;
        const weighIns = range.weighIns.filter((weighIn) => weighIn.date >= from && weighIn.date <= to);
        const key = `gap:${to}`;
        const isOpen = weighIns.length > 1 && open.has(key);
        rows.push({
            kind: 'gap', key, from, to, label: stretchLabel(from, to, today), days: length, short: length <= SHORT_GAP_DAYS,
            weighIns, weight: isOpen ? null : weighIns[0]?.weight ?? null, open: isOpen,
        });
        if (isOpen) for (const weighIn of weighIns) rows.push({ kind: 'weighIn', key: `weighIn:${weighIn.id}`, date: weighIn.date, weight: weighIn.weight });
    };

    heading(today);
    const now = days.get(today) ?? null;
    rows.push({ kind: 'today', key: `day:${today}`, date: today, day: now, budget: budgetOf(now), summary: '', weight: weightByDay.get(today)?.weight ?? null, open: true });
    entryRows(today);

    let last = today;
    for (const day of range.days) {
        if (day.date >= today) continue;
        gap(shiftLocalDate(day.date, 1), shiftLocalDate(last, -1));
        heading(day.date);
        const isOpen = open.has(`day:${day.date}`);
        rows.push({
            kind: 'day', key: `day:${day.date}`, date: day.date, day, budget: budgetOf(day),
            summary: daySummary(entriesByDay.get(day.date) ?? []), weight: weightByDay.get(day.date)?.weight ?? null, open: isOpen,
        });
        if (isOpen) entryRows(day.date);
        last = day.date;
    }
    // Weigh-ins from before the first logged food still belong to the log.
    const earliest = range.weighIns.at(-1)?.date;
    if (complete && earliest && earliest < last) gap(earliest, shiftLocalDate(last, -1));
    return rows;
}

/** Row heights in pixels. A phone gives a day two lines and every row a thumb's height. */
export const ROW_HEIGHTS = {
    wide: { month: 46, today: 38, day: 42, entry: 34, gap: 44, shortGap: 30, weighIn: 30 },
    phone: { month: 46, today: 40, day: 58, entry: 44, gap: 52, shortGap: 36, weighIn: 36 },
} as const;

export type RowHeights = Record<keyof (typeof ROW_HEIGHTS)['wide'], number>;

export function rowHeight(row: LogRow, heights: RowHeights): number {
    return row.kind === 'gap' && row.short ? heights.shortGap : heights[row.kind];
}

export interface WeightThread {
    /** Between weigh-ins of a logged stretch. */
    solid: string;
    /** Across a stretch without logging, where the days between are a guess. */
    dashed: string;
    points: { x: number; y: number; now: boolean }[];
    height: number;
}

/** The weight running down through the rows: heavier is further right. Points sit at the middle of their row. */
export function weightThread(rows: readonly LogRow[], heights: RowHeights, width: number, inset = 8): WeightThread {
    const found: { weight: number; y: number; now: boolean; afterGap: boolean }[] = [];
    let y = 0;
    let gapSince = false;
    for (const row of rows) {
        const height = rowHeight(row, heights);
        const band = row.kind === 'gap' && !row.short;
        if (band) gapSince = true;
        const weight = row.kind === 'month' || row.kind === 'entry' ? null : row.weight;
        if (weight !== null) {
            found.push({ weight, y: y + height / 2, now: row.kind === 'today', afterGap: gapSince });
            gapSince = band;
        }
        y += height;
    }
    const weights = found.map((point) => point.weight);
    const low = Math.min(...weights);
    const span = Math.max(...weights) - low;
    const points = found.map((point) => ({
        x: Number((span > 0 ? inset + ((point.weight - low) / span) * (width - 2 * inset) : width / 2).toFixed(1)),
        y: point.y,
        now: point.now,
    }));
    let solid = '';
    let dashed = '';
    for (let index = 1; index < points.length; index += 1) {
        const [from, to] = [points[index - 1], points[index]];
        const middle = (from.y + to.y) / 2;
        const segment = `M${from.x} ${from.y}C${from.x} ${middle} ${to.x} ${middle} ${to.x} ${to.y}`;
        if (found[index].afterGap) dashed += segment;
        else solid += segment;
    }
    return { solid, dashed, points, height: y };
}
