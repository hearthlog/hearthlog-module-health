/** Health's read repositories, added to `queryDatabase` by the composer. */

import type { ReadModelSession } from '@hearthlog/sdk/data';
import { createActivityRepository } from './activities.js';
import { createCalorieRepository } from './calories.js';
import { createHealthDayRepository } from './health-day.js';
import { createLogRepository } from './log.js';
import { createWeightLogRepository } from './weight-logs.js';

export function createRepositories(session: ReadModelSession) {
    return {
        activities: createActivityRepository(session),
        calories: createCalorieRepository(session),
        healthDay: createHealthDayRepository(session),
        healthLog: createLogRepository(session),
        weightLogs: createWeightLogRepository(session),
    };
}
