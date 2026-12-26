import type { CalorieEntry } from '@hearthlog/sdk/data';

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealType = (typeof MEAL_TYPES)[number];

/** Row shape of a persisted meal slot; kept structural so logic stays DB-free. */
export interface StoredMealSlot {
    id: string;
    label: string;
    sort_order: number;
    archived: boolean;
}

/** A meal slot as the diary renders and edits it. */
export interface MealSlotView {
    id: string;
    label: string;
    sortOrder: number;
    archived: boolean;
    builtIn: boolean;
}

/**
 * The four canonical meals exist without persisted rows so an untouched diary
 * works exactly as before. Any customization materializes every one of them as
 * an entity first, which is what makes hiding a built-in meal possible.
 */
export const DEFAULT_MEAL_SLOTS: readonly MealSlotView[] = MEAL_TYPES.map(
    (id, index) => ({
        id,
        label: id.charAt(0).toUpperCase() + id.slice(1),
        sortOrder: index,
        archived: false,
        builtIn: true,
    }),
);

/**
 * Persisted slots replace the canonical defaults wholesale once any exist:
 * a missing built-in then means the user removed it, not that it is implicit.
 * Callers pass rows in SQL order (`sort_order`, `id`); this only maps them.
 */
export function effectiveMealSlots(stored: readonly StoredMealSlot[]): MealSlotView[] {
    if (stored.length === 0) return DEFAULT_MEAL_SLOTS.map((slot) => ({ ...slot }));
    return stored.map((slot): MealSlotView => ({
        id: slot.id,
        label: slot.label.trim() || slot.id,
        sortOrder: Number(slot.sort_order) || 0,
        archived: Boolean(slot.archived),
        builtIn: (MEAL_TYPES as readonly string[]).includes(slot.id),
    }));
}

function minutesIntoDay(value: string | Date): number {
    if (value instanceof Date) return value.getHours() * 60 + value.getMinutes();
    const match = value.match(/[T ](\d{2}):(\d{2})/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : 12 * 60;
}

/** The canonical meal a time of day usually belongs to. */
export function mealForTime(value: string | Date = new Date()): MealType {
    const minutes = minutesIntoDay(value);
    if (minutes < 4 * 60) return 'snack';
    if (minutes < 10 * 60 + 30) return 'breakfast';
    if (minutes < 15 * 60) return 'lunch';
    if (minutes < 21 * 60 + 30) return 'dinner';
    return 'snack';
}

/**
 * The slot a new entry should start in: the canonical meal for the time when
 * it exists, a renamed slot carrying that name, otherwise the first visible
 * slot so custom-only diaries still land somewhere sensible.
 */
export function resolveDefaultMeal(
    slots: readonly MealSlotView[],
    value: string | Date = new Date(),
): string {
    const active = slots.filter((slot) => !slot.archived);
    const preferred = mealForTime(value);
    if (active.some((slot) => slot.id === preferred)) return preferred;
    const renamed = active.find(
        (slot) => slot.label.trim().toLowerCase() === preferred,
    );
    if (renamed) return renamed.id;
    return active[0]?.id ?? preferred;
}

export interface NutritionTotals {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

export function toLocalDateString(date = new Date()): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function toLocalDateTimeString(date = new Date()): string {
    return `${toLocalDateString(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseSelectedDate(value: string | null | undefined, fallback = toLocalDateString()): string {
    const match = value?.match(DATE_PATTERN);
    if (!match) return fallback;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(year, month - 1, day, 12, 0, 0);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
        ? value!
        : fallback;
}

export function shiftLocalDate(value: string, days: number): string {
    const selected = parseSelectedDate(value);
    const [year, month, day] = selected.split('-').map(Number);
    const date = new Date(year, month - 1, day + days, 12, 0, 0);
    return toLocalDateString(date);
}

export function datePart(value: string): string {
    return value.trim().slice(0, 10);
}

export function normalizeLocalDateTime(value: unknown): string {
    if (!value) return '';
    const raw = String(value).trim();
    const local = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    if (local) return `${local[1]}T${local[2]}`;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? '' : toLocalDateTimeString(parsed);
}

export function totalEntries(entries: CalorieEntry[]): NutritionTotals {
    return entries.reduce(
        (total, entry) => ({
            calories: total.calories + Number(entry.calories || 0),
            proteinG: total.proteinG + Number(entry.protein_g || 0),
            carbsG: total.carbsG + Number(entry.carbs_g || 0),
            fatG: total.fatG + Number(entry.fat_g || 0),
        }),
        { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    );
}
