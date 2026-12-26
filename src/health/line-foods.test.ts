import { describe, expect, it, vi } from 'vitest';
import type { CalorieEntry } from '@hearthlog/sdk/data';
import type { FoodMatch } from '../data/log.js';
import { foodOptions, withAmount, type TermFoods } from './line-foods.js';
import { parseQuickEntry } from './quick-entry.js';

// The runtime barrel imports the shell's components; reading a line needs none of it.
vi.mock('@hearthlog/sdk/runtime', () => ({ notify: {}, refreshPageData: async () => {} }));

const food = (id: string, name: string, extra: Partial<FoodMatch> = {}) => ({
    id, name, brand: '', calories_per_100g: 200, protein_per_100g: 10, carbs_per_100g: 0, fat_per_100g: 0,
    default_serving_g: 100, serving_label: '', source_servings_json: '[]', uses: 1, closeness: 1, ...extra,
}) as FoodMatch;
const last = (foodId: string, grams: number, portion: string) => ({ food_item_id: foodId, quantity_g: grams, portion_label: portion }) as CalorieEntry;
const named = (name: string, calories: number, closeness: 0 | 1 | 2 | 3 = 0) => ({ name, calories, protein_g: 0, carbs_g: 0, fat_g: 0, quantity_g: 0, portion_label: '', food_item_id: '', closeness }) as TermFoods['named'][number];
const read = (text: string, found: Partial<TermFoods> = {}) => foodOptions(parseQuickEntry(text), { foods: [], named: [], lasts: [], ...found })
    .map((option) => `${option.sure ? '' : '? '}${option.draft.name} | ${option.draft.portionLabel || '-'} | ${option.draft.calories}`);

const roll = food('roll', 'Rohlík', { default_serving_g: 43, serving_label: 'piece' });
const ham = food('ham', 'Šunka');

describe('foodOptions', () => {
    it('counts pieces, weighs grams, and repeats the last portion', () => {
        expect(read('2 rohlíky', { foods: [roll] })).toEqual(['Rohlík | 2 × piece | 172']);
        expect(read('šunka 30', { foods: [ham] })[0]).toBe('Šunka | 30 g | 60');
        expect(read('šunka', { foods: [ham], lasts: [last('ham', 45, '45 g')] })).toEqual(['Šunka | 45 g | 90']);
        expect(read('2 šunka', { foods: [ham], lasts: [last('ham', 45, '45 g')] })).toEqual(['Šunka | 90 g | 180']);
    });

    it('takes an amount set by hand in any portion', () => {
        const [option] = foodOptions(parseQuickEntry('2 rohlíky'), { foods: [roll], named: [], lasts: [] });
        expect(withAmount(option, 3, option.measured!.choice).draft).toMatchObject({ portionLabel: '3 × piece', calories: 258 });
        expect(withAmount(option, 50, { label: 'g', grams: 1 }).draft).toMatchObject({ portionLabel: '50 g', calories: 100 });
    });

    it('turns kcal of a known food into its weight', () => {
        expect(read('šunka 90 kcal', { foods: [ham] })[0]).toBe('Šunka | 45 g | 90');
    });

    it('offers a bare number as kcal after the food it could weigh', () => {
        expect(read('šunka 150', { foods: [ham] })).toEqual(['Šunka | 150 g | 300', 'Šunka | - | 150']);
    });

    it('logs a number with a name when no food fits', () => {
        expect(read('canteen 650')).toEqual(['Canteen | - | 650']);
        expect(read('canteen 650', { named: [named('Canteen', 600)] })).toEqual(['Canteen | - | 650']);
        expect(read('canteen 650', { named: [named('Canteen soup', 600, 1)] })).toEqual(['Canteen soup | - | 650', 'Canteen | - | 650']);
        expect(read('canteen', { named: [named('Canteen', 600)] })).toEqual(['Canteen | - | 600']);
        expect(read('canteen')).toEqual([]);
    });

    it('puts an earlier entry first only when its name fits better', () => {
        const soup = food('soup', 'Canteen soup');
        expect(read('canteen', { foods: [soup], named: [named('Canteen', 600)] })[0]).toBe('Canteen | - | 600');
        expect(read('canteen', { foods: [{ ...soup, closeness: 0 }], named: [named('Canteen', 600)] })[0]).toBe('Canteen soup | 100 g | 200');
    });

    it('only hints at a food whose name merely contains the letters', () => {
        const mushroom = food('m', 'Champignon', { closeness: 3 });
        expect(read('mpig', { foods: [mushroom] })).toEqual(['? Champignon | 100 g | 200']);
        expect(read('mpig 300', { foods: [mushroom] })).toEqual(['Mpig | - | 300', '? Champignon | 300 g | 600']);
    });
});
