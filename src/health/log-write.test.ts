import { describe, expect, it, vi } from 'vitest';
import type { CalorieEntry } from '@hearthlog/sdk/data';
import { DEFAULT_MEAL_SLOTS } from '../calories/logic.js';
import { dayState, estimateAfter, lineEvents, type LineSave } from './log-write.js';

// Writing goes through the browser's store; these tests only look at the events.
vi.mock('@hearthlog/sdk/runtime', () => ({ notify: {}, refreshPageData: async () => {} }));

const draft = (name: string, calories: number) => ({ draft: { name, calories, proteinG: 1, carbsG: 1, fatG: 1, foodItemId: 'f', quantityG: 100, portionLabel: '100 g' }, imported: null });
const line = (extra: Partial<LineSave>): LineSave => ({ date: '2026-12-25', time: '12:30', foods: [], rough: null, weight: null, ...extra });
const entry = (id: string, calories: number, estimate = false) => ({ id, name: estimate ? 'Not listed, roughly' : 'Skyr', calories, meal_type: 'snack', logged_at: '2026-12-25T23:59', food_item_id: estimate ? '' : 'f', portion_label: estimate ? 'estimate' : '' }) as CalorieEntry;
const save = (value: LineSave, entries: CalorieEntry[] = []) => lineEvents(value, dayState(entries), DEFAULT_MEAL_SLOTS);

describe('lineEvents', () => {
    it('puts foods and a weigh-in into one command and leaves Undo to the shell', () => {
        const { events, undo } = save(line({ foods: [draft('Rohlík', 250), draft('Šunka', 33)], weight: { kg: 82.1, heightCm: 182 } }));
        expect(events.map((event) => event.type)).toEqual(['CALORIE_ENTRY_ADDED', 'CALORIE_ENTRY_ADDED', 'WEIGHTLOG_ADDED']);
        expect(events[0].payload).toMatchObject({ name: 'Rohlík', mealType: 'lunch', loggedAt: '2026-12-25T12:30' });
        expect(events[2].payload).toMatchObject({ weight: 82.1, height: 182, date: '2026-12-25' });
        expect(undo).toBeNull();
    });

    it('logs the rest of a rough day beside what is listed', () => {
        const { events, undo } = save(line({ rough: 2200 }), [entry('a', 600)]);
        expect(events).toHaveLength(1);
        expect(events[0].payload).toMatchObject({ name: 'Not listed, roughly', calories: 1600, portionLabel: 'estimate', loggedAt: '2026-12-25T23:59' });
        expect(undo).toBeNull();
    });

    it('takes a later food out of the estimate, so the day keeps its total', () => {
        const { events, undo } = save(line({ foods: [draft('Kapr', 500)] }), [entry('a', 600), entry('rest', 1600, true)]);
        expect(events[1]).toMatchObject({ type: 'CALORIE_ENTRY_UPDATED', payload: { id: 'rest', calories: 1100 } });
        expect(undo?.at(-1)).toMatchObject({ type: 'CALORIE_ENTRY_UPDATED', payload: { id: 'rest', calories: 1600 } });
        expect(undo?.[0]).toMatchObject({ type: 'CALORIE_ENTRY_REMOVED', payload: { id: (events[0].payload as { id: string }).id } });
    });

    it('drops the estimate once the list has caught up, and Undo brings it back', () => {
        const { events, undo } = save(line({ foods: [draft('Svíčková', 900)] }), [entry('rest', 700, true)]);
        expect(events[1]).toMatchObject({ type: 'CALORIE_ENTRY_REMOVED', payload: { id: 'rest' } });
        expect(undo?.at(-1)).toMatchObject({ type: 'CALORIE_ENTRY_ADDED', payload: { calories: 700, portionLabel: 'estimate' } });
    });

    it('changes the estimate instead of adding a second one', () => {
        expect(save(line({ rough: 2500 }), [entry('a', 600), entry('rest', 1600, true)]).events).toMatchObject([{ type: 'CALORIE_ENTRY_UPDATED', payload: { id: 'rest', calories: 1900 } }]);
        expect(save(line({ rough: 2200 }), [entry('a', 600), entry('rest', 1600, true)]).events).toEqual([]);
    });
});

it('never estimates below what is listed', () => {
    expect(estimateAfter({ listed: 2300, estimate: null }, 0, 2200)).toBe(0);
    expect(estimateAfter({ listed: 300, estimate: null }, 400, null)).toBe(0);
});
