import { expect, it, vi } from 'vitest';
import type { CalorieEntry } from '@hearthlog/sdk/data';
import { amountEdit, readAmount } from './entry-edit.js';

vi.mock('@hearthlog/sdk/runtime', () => ({ notify: {}, refreshPageData: async () => {} }));

const entry = (extra: Partial<CalorieEntry>) => ({ id: 'e', name: 'Rohlík', calories: 200, protein_g: 6, carbs_g: 40, fat_g: 2, quantity_g: 0, portion_label: '', ...extra }) as CalorieEntry;

it('edits pieces as pieces and keeps their name', () => {
    const edit = amountEdit(entry({ quantity_g: 86, portion_label: '2 × piece' }));
    expect([edit.value, edit.unit]).toEqual([2, 'piece']);
    expect(edit.changes(3)).toMatchObject({ quantityG: 129, calories: 300, proteinG: 9, portionLabel: '3 × piece' });
});

it('edits a weighed entry in grams', () => {
    const edit = amountEdit(entry({ quantity_g: 100, portion_label: '100 g' }));
    expect([edit.value, edit.unit]).toEqual([100, 'g']);
    expect(edit.changes(50)).toMatchObject({ quantityG: 50, calories: 100, portionLabel: '50 g' });
});

it('edits a number with a name as energy', () => {
    const edit = amountEdit(entry({ protein_g: 0, carbs_g: 0, fat_g: 0 }));
    expect([edit.value, edit.unit]).toEqual([200, 'kcal']);
    expect(edit.changes(650)).toEqual({ calories: 650, proteinG: 0, carbsG: 0, fatG: 0 });
    expect(edit.changes(0)).toBeNull();
});

it('reads a decimal comma', () => {
    expect([readAmount('1,5'), readAmount('1 200'), readAmount(''), readAmount('abc'), readAmount('-3')]).toEqual([1.5, 1200, null, null, null]);
});
