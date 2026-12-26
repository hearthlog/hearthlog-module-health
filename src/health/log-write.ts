/**
 * Saving a typed line: foods, a weigh-in and a rough day go in as one command,
 * so one Undo takes all of it back.
 *
 * A rough day is an ordinary entry named "Not listed, roughly" for the part
 * nothing accounts for. Listing a food later takes its energy out of that
 * entry, so "about 2 200" stays about 2 200.
 */

import type { AddWeightlogEvent, AppEvent, CalorieEntry, RemoveWeightlogEvent, UpdateCalorieEntryEvent } from '@hearthlog/sdk/data';
import { executeLocalCommand } from '@hearthlog/sdk/data';
import { notify, refreshPageData } from '@hearthlog/sdk/runtime';
import { formatFixed, formatNumber } from '@hearthlog/sdk/format';
import type { ExternalFoodImport } from '../calories/external-food.js';
import { resolveDefaultMeal, type MealSlotView } from '../calories/logic.js';
import { ESTIMATE_PORTION } from '../data/log.js';
import { addEntryEvent, draftFromEntry, importFoodEvent, removeEntryEvent, type EntryDraft } from './entries.js';
import { isEstimate } from './log-rows.js';

export const ESTIMATE_NAME = 'Not listed, roughly';

/** What a day already holds when a line is added to it. */
export interface DayState {
    /** Energy of the listed foods, without the estimate. */
    listed: number;
    estimate: CalorieEntry | null;
}

export function dayState(entries: readonly CalorieEntry[]): DayState {
    const estimate = entries.find((entry) => isEstimate(entry)) ?? null;
    return { listed: Math.round(entries.reduce((sum, entry) => (isEstimate(entry) ? sum : sum + (Number(entry.calories) || 0)), 0)), estimate };
}

export interface LineSave {
    date: string;
    /** `HH:MM`. */
    time: string;
    foods: { draft: EntryDraft; imported: ExternalFoodImport | null }[];
    /** What the whole day came to, roughly. */
    rough: number | null;
    weight: { kg: number; heightCm: number } | null;
}

/** What is left of a rough day once `added` more is listed; zero when the list has caught up. */
export function estimateAfter(day: DayState, added: number, rough: number | null): number {
    if (rough !== null) return Math.max(0, rough - day.listed - added);
    return day.estimate ? Math.max(0, Math.round(Number(day.estimate.calories)) - added) : 0;
}

/** The events of a line, and those that take it back where the shell's own Undo cannot. */
export function lineEvents(line: LineSave, day: DayState, slots: readonly MealSlotView[]): { events: AppEvent[]; undo: AppEvent[] | null } {
    const loggedAt = `${line.date}T${line.time}`;
    const meal = resolveDefaultMeal(slots, loggedAt);
    const imports = new Map(line.foods.flatMap(({ imported }) => (imported ? [[imported.id, imported]] : [])));
    const added = line.foods.map(({ draft }) => addEntryEvent(draft, meal, loggedAt));
    const events: AppEvent[] = [...[...imports.values()].map(importFoodEvent), ...added];
    const undo: AppEvent[] = added.map((event) => removeEntryEvent(event.payload.id));
    let shellCanUndo = true;

    const rest = estimateAfter(day, line.foods.reduce((sum, { draft }) => sum + draft.calories, 0), line.rough);
    const before = day.estimate;
    if (before && rest > 0 && rest !== Math.round(Number(before.calories))) {
        const change = (calories: number): UpdateCalorieEntryEvent => ({ id: crypto.randomUUID(), type: 'CALORIE_ENTRY_UPDATED', timestamp: Date.now(), payload: { id: before.id, calories } });
        events.push(change(rest));
        undo.push(change(Number(before.calories)));
        shellCanUndo = false;
    } else if (before && rest === 0) {
        events.push(removeEntryEvent(before.id));
        undo.push(addEntryEvent(draftFromEntry(before), before.meal_type, String(before.logged_at)));
        shellCanUndo = false;
    } else if (!before && rest > 0) {
        const estimate = addEntryEvent(
            { name: ESTIMATE_NAME, calories: rest, proteinG: 0, carbsG: 0, fatG: 0, foodItemId: '', quantityG: 0, portionLabel: ESTIMATE_PORTION },
            resolveDefaultMeal(slots, `${line.date}T23:59`), `${line.date}T23:59`,
        );
        events.push(estimate);
        undo.push(removeEntryEvent(estimate.payload.id));
    }

    if (line.weight) {
        const weighIn: AddWeightlogEvent = {
            id: crypto.randomUUID(), type: 'WEIGHTLOG_ADDED', timestamp: Date.now(),
            payload: { id: crypto.randomUUID(), weight: line.weight.kg, height: line.weight.heightCm, date: line.date, notes: '' },
        };
        events.push(weighIn);
        undo.push({ id: crypto.randomUUID(), type: 'WEIGHTLOG_REMOVED', timestamp: Date.now(), payload: { id: weighIn.payload.id } } satisfies RemoveWeightlogEvent);
    }
    // Foods typed together share a minute, so the order they were typed in is told by when they were made, which
    // records keep to the second. The last one is made now: a time ahead would sort before an edit that follows.
    const first = Date.now() - (events.length - 1) * 1000;
    return { events: events.map((event, index) => ({ ...event, timestamp: first + index * 1000 })), undo: shellCanUndo ? null : undo };
}

function savedMessage(line: LineSave): string {
    const energy = line.foods.reduce((sum, { draft }) => sum + draft.calories, 0);
    const parts: string[] = [];
    if (line.foods.length > 0) parts.push(`Added ${line.foods.length === 1 ? line.foods[0].draft.name : `${line.foods.length} foods`} · ${formatNumber(energy)} kcal`);
    if (line.rough !== null) parts.push(`About ${formatNumber(line.rough)} kcal in all`);
    if (line.weight) parts.push(`Weighed ${formatFixed(line.weight.kg, 1)} kg`);
    return parts.join(' · ');
}

/** Saves a line. The shell names an addition and offers Undo; a change to a rough day brings its own. */
export async function saveLine(line: LineSave, day: DayState, slots: readonly MealSlotView[], submissionId?: string): Promise<void> {
    const { events, undo } = lineEvents(line, day, slots);
    if (events.length === 0) return;
    const keys = [...(line.weight ? ['app:weight-logs' as const] : []), ...(line.foods.some(({ imported }) => imported) ? ['app:foods' as const] : []), 'app:calories' as const];
    await executeLocalCommand(events, submissionId ? { submissionId } : undefined);
    // Saved is saved: the line is free again while the log reads the change.
    void refreshPageData(...keys);
    if (!undo) return;
    notify.success(savedMessage(line), {
        label: 'Undo',
        run: async () => {
            try {
                await executeLocalCommand(undo);
                await refreshPageData(...keys);
            } catch {
                notify.error('Could not undo');
            }
        },
    });
}
