import type { LibraryFood } from '../data/log.js';
import type { CalorieEntry } from '@hearthlog/sdk/data';
import { lastPortion, portionText } from './entries.js';

/** The portion a library food is usually eaten in: the latest one, or its own before it was ever logged. */
export function libraryPortion(food: LibraryFood): { text: string; grams: number } {
    const last = food.uses > 0 ? ({ quantity_g: food.lastGrams, portion_label: food.lastPortion } as CalorieEntry) : undefined;
    const { amount, choice } = lastPortion(food, last);
    return { text: portionText(amount, choice), grams: amount * choice.grams };
}
