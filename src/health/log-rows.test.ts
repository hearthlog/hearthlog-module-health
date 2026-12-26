import { describe, expect, it } from 'vitest';
import type { LogDay, LogEntry } from '../data/log.js';
import { buildLogRows, daySummary, ROW_HEIGHTS, weightThread, type LogRange } from './log-rows.js';

const TODAY = '2026-12-26';

function entry(at: string, name: string, sitting: number, extra: Partial<LogEntry> = {}): LogEntry {
    return { id: `${at}${name}`, name, logged_at: at, sitting, food_item_id: 'f', portion_label: '', calories: 100, ...extra } as LogEntry;
}
function day(date: string, calories = 1800): LogDay {
    return { date, calories, proteinG: 80, carbsG: 0, fatG: 0, entries: 1, estimate: 0, energyOnly: 0, goal: 1900 };
}
function range(extra: Partial<LogRange>): LogRange {
    return { from: '2026-10-01', days: [], entries: [], months: [], weighIns: [], steps: {}, ...extra };
}
const outline = (value: LogRange, open: string[] = []) => buildLogRows(value, TODAY, new Set(open)).map((row) =>
    row.kind === 'month' ? row.title : row.kind === 'gap' ? `${row.label} (${row.days})` : row.kind === 'entry' ? `  ${row.time || '·'} ${row.entry.name}` : row.kind === 'weighIn' ? `  ${row.date} ${row.weight}` : `${row.kind} ${row.date}`);

describe('buildLogRows', () => {
    it('opens on today even with nothing logged', () => {
        expect(outline(range({}))).toEqual(['December 2026', 'today 2026-12-26']);
    });

    it('lists today, folds past days, and shows a sitting time once', () => {
        const value = range({
            days: [day(TODAY), day('2026-12-25')],
            entries: [entry(`${TODAY}T07:50`, 'Skyr', 1), entry(`${TODAY}T07:50`, 'Banán', 1), entry(`${TODAY}T12:30`, 'Rohlík', 2), entry('2026-12-25T12:00', 'Kapr', 1)],
        });
        expect(outline(value)).toEqual(['December 2026', 'today 2026-12-26', '  07:50 Skyr', '  · Banán', '  12:30 Rohlík', 'day 2026-12-25']);
        expect(outline(value, ['day:2026-12-25']).at(-1)).toBe('  12:00 Kapr');
    });

    it('folds a stretch without food, across months, and counts its days', () => {
        const value = range({ days: [day('2026-12-24'), day('2026-11-22'), day('2026-11-21')] });
        expect(outline(value)).toEqual([
            'December 2026', 'today 2026-12-26', 'Fri 25 Dec (1)', 'day 2026-12-24', '23 Nov – 23 Dec (31)',
            'November 2026', 'day 2026-11-22', 'day 2026-11-21',
        ]);
    });

    it('opens a stretch with several weigh-ins', () => {
        const value = range({
            days: [day('2026-11-20')],
            weighIns: [{ id: 'a', date: '2026-12-14', weight: 83.1 }, { id: 'b', date: '2026-12-01', weight: 83 }, { id: 'c', date: '2026-08-30', weight: 84 }],
        });
        expect(outline(value, ['gap:2026-12-25'])).toEqual([
            'December 2026', 'today 2026-12-26', '21 Nov – 25 Dec (35)', '  2026-12-14 83.1', '  2026-12-01 83',
            'November 2026', 'day 2026-11-20', '30 Aug – 19 Nov (82)',
        ]);
    });

    it('adds the steps to the goal of the day', () => {
        const [, , row] = buildLogRows(range({ days: [day('2026-12-25')], steps: { '2026-12-25': 160.4 } }), TODAY, new Set());
        expect(row).toMatchObject({ kind: 'day', budget: 2060 });
    });
});

describe('daySummary', () => {
    it('names foods by sitting, shortened, without repeats', () => {
        expect(daySummary([
            entry('a', 'Skyr bílý', 1), entry('b', 'Banán', 1), entry('c', 'Banán', 1),
            entry('d', 'Eidam 30 % plátky', 2), entry('e', 'Kefírové mléko, 250 g', 2),
        ])).toBe('Skyr bílý, banán · Eidam, kefírové mléko');
    });

    it('says when part of the day is not listed', () => {
        const rest = entry('z', 'Not listed, roughly', 9, { portion_label: 'estimate', food_item_id: '' });
        expect(daySummary([entry('a', 'Kapr', 1), rest])).toBe('Kapr · and more');
        expect(daySummary([rest])).toBe('Not listed, only roughly how much');
    });
});

describe('weightThread', () => {
    const rows = buildLogRows(range({
        days: [day('2026-12-24'), day('2026-10-20')],
        weighIns: [{ id: 'a', date: TODAY, weight: 82 }, { id: 'b', date: '2026-12-24', weight: 83 }, { id: 'c', date: '2026-10-20', weight: 81 }],
    }), TODAY, new Set());

    it('runs solid between weigh-ins and dashed across a long stretch', () => {
        const thread = weightThread(rows, ROW_HEIGHTS.wide, 128);
        expect(thread.points.map((point) => point.x)).toEqual([64, 120, 8]);
        // Month heading 46, then half of today's 38.
        expect(thread.points[0]).toMatchObject({ y: 65, now: true });
        expect(thread.solid.match(/M/g)).toHaveLength(1);
        expect(thread.dashed.match(/M/g)).toHaveLength(1);
        expect(thread.height).toBe(46 + 38 + 30 + 42 + 44 + 46 + 42);
    });

    it('draws nothing without a weigh-in and one centred point for one', () => {
        expect(weightThread(buildLogRows(range({}), TODAY, new Set()), ROW_HEIGHTS.wide, 128)).toMatchObject({ solid: '', dashed: '', points: [] });
        const one = buildLogRows(range({ weighIns: [{ id: 'a', date: TODAY, weight: 82 }] }), TODAY, new Set());
        expect(weightThread(one, ROW_HEIGHTS.wide, 128).points).toEqual([{ x: 64, y: 65, now: true }]);
    });
});
