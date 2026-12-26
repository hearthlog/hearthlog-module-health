import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { Kysely, SqliteDialect } from 'kysely';
import { CALORIE_ENTRY_DDL, FOOD_ITEM_DDL, NUTRITION_GOAL_DDL, WEIGHTLOG_DDL } from '@hearthlog/sdk/data';
import { createReadModelSession, type ReadModelDatabase } from '@hearthlog/sdk/testing';
import { createLogRepository } from './log.js';

const databases: Array<Kysely<ReadModelDatabase>> = [];
afterEach(async () => {
    await Promise.all(databases.splice(0).map((database) => database.destroy()));
});

function wrap(statement: StatementSync, query: string) {
    return {
        reader: /^\s*(?:PRAGMA|SELECT|WITH|EXPLAIN)\b/i.test(query),
        all: (parameters: ReadonlyArray<unknown>) => statement.all(...parameters as SQLInputValue[]),
        run: (parameters: ReadonlyArray<unknown>) => statement.run(...parameters as SQLInputValue[]),
        iterate: (parameters: ReadonlyArray<unknown>) => statement.iterate(...parameters as SQLInputValue[]),
    };
}

interface Entry { at: string; name: string; kcal?: number; protein?: number; meal?: string; food?: string; portion?: string }

function repository(data: { entries?: Entry[]; weights?: Array<[string, number]>; goals?: Array<[string, number]>; foods?: Array<[id: string, name: string, brand?: string]> }) {
    const sqlite = new DatabaseSync(':memory:');
    for (const ddl of [CALORIE_ENTRY_DDL, FOOD_ITEM_DDL, NUTRITION_GOAL_DDL, WEIGHTLOG_DDL]) sqlite.exec(ddl);
    const insert = (table: string, row: Record<string, SQLInputValue>) => {
        const all = { tenant_id: 'tenant-a', log_id: 'log-a', ...row };
        sqlite.prepare(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map(() => '?').join(', ')})`).run(...Object.values(all));
    };
    data.entries?.forEach((entry, index) => insert('calorie_entries', {
        id: `e${String(index).padStart(2, '0')}`, name: entry.name, calories: entry.kcal ?? 100, protein_g: entry.protein ?? 0,
        meal_type: entry.meal ?? 'lunch', logged_at: entry.at, food_item_id: entry.food ?? '', portion_label: entry.portion ?? '',
    }));
    data.weights?.forEach(([date, weight], index) => insert('weight_logs', { id: `w${index}`, weight, height: 180, date }));
    data.goals?.forEach(([from, kcal], index) => insert('nutrition_goals', { id: `g${index}`, effective_from: from, calories_target: kcal }));
    data.foods?.forEach(([id, name, brand]) => insert('food_items', { id, name, brand: brand ?? '', calories_per_100g: 100 }));
    const db = new Kysely<ReadModelDatabase>({
        dialect: new SqliteDialect({ database: { close: () => sqlite.close(), prepare: (query: string) => wrap(sqlite.prepare(query), query) } as never }),
    });
    databases.push(db);
    return createLogRepository(createReadModelSession(db, {
        schema: 'main',
        scope: { tenantId: 'tenant-a', logId: 'log-a' },
        view: { effectiveNow: '2026-12-26T12:00:00.000Z' },
    }));
}

describe('days and months', () => {
    const log = () => repository({
        entries: [
            { at: '2026-12-26T08:00', name: 'Skyr', kcal: 90, protein: 15 },
            { at: '2026-12-25T12:00', name: 'Canteen', kcal: 650 },
            { at: '2026-12-25T23:59', name: 'Not listed, roughly', kcal: 1550, portion: 'estimate' },
            { at: '2026-12-24T12:00', name: 'Kapr', kcal: 1800, protein: 80 },
            { at: '2026-10-02T12:00', name: 'Skyr', kcal: 500, protein: 20 },
        ],
        weights: [['2026-12-26', 82.4], ['2026-12-26', 82.1], ['2026-09-14', 83]],
        goals: [['2026-09-01', 2100], ['2026-12-26', 1900]],
    });

    it('sums each day against the goal in force that day and marks what is estimated', async () => {
        const days = await log().getLogDays('2026-12-01', '2026-12-26');
        expect(days.map((row) => [row.date, row.calories, row.estimate, row.energyOnly, row.goal])).toEqual([
            ['2026-12-26', 90, 0, 0, 1900],
            ['2026-12-25', 2200, 1550, 2, 2100],
            ['2026-12-24', 1800, 0, 0, 2100],
        ]);
    });

    it('leaves today out of the month average', async () => {
        expect(await log().getLogMonths('2026-10-01', '2026-12-26', '2026-12-26')).toEqual([
            { month: '2026-12', days: 2, averageCalories: 2000 },
            { month: '2026-10', days: 1, averageCalories: 500 },
        ]);
    });

    it('starts a stretch on the first of a month and knows the earliest day', async () => {
        const repo = log();
        expect(await repo.getLogStart('2026-12-27', 3, true)).toEqual({ from: '2026-12-01', first: '2026-09-14' });
        expect(await repo.getLogStart('2026-12-27', 4, true)).toEqual({ from: '2026-10-01', first: '2026-09-14' });
        expect(await repo.getLogStart('2026-12-27', 40, false)).toEqual({ from: '2026-10-01', first: '2026-10-02' });
        expect(await repo.getLogStart('2026-09-01', 40, true)).toEqual({ from: null, first: null });
    });

    it('keeps one weigh-in a day, the last one', async () => {
        const rows = await log().getLogWeighIns('2026-09-01', '2026-12-26');
        expect(rows.map((row) => [row.date, row.weight])).toEqual([['2026-12-26', 82.1], ['2026-09-14', 83]]);
    });
});

describe('sittings', () => {
    it('splits a day at pauses, and meals written down at the same minute', async () => {
        const rows = await repository({
            entries: [
                { at: '2026-12-26T07:50', name: 'Skyr', meal: 'breakfast' },
                { at: '2026-12-26T08:20', name: 'Banán', meal: 'breakfast' },
                { at: '2026-12-26T12:30', name: 'Rohlík' },
                { at: '2026-12-25T12:00', name: 'Chléb', meal: 'dinner' },
                { at: '2026-12-25T12:00', name: 'Kuře', meal: 'lunch' },
                { at: '2026-12-25T12:00', name: 'Not listed, roughly', portion: 'estimate' },
            ],
        }).getLogEntries('2026-12-01', '2026-12-26');
        expect(rows.map((row) => [row.name, row.sitting])).toEqual([
            ['Skyr', 1], ['Banán', 1], ['Rohlík', 2],
            ['Kuře', 1], ['Chléb', 2], ['Not listed, roughly', 3],
        ]);
    });

    it('offers the latest full sitting near the time, until the day has one', async () => {
        const entries: Entry[] = [
            { at: '2026-12-23T12:10', name: 'Kuře' }, { at: '2026-12-23T12:12', name: 'Rýže' },
            { at: '2026-12-24T12:00', name: 'Kapr' },
            { at: '2026-12-24T19:00', name: 'Chléb' }, { at: '2026-12-24T19:00', name: 'Eidam' },
        ];
        const noon = 12 * 60 + 20;
        expect((await repository({ entries }).getSittingLike('2026-12-26', noon)).map((row) => row.name)).toEqual(['Kuře', 'Rýže']);
        const eaten = repository({ entries: [...entries, { at: '2026-12-26T12:00', name: 'Skyr' }] });
        expect(await eaten.getSittingLike('2026-12-26', noon)).toEqual([]);
    });
});

describe('usual foods', () => {
    it('ranks by how often a food was eaten near the time and skips what the day has', async () => {
        const usual = await repository({
            entries: [
                { at: '2026-12-20T12:00', name: 'Rýže', food: 'rice' }, { at: '2026-12-21T12:30', name: 'Rýže', food: 'rice' },
                { at: '2026-12-21T12:30', name: 'Kuře', food: 'chicken' },
                { at: '2026-12-22T07:00', name: 'Skyr', food: 'skyr' },
                { at: '2026-12-22T12:00', name: 'Rohlík', food: 'roll' }, { at: '2026-12-26T12:05', name: 'Rohlík', food: 'roll' },
                { at: '2026-12-22T12:00', name: 'Not listed, roughly', portion: 'estimate' },
            ],
        }).getUsualAt('2026-12-26', 12 * 60 + 40);
        expect(usual.map((row) => [row.name, row.uses, row.logged_at])).toEqual([
            ['Rýže', 2, '2026-12-21T12:30'], ['Kuře', 1, '2026-12-21T12:30'],
        ]);
    });
});

describe('matching a typed food', () => {
    const log = () => repository({
        foods: [['roll', 'Rohlík obyčejný'], ['wholegrain', 'Rohlík celozrnný'], ['mushroom', 'Champignon'], ['ham', 'Šunka nejvyšší jakosti', 'Le & Co'], ['hamburger', 'Hamburger']],
        entries: [
            { at: '2026-12-20T12:00', name: 'Rohlík celozrnný', food: 'wholegrain' },
            { at: '2026-12-20T12:00', name: 'Canteen', kcal: 650 }, { at: '2026-12-21T12:00', name: 'canteen', kcal: 700 },
        ],
    });

    it('prefers what was eaten before, ignoring accents and case', async () => {
        const { foods } = await log().matchFoods('ROHLIK');
        expect(foods.map((food) => [food.id, food.uses, food.closeness])).toEqual([['wholegrain', 1, 1], ['roll', 0, 1]]);
    });

    it('tells a word from letters inside one, and takes words in any order', async () => {
        const repo = log();
        expect((await repo.matchFoods('mpig')).foods.map((food) => food.closeness)).toEqual([3]);
        expect((await repo.matchFoods('jakosti šunka')).foods.map((food) => [food.id, food.closeness])).toEqual([['ham', 2]]);
        expect((await repo.matchFoods('100%')).foods).toEqual([]);
    });

    it('finds a named entry without a library food, as it was last logged', async () => {
        const { foods, named } = await log().matchFoods('canteen');
        expect(foods).toEqual([]);
        expect(named.map((entry) => [entry.name, entry.calories, entry.closeness])).toEqual([['canteen', 700, 0]]);
    });
});

it('sets each weigh-in beside the one before it, with the days logged in between', async () => {
    const log = repository({
        entries: ['2026-12-20', '2026-12-22', '2026-12-22', '2026-12-23', '2026-12-26'].map((day) => ({ at: `${day}T12:00`, name: 'Skyr' })),
        weights: [['2026-12-14', 83.1], ['2026-12-21', 82.9], ['2026-12-23', 82.4]],
    });
    expect((await log.getWeighInSteps()).map((step) => [step.date, step.previous, step.change === null ? null : Number(step.change.toFixed(1)), step.loggedDays])).toEqual([
        ['2026-12-23', '2026-12-21', -0.5, 2],
        ['2026-12-21', '2026-12-14', -0.2, 1],
        ['2026-12-14', null, null, null],
    ]);
    expect(await log.getFoodDays('2026-12-25')).toEqual(['2026-12-20', '2026-12-22', '2026-12-23']);
});

describe('the food library', () => {
    const foods = () => repository({
        foods: [['skyr', 'Skyr bílý', 'Milko'], ['roll', 'Rohlík'], ['ham', 'Šunka'], ['carp', 'Kapr']],
        entries: [
            { at: '2026-12-26T08:00', name: 'Skyr', food: 'skyr', portion: '140 g' },
            { at: '2026-12-20T08:00', name: 'Skyr', food: 'skyr', portion: '200 g' },
            { at: '2026-10-02T08:00', name: 'Rohlík', food: 'roll', portion: '2 × kus' },
            { at: '2026-12-01T08:00', name: 'Šunka', food: 'ham' },
            { at: '2026-11-01T08:00', name: 'Šunka', food: 'ham' },
            { at: '2026-10-01T08:00', name: 'Šunka', food: 'ham' },
        ],
    });
    const ask = { search: '', group: 'all', sort: { column: 'uses', desc: true }, per100: false, today: '2026-12-26', limit: 10 } as const;

    it('lists what is eaten most first, with the latest amount', async () => {
        const list = await foods().getLibrary(ask);
        expect(list.map((food) => [food.id, food.uses, food.lastDate, food.lastPortion])).toEqual([
            ['ham', 3, '2026-12-01', ''], ['skyr', 2, '2026-12-26', '140 g'], ['roll', 1, '2026-10-02', '2 × kus'], ['carp', 0, null, ''],
        ]);
    });

    it('finds words without their accents, in the name and the brand', async () => {
        expect((await foods().getLibrary({ ...ask, search: 'sunk' })).map((food) => food.id)).toEqual(['ham']);
        expect((await foods().getLibrary({ ...ask, search: 'milko sky' })).map((food) => food.id)).toEqual(['skyr']);
    });

    it('sorts by name and by the latest day', async () => {
        expect((await foods().getLibrary({ ...ask, sort: { column: 'name', desc: false } })).map((food) => food.id)).toEqual(['carp', 'roll', 'skyr', 'ham']);
        expect((await foods().getLibrary({ ...ask, sort: { column: 'last', desc: true } })).map((food) => food.id)).toEqual(['skyr', 'ham', 'roll', 'carp']);
    });

    it('counts and lists the groups', async () => {
        expect(await foods().getLibraryCounts('', '2026-12-26')).toEqual({ all: 4, month: 2, once: 1, never: 1, favorite: 0 });
        expect(await foods().getLibraryCounts('kapr', '2026-12-26')).toMatchObject({ all: 1, never: 1, month: 0 });
        expect(await foods().getLibraryCounts('nothing', '2026-12-26')).toMatchObject({ all: 0, month: 0 });
        expect((await foods().getLibrary({ ...ask, group: 'never' })).map((food) => food.id)).toEqual(['carp']);
        expect((await foods().getLibrary({ ...ask, group: 'month' })).map((food) => food.id)).toEqual(['ham', 'skyr']);
    });

    it('reads a food\'s history newest first', async () => {
        expect((await foods().getFoodEntries('ham', 2)).map((entry) => entry.logged_at)).toEqual(['2026-12-01T08:00', '2026-11-01T08:00']);
    });
});
