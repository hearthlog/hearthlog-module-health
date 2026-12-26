import type { ModuleLoadEvent } from "@hearthlog/sdk/runtime";
import { appClock, deferPage, tenant } from '@hearthlog/sdk/runtime';
import { queryDatabase, type NutritionGoal } from '@hearthlog/sdk/data';
import { shiftLocalDate, toLocalDateString } from '../calories/logic.js';
import type { WeighInStep } from '../data/log.js';
import type { HealthSources } from '../health/day.js';
import { healthSources } from '../health/week-data.js';

export interface WeightPageData {
    today: string;
    sources: HealthSources;
    /** Every weigh-in, newest first; the chart and the list below it read the same ones. */
    weighIns: WeighInStep[];
    /** The days food was logged on, oldest first. */
    foodDays: string[];
    /** The seven-day mean at the latest weigh-in. */
    trendKg: number | null;
    goal: NutritionGoal | null;
    /** The goal from tomorrow, which is another one after a change today. */
    nextGoal: NutritionGoal | null;
}

export const load = (event: ModuleLoadEvent) => {
    const sources = healthSources(tenant.features);
    event.depends('app:weight-logs');
    if (sources.meals) event.depends('app:calories');
    const initial: WeightPageData = { today: toLocalDateString(), sources, weighIns: [], foodDays: [], trendKg: null, goal: null, nextGoal: null };
    return deferPage<WeightPageData>(event, initial, async (): Promise<WeightPageData> => {
        const today = toLocalDateString(await appClock.ready());
        return queryDatabase(async ({ healthLog, calories, weightLogs }) => {
            const [weighIns, foodDays, goal, nextGoal] = await Promise.all([
                healthLog.getWeighInSteps(),
                sources.meals ? healthLog.getFoodDays(today) : [],
                sources.meals ? calories.getLatestNutritionGoal(today) : null,
                sources.meals ? calories.getLatestNutritionGoal(shiftLocalDate(today, 1)) : null,
            ]);
            const latest = weighIns[0]?.date;
            const trend = latest ? await weightLogs.getWeightTrend(shiftLocalDate(latest, -7), latest) : null;
            return { today, sources, weighIns, foodDays, trendKg: trend?.mean.at(-1)?.mean ?? null, goal, nextGoal };
        });
    });
};
