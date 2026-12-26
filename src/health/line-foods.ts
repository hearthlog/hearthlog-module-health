/**
 * What a typed food can mean, best guess first: a library food in the portion
 * typed or the one eaten last time, an earlier entry without a library food,
 * or a number with a name. SQL finds and ranks the names (`matchFoods`); this
 * turns each into an entry ready to save.
 */

import type { CalorieEntry, FoodItem } from '@hearthlog/sdk/data';
import { queryDatabase } from '@hearthlog/sdk/data';
import type { ExternalFoodImport } from '../calories/external-food.js';
import type { FoodMatches, MatchCloseness } from '../data/log.js';
import { draftFromEntry, draftFromFood, foodPortions, lastPortion, type EntryDraft, type PortionChoice } from './entries.js';
import { quickCalories, quickPortion, searchStems, type QuickEntry } from './quick-entry.js';

export interface MeasuredFood {
    food: FoodItem;
    amount: number;
    choice: PortionChoice;
}

export interface FoodOption {
    /** `food:<id>`, `entry:<name>` or `number`. */
    key: string;
    draft: EntryDraft;
    imported: ExternalFoodImport | null;
    /** Close enough to add without asking. */
    sure: boolean;
    /** The amount the draft stands for; null when only the energy is known. */
    measured: MeasuredFood | null;
}

export type TermFoods = FoodMatches & {
    /** Each library food's latest entry, for its usual portion. */
    lasts: CalorieEntry[];
};

const NOTHING: TermFoods = { foods: [], named: [], lasts: [] };
/** Letters found inside a word ("mpig" in "Champignon") are a hint, not an answer. */
const INSIDE_ONLY: MatchCloseness = 3;

/** The foods a term fits, trying shorter forms of an inflected word until one does. */
export async function lookUpTerm(term: string): Promise<TermFoods> {
    if (!term.trim()) return NOTHING;
    return queryDatabase(async (repositories) => {
        let hint: TermFoods | null = null;
        for (const stem of searchStems(term)) {
            const matches = await repositories.healthLog.matchFoods(stem);
            if (matches.foods.length + matches.named.length === 0) continue;
            const lasts = await repositories.calories.getLastEntriesForFoods(matches.foods.map((food) => food.id));
            const found = { ...matches, lasts };
            if ([...matches.foods, ...matches.named].some((match) => match.closeness < INSIDE_ONLY)) return found;
            hint ??= found;
        }
        return hint ?? NOTHING;
    });
}

/** A food in the amount typed: pieces, grams, an energy to reach, or the way it was eaten last time. */
export function measureFood(food: FoodItem, entry: QuickEntry, last: CalorieEntry | undefined): { draft: EntryDraft; measured: MeasuredFood } {
    const grams = { label: 'g', grams: 1 };
    const of = (amount: number, choice: PortionChoice) => ({ draft: draftFromFood(food, amount, choice), measured: { food, amount, choice } });
    const per100 = Number(food.calories_per_100g) || 0;
    if (entry.unit === 'kcal' && entry.amount && per100 > 0) {
        const weighed = of(Math.round((entry.amount / per100) * 100), grams);
        return { ...weighed, draft: { ...weighed.draft, calories: Math.round(entry.amount) } };
    }
    const portion = quickPortion(entry);
    if (portion.kind === 'grams') return of(portion.grams, grams);
    const usual = lastPortion(food, last);
    if (portion.kind === 'usual') return of(usual.amount, usual.choice);
    // "2 rohlíky" counts pieces where the food has them, else times the usual portion.
    const piece = usual.choice.label !== 'g' ? usual.choice : foodPortions(food)[0];
    return piece.label !== 'g' ? of(portion.count, piece) : of(portion.count * usual.amount, grams);
}

/** The same reading in an amount set by hand. */
export function withAmount(option: FoodOption, amount: number, choice: PortionChoice): FoodOption {
    if (!option.measured) return option;
    const { food } = option.measured;
    return { ...option, draft: draftFromFood(food, amount, choice), measured: { food, amount, choice } };
}

/** An earlier entry without a library food in the amount typed; null when that amount says nothing about it. */
function draftForNamed(entry: CalorieEntry, typed: QuickEntry): EntryDraft | null {
    const calories = quickCalories(typed);
    if (calories) return numberDraft(entry.name, calories.calories);
    const portion = quickPortion(typed);
    if (portion.kind === 'usual') return draftFromEntry(entry);
    if (portion.kind === 'count') return draftFromEntry(entry, portion.count);
    const weighed = Number(entry.quantity_g) || 0;
    return weighed > 0 ? draftFromEntry(entry, portion.grams / weighed) : null;
}

export function numberDraft(name: string, calories: number): EntryDraft {
    return { name, calories, proteinG: 0, carbsG: 0, fatG: 0, foodItemId: '', quantityG: 0, portionLabel: '' };
}

/** Every reading of a typed food, the likeliest first. */
export function foodOptions(entry: QuickEntry, found: TermFoods): FoodOption[] {
    const foods = found.foods.map((food) => ({
        closeness: food.closeness,
        option: {
            key: `food:${food.id}`,
            ...measureFood(food, entry, found.lasts.find((last) => last.food_item_id === food.id)),
            imported: null,
            sure: food.closeness < INSIDE_ONLY,
        },
    }));
    const named = found.named.flatMap((match) => {
        const draft = draftForNamed(match, entry);
        return draft ? [{ closeness: match.closeness, option: { key: `entry:${match.name.trim().toLocaleLowerCase()}`, draft, imported: null, sure: match.closeness < INSIDE_ONLY, measured: null } }] : [];
    });
    // SQL ranked the foods; an earlier entry goes first only when its name fits better than any food's.
    const closest = Math.min(...foods.map((food) => food.closeness), INSIDE_ONLY);
    const ranked: FoodOption[] = [
        ...named.filter((match) => match.closeness < closest),
        ...foods,
        ...named.filter((match) => match.closeness >= closest),
    ].map((match) => match.option);

    const calories = entry.term ? quickCalories(entry) : null;
    if (calories && !ranked.some((option) => option.sure && option.draft.calories === calories.calories && !option.draft.foodItemId && option.draft.name.toLocaleLowerCase() === calories.name.toLocaleLowerCase())) {
        const typed: FoodOption = { key: 'number', draft: numberDraft(calories.name, calories.calories), imported: null, sure: true, measured: null };
        const firstHint = ranked.findIndex((option) => !option.sure);
        ranked.splice(firstHint === -1 ? ranked.length : firstHint, 0, typed);
    }
    return ranked;
}
