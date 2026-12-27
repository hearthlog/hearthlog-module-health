import type { ModuleLoadEvent } from '@hearthlog/sdk/runtime';
import { appClock, deferPage, tenant } from '@hearthlog/sdk/runtime';
import { queryDatabase } from '@hearthlog/sdk/data';
import { shiftLocalDate, toLocalDateString } from '../calories/logic.js';
import {
    ACTIVITY_BATCH_DAYS,
    loadActivityGlance,
    loadActivityRange,
    type ActivityPageData,
} from '../activities/page-data.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const load = (event: ModuleLoadEvent) => {
    event.depends('app:activities');
    if (tenant.features.has('bmi')) event.depends('app:weight-logs');
    const asked = event.url.searchParams.get('date') ?? '';
    const initial: ActivityPageData = {
        today: toLocalDateString(),
        range: null,
        first: null,
        glance: null,
        latestWeightLog: null,
    };
    return deferPage<ActivityPageData>(event, initial, async (): Promise<ActivityPageData> => {
        const now = await appClock.ready();
        const today = toLocalDateString(now);
        return queryDatabase(async (repositories) => {
            const { from, first } = await repositories.activities.getActivityStart(shiftLocalDate(today, 1), ACTIVITY_BATCH_DAYS);
            const starts = [from, `${today.slice(0, 7)}-01`, DATE.test(asked) && asked < today ? `${asked.slice(0, 7)}-01` : null];
            const start = starts.filter((day): day is string => day !== null).sort()[0];
            const [range, glance, latestWeightLog] = await Promise.all([
                loadActivityRange(repositories, start, today),
                loadActivityGlance(repositories, today),
                tenant.features.has('bmi') ? repositories.weightLogs.getLatestWeightLog(today) : null,
            ]);
            return {
                today,
                range,
                first,
                glance,
                latestWeightLog: latestWeightLog ? { weight: Number(latestWeightLog.weight) } : null,
            };
        });
    });
};
