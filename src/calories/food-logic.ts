import type { FoodItem } from '@hearthlog/sdk/data';
import type { NutritionTotals } from './logic.js';

export interface FoodItemDraft {
    name: string;
    brand: string;
    caloriesPer100g: number | null;
    proteinPer100g: number | null;
    carbsPer100g: number | null;
    fatPer100g: number | null;
    defaultServingG: number | null;
    servingLabel: string;
    favorite: boolean;
}

function roundNutrition(value: number): number {
    return Number(value.toFixed(1));
}

export function calculateNutritionForQuantity(
    food: FoodItem,
    quantityG: number,
): NutritionTotals {
    const factor = Math.max(0, quantityG) / 100;
    return {
        calories: roundNutrition(food.calories_per_100g * factor),
        proteinG: roundNutrition(food.protein_per_100g * factor),
        carbsG: roundNutrition(food.carbs_per_100g * factor),
        fatG: roundNutrition(food.fat_per_100g * factor),
    };
}

/**
 * Return the food's configured serving label when it represents a named
 * portion. Imported catalog foods can carry real serving labels (`kus`,
 * `porce`, …); a label that is only a weight, such as the "100 g" older
 * imports wrote, is a quantity rather than a serving.
 */
export function specificServingLabel(
    food: Pick<FoodItem, 'serving_label'>,
): string | null {
    const label = food.serving_label.trim();
    if (!label || /^\d+(?:[.,]\d+)?\s*g$/i.test(label)) return null;
    return label;
}

export function validateFoodItemDraft(draft: FoodItemDraft): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!draft.name.trim()) errors.name = 'Enter a food name.';
    if (
        draft.caloriesPer100g === null ||
        !Number.isFinite(draft.caloriesPer100g) ||
        draft.caloriesPer100g < 0
    ) {
        errors.caloriesPer100g = 'Calories per 100 g cannot be negative.';
    }
    for (const [key, value, label] of [
        ['proteinPer100g', draft.proteinPer100g, 'Protein'],
        ['carbsPer100g', draft.carbsPer100g, 'Carbohydrates'],
        ['fatPer100g', draft.fatPer100g, 'Fat'],
    ] as const) {
        if (value !== null && (!Number.isFinite(value) || value < 0)) {
            errors[key] = `${label} cannot be negative.`;
        }
    }
    if (
        draft.defaultServingG === null ||
        !Number.isFinite(draft.defaultServingG) ||
        draft.defaultServingG <= 0
    ) {
        errors.defaultServingG = 'Default serving must be greater than zero.';
    }
    return errors;
}
