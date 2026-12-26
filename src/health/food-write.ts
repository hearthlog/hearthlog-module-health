/**
 * Changes to a library food: its values, its portions, removing it, and
 * merging it into another. What was logged keeps the numbers it was logged
 * with. Each change says what it did and can be undone.
 */

import type { AppEvent, CalorieEntry, FoodItem, RemoveFoodItemEvent, UpdateCalorieEntryEvent, UpdateFoodItemEvent } from '@hearthlog/sdk/data';
import { executeLocalCommand } from '@hearthlog/sdk/data';
import { notify, refreshPageData } from '@hearthlog/sdk/runtime';
import type { ExternalFoodImport } from '../calories/external-food.js';
import { parseStoredServings } from '../calories/servings.js';
import { importFoodEvent } from './entries.js';

export type FoodChanges = Omit<UpdateFoodItemEvent['payload'], 'id'>;

const stamp = () => ({ id: crypto.randomUUID(), timestamp: Date.now() });
export const updateFoodEvent = (id: string, changes: FoodChanges): UpdateFoodItemEvent => ({ ...stamp(), type: 'FOOD_ITEM_UPDATED', payload: { id, ...changes } });
const removeFoodEvent = (id: string): RemoveFoodItemEvent => ({ ...stamp(), type: 'FOOD_ITEM_REMOVED', payload: { id } });
const linkEvent = (entryId: string, foodItemId: string): UpdateCalorieEntryEvent => ({ ...stamp(), type: 'CALORIE_ENTRY_UPDATED', payload: { id: entryId, foodItemId } });

/** Every value of a food, as an event writes them. */
function values(food: FoodItem): Omit<ExternalFoodImport, 'id'> {
    return {
        name: food.name,
        brand: food.brand ?? '',
        caloriesPer100g: Number(food.calories_per_100g),
        proteinPer100g: Number(food.protein_per_100g),
        carbsPer100g: Number(food.carbs_per_100g),
        fatPer100g: Number(food.fat_per_100g),
        defaultServingG: Number(food.default_serving_g),
        servingLabel: food.serving_label ?? '',
        favorite: Boolean(food.favorite),
        sourceProvider: food.source_provider ?? '',
        sourceId: food.source_id ?? '',
        sourceSlug: food.source_slug ?? '',
        sourceDataVersion: food.source_data_version ?? '',
        sourceMissingNutrients: food.source_missing_nutrients ?? '',
        sourceEan: food.source_ean ?? '',
        sourceEanConfidence: food.source_ean_confidence ?? '',
        sourceServingsJson: food.source_servings_json ?? '[]',
    } as Omit<ExternalFoodImport, 'id'>;
}

/** The values a change replaces. */
export function valuesBefore(food: FoodItem, changes: FoodChanges): FoodChanges {
    const all = values(food) as unknown as Record<string, unknown>;
    return Object.fromEntries(Object.keys(changes).map((key) => [key, all[key]])) as FoodChanges;
}

/** Taking a food out, or moving its entries to another. Undo adds it again as a new food and gives it its entries back. */
export function leavingEvents(food: FoodItem, entries: readonly CalorieEntry[], into: FoodItem | null): { events: AppEvent[]; undo: AppEvent[] } {
    const again = { ...values(food), id: crypto.randomUUID() } as ExternalFoodImport;
    return {
        events: [...(into ? entries.map((entry) => linkEvent(entry.id, into.id)) : []), removeFoodEvent(food.id)],
        undo: [importFoodEvent(again), ...entries.map((entry) => linkEvent(entry.id, again.id))],
    };
}

/** A portion added to those a food can be logged in. */
export function withPortion(food: FoodItem, label: string, grams: number): FoodChanges {
    const kept = parseStoredServings(food.source_servings_json).filter((serving) => serving.label !== label);
    return { sourceServingsJson: JSON.stringify([...kept, { label, title: label, amount: grams, unit: 'g' }]) };
}

/** A portion taken out, whether it is the food's own or one that came with it. */
export function withoutPortion(food: FoodItem, label: string): FoodChanges {
    const servings = parseStoredServings(food.source_servings_json);
    const kept = servings.filter((serving) => (serving.label?.trim() || serving.title.trim()) !== label);
    return {
        ...(kept.length !== servings.length ? { sourceServingsJson: JSON.stringify(kept) } : {}),
        ...(food.serving_label?.trim() === label ? { servingLabel: '', defaultServingG: Number(food.default_serving_g) || 100 } : {}),
    };
}

async function save(events: AppEvent[], undo: AppEvent[], message: string): Promise<void> {
    await executeLocalCommand(events);
    await refreshPageData('app:foods', 'app:calories');
    notify.success(message, {
        label: 'Undo',
        run: async () => {
            try {
                await executeLocalCommand(undo.map((event) => ({ ...event, id: crypto.randomUUID(), timestamp: Date.now() }) as AppEvent));
                await refreshPageData('app:foods', 'app:calories');
            } catch {
                notify.error('Could not undo');
            }
        },
    });
}

export function changeFood(food: FoodItem, changes: FoodChanges, message: string): Promise<void> {
    return save([updateFoodEvent(food.id, changes)], [updateFoodEvent(food.id, valuesBefore(food, changes))], message);
}

export function removeFood(food: FoodItem, entries: readonly CalorieEntry[]): Promise<void> {
    const { events, undo } = leavingEvents(food, entries, null);
    return save(events, undo, `Removed ${food.name}`);
}

export function mergeFood(food: FoodItem, entries: readonly CalorieEntry[], into: FoodItem): Promise<void> {
    const { events, undo } = leavingEvents(food, entries, into);
    return save(events, undo, `${food.name} is now ${into.name}`);
}
