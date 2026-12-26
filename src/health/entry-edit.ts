import type { CalorieEntry, UpdateCalorieEntryEvent } from '@hearthlog/sdk/data';
import { portionText, scaledEntry } from './entries.js';

type EntryChanges = Partial<UpdateCalorieEntryEvent['payload']>;

/** How an entry's amount is changed in place: in its own pieces, in grams, or as plain energy. */
export interface AmountEdit {
    value: number;
    unit: string;
    /** The fields a new amount changes; null for one that makes no sense. */
    changes: (value: number) => EntryChanges | null;
}

const PIECES = /^([\d.,]+)\s*×\s*(.+)$/;

export function amountEdit(entry: CalorieEntry): AmountEdit {
    const grams = Number(entry.quantity_g) || 0;
    const calories = Number(entry.calories) || 0;
    const pieces = PIECES.exec(entry.portion_label ?? '');
    const count = pieces ? Number(pieces[1].replace(',', '.')) : 0;
    if (pieces && count > 0 && grams > 0) {
        const choice = { label: pieces[2], grams: grams / count };
        return { value: count, unit: choice.label, changes: (value) => (value > 0 ? { ...scaledEntry(entry, value * choice.grams), portionLabel: portionText(value, choice) } : null) };
    }
    if (grams > 0) return { value: Math.round(grams), unit: 'g', changes: (value) => (value > 0 ? scaledEntry(entry, value) : null) };
    return {
        value: Math.round(calories),
        unit: 'kcal',
        changes: (value) => {
            if (!(value > 0)) return null;
            const scale = (part: number) => (calories > 0 ? Number((((Number(part) || 0) * value) / calories).toFixed(1)) : 0);
            return { calories: Math.round(value), proteinG: scale(entry.protein_g), carbsG: scale(entry.carbs_g), fatG: scale(entry.fat_g) };
        },
    };
}

/** `2`, `1,5` or `1.5`; null for anything else. */
export function readAmount(text: string): number | null {
    const value = Number(text.replace(/\s/g, '').replace(',', '.'));
    return text.trim() && Number.isFinite(value) && value > 0 ? value : null;
}
