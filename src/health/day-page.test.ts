import { expect, it, vi } from 'vitest';
import type { ReadRepositories } from '@hearthlog/sdk/data';
import { loadDayView, type DiaryMeal } from './day-page.js';

// The SDK barrel also imports Svelte components with virtual icons. Keep
// this loader test independent of the host's icon plugin.
vi.mock('@hearthlog/sdk/endless', () => ({
    weekStartOf: () => '2026-10-12',
    shiftDay: (_start: string, index: number) => `2026-10-${12 + index}`,
}));

it('publishes the diary before the week and preserves its entries in the final view', async () => {
    let diary: DiaryMeal[] | undefined;
    const calories = {
        getCalorieEntriesForDate: async () => [{ meal_type: 'breakfast', calories: 320 }],
        getLatestNutritionGoal: async () => null,
        getDailyBudgets: async () => {
            expect(diary?.some(meal => meal.calories === 320)).toBe(true);
            return [];
        },
        getLastMealLike: async () => null,
    };
    const view = await loadDayView({ calories } as unknown as ReadRepositories,
        { meals: true, activity: false, body: false }, [], '2026-10-12', meals => { diary = meals; });
    expect(view.meals).toBe(diary);
    expect(view.totals.calories).toBe(320);
});
