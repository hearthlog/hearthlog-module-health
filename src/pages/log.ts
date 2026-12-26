import type { ModuleLoadEvent } from "@hearthlog/sdk/runtime";
import { appClock, deferPage, tenant } from '@hearthlog/sdk/runtime';
import { queryDatabase, type NutritionGoal } from '@hearthlog/sdk/data';
import { shiftLocalDate, toLocalDateString, type StoredMealSlot } from '../calories/logic.js';
import type { LogEntry, UsualEntry } from '../data/log.js';
import type { HealthSources } from '../health/day.js';
import { loadLogRange, LOG_BATCH_DAYS } from '../health/log-data.js';
import type { LogRange } from '../health/log-rows.js';
import { healthSources } from '../health/week-data.js';

/** What to offer without typing: the foods usual at a time, and the last sitting like it. */
export interface UsualFoods {
    foods: UsualEntry[];
    like: LogEntry[];
}

export interface LogPageData {
    today: string;
    sources: HealthSources;
    mealSlots: StoredMealSlot[];
    /** The newest stretch of the log; older ones load as the list scrolls. */
    range: LogRange | null;
    /** The earliest day with anything on it. */
    first: string | null;
    goal: NutritionGoal | null;
    /** The goal from tomorrow, which is another one after a change today. */
    nextGoal: NutritionGoal | null;
    weight: { kg: number; date: string; heightCm: number | null; trendKg: number } | null;
    usual: UsualFoods;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const load = (event: ModuleLoadEvent) => {
    const sources = healthSources(tenant.features);
    event.depends('app:calories');
    if (sources.activity) event.depends('app:activities');
    if (sources.body) event.depends('app:weight-logs');
    const asked = event.url.searchParams.get('date') ?? '';
    const initial: LogPageData = {
        today: toLocalDateString(), sources, mealSlots: [], range: null, first: null,
        goal: null, nextGoal: null, weight: null, usual: { foods: [], like: [] },
    };
    return deferPage<LogPageData>(event, initial, async (): Promise<LogPageData> => {
        const now = await appClock.ready();
        const today = toLocalDateString(now);
        const minute = now.getHours() * 60 + now.getMinutes();
        return queryDatabase(async (repositories) => {
            const { healthLog, calories, weightLogs } = repositories;
            const { from, first } = await healthLog.getLogStart(shiftLocalDate(today, 1), LOG_BATCH_DAYS, sources.body);
            const starts = [from, `${today.slice(0, 7)}-01`, DATE.test(asked) && asked < today ? `${asked.slice(0, 7)}-01` : null];
            const start = starts.filter((day): day is string => day !== null).sort()[0];
            const [range, mealSlots, goal, nextGoal, foods, like, latest] = await Promise.all([
                loadLogRange(repositories, sources, start, today, today),
                calories.getMealSlots(),
                calories.getLatestNutritionGoal(today),
                calories.getLatestNutritionGoal(shiftLocalDate(today, 1)),
                healthLog.getUsualAt(today, minute),
                healthLog.getSittingLike(today, minute),
                sources.body ? weightLogs.getLatestWeightLog(today) : null,
            ]);
            const date = latest ? String(latest.date).slice(0, 10) : '';
            const trend = latest ? await weightLogs.getWeightTrend(shiftLocalDate(date, -7), date) : null;
            return {
                today, sources, mealSlots, range, first, goal, nextGoal,
                weight: latest ? {
                    kg: Number(latest.weight), date, heightCm: Number(latest.height) || null,
                    trendKg: trend?.mean.at(-1)?.mean ?? Number(latest.weight),
                } : null,
                usual: { foods, like },
            };
        });
    });
};
