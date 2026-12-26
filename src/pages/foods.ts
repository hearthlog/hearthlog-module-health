import type { ModuleLoadEvent } from "@hearthlog/sdk/runtime";
import { appClock, deferPage } from '@hearthlog/sdk/runtime';
import { queryDatabase, type FoodItem } from '@hearthlog/sdk/data';
import { toLocalDateString } from '../calories/logic.js';

export interface FoodsPageData {
    today: string;
    /** The whole library, for what a scan or the catalogue finds that is already in it. */
    foodItems: FoodItem[];
}

export const load = (event: ModuleLoadEvent) => {
    event.depends('app:foods', 'app:calories');
    return deferPage<FoodsPageData>(event, { today: toLocalDateString(), foodItems: [] }, async () => ({
        today: toLocalDateString(await appClock.ready()),
        foodItems: await queryDatabase(({ calories }) => calories.getFoodItems()),
    }));
};
