import { describe, expect, it, vi } from 'vitest';
import type { CalorieEntry, FoodItem } from '@hearthlog/sdk/data';

vi.mock('@hearthlog/sdk/runtime', () => ({ notify: {}, refreshPageData: vi.fn() }));

import { draftFromFood, foodPortions, lastPortion, portionText } from './entries.js';

const bread = { id: 'b', name: 'Chléb', calories_per_100g: 240, default_serving_g: 50, serving_label: 'krajíc', source_provider: 'manual', source_servings_json: '[]' } as FoodItem;
const last = (portion_label: string, quantity_g: number) => ({ portion_label, quantity_g }) as CalorieEntry;
const slice = { label: 'krajíc', grams: 50 };

describe('portions', () => {
    it('names a part of a piece as it is, not rounded', () => {
        expect(portionText(1.5, slice)).toBe('1,5 × krajíc');
        expect(draftFromFood(bread, 0.5, slice)).toMatchObject({ portionLabel: '0,5 × krajíc', quantityG: 25, calories: 60 });
        expect(portionText(2, slice)).toBe('2 × krajíc');
    });

    it('comes back the way it was eaten last', () => {
        expect(lastPortion(bread, last('2 × krajíc', 100))).toEqual({ amount: 2, choice: slice });
        expect(lastPortion(bread, last('80 g', 80))).toEqual({ amount: 80, choice: { label: 'g', grams: 1 } });
        // Labels written before parts of a piece were named said 2 for 1,5.
        expect(lastPortion(bread, last('2 × krajíc', 75)).amount).toBe(1.5);
    });

    it('does not take a weight for a piece', () => {
        expect(foodPortions({ ...bread, serving_label: '100 g' })).toEqual([{ label: 'g', grams: 1 }]);
        expect(lastPortion({ ...bread, serving_label: '100 g' }, undefined)).toEqual({ amount: 50, choice: { label: 'g', grams: 1 } });
    });

    it('keeps the count when a piece weighs something else by now', () => {
        expect(lastPortion(bread, last('1 × krajíc', 36))).toEqual({ amount: 1, choice: slice });
    });
});
