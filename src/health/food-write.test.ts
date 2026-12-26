import { describe, expect, it, vi } from 'vitest';
import type { CalorieEntry, FoodItem } from '@hearthlog/sdk/data';

vi.mock('@hearthlog/sdk/runtime', () => ({ notify: {}, refreshPageData: vi.fn() }));

import { leavingEvents, valuesBefore, withPortion, withoutPortion } from './food-write.js';

const food = (values: Partial<FoodItem> = {}) => ({
    id: 'roll', name: 'Rohlík', brand: 'Penam', calories_per_100g: 290, protein_per_100g: 9, carbs_per_100g: 57, fat_per_100g: 2.7,
    default_serving_g: 43, serving_label: 'kus', favorite: true, source_provider: 'manual', source_servings_json: '[]', ...values,
}) as FoodItem;
const entries = [{ id: 'a' }, { id: 'b' }] as CalorieEntry[];

describe('changing a food', () => {
    it('keeps the values a change replaces', () => {
        expect(valuesBefore(food(), { caloriesPer100g: 300, name: 'Roll' })).toEqual({ caloriesPer100g: 290, name: 'Rohlík' });
    });

    it('adds a portion beside the ones it has, and replaces one of the same name', () => {
        const once = food({ source_servings_json: withPortion(food(), 'velký', 60).sourceServingsJson });
        expect(JSON.parse(withPortion(once, 'velký', 65).sourceServingsJson ?? '')).toEqual([{ label: 'velký', title: 'velký', amount: 65, unit: 'g' }]);
    });

    it('takes out a portion wherever it is kept', () => {
        expect(withoutPortion(food(), 'kus')).toEqual({ servingLabel: '', defaultServingG: 43 });
        const extra = food({ source_servings_json: withPortion(food(), 'velký', 60).sourceServingsJson });
        expect(withoutPortion(extra, 'velký')).toEqual({ sourceServingsJson: '[]' });
    });
});

describe('removing and merging', () => {
    it('moves the entries before the food goes, and leaves their numbers alone', () => {
        const { events } = leavingEvents(food(), entries, food({ id: 'other' }));
        expect(events.map((event) => [event.type, event.payload])).toEqual([
            ['CALORIE_ENTRY_UPDATED', { id: 'a', foodItemId: 'other' }],
            ['CALORIE_ENTRY_UPDATED', { id: 'b', foodItemId: 'other' }],
            ['FOOD_ITEM_REMOVED', { id: 'roll' }],
        ]);
    });

    it('comes back with every value and its entries', () => {
        const { events, undo } = leavingEvents(food(), entries, null);
        expect(events).toHaveLength(1);
        expect(undo[0]).toMatchObject({ type: 'FOOD_ITEM_ADDED', payload: { name: 'Rohlík', brand: 'Penam', caloriesPer100g: 290, defaultServingG: 43, servingLabel: 'kus', favorite: true } });
        const id = (undo[0].payload as { id: string }).id;
        expect(undo.slice(1).map((event) => event.payload)).toEqual([{ id: 'a', foodItemId: id }, { id: 'b', foodItemId: id }]);
    });
});
