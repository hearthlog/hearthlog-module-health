/** What the weight chart says about food: the stretches it was logged in, and what the weight did over each. */

import { daysBetween } from './format.js';

export interface WeightAt {
    date: string;
    weight: number;
}

export interface FoodStretch {
    from: string;
    to: string;
    /** Days with food logged. */
    days: number;
    /** What the weight did from its first day to its last; null when it was not weighed around them. */
    change: number | null;
    /** False for the time between two logged stretches. */
    logged: boolean;
}

/** More days than this without food end a stretch, and as many without a weigh-in make the line a guess. */
const PAUSE_DAYS = 10;
export const GUESS_DAYS = 20;
/** Fewer days than this are strays in the time between. */
const FEWEST_DAYS = 3;

/** The weight a day started from: the last weigh-in by then, or one soon after. */
function weightOn(date: string, points: readonly WeightAt[]): number | null {
    const before = points.findLast((point) => point.date <= date);
    if (before) return before.weight;
    const after = points.find((point) => point.date > date);
    return after && daysBetween(date, after.date) <= PAUSE_DAYS ? after.weight : null;
}

/** Stretches of logged food with the times between them, oldest first. Both lists come oldest first. */
export function foodStretches(days: readonly string[], points: readonly WeightAt[]): FoodStretch[] {
    const groups: string[][] = [];
    for (const day of days) {
        const group = groups.at(-1);
        if (group && daysBetween(group[group.length - 1], day) <= PAUSE_DAYS) group.push(day);
        else groups.push([day]);
    }
    const stretch = (from: string, to: string, count: number, logged: boolean): FoodStretch => {
        const [start, end] = [weightOn(from, points), weightOn(to, points)];
        return { from, to, days: count, change: start !== null && end !== null ? end - start : null, logged };
    };
    const found: FoodStretch[] = [];
    let strays = 0;
    for (const group of groups) {
        if (group.length < FEWEST_DAYS) {
            strays += group.length;
            continue;
        }
        const previous = found.at(-1);
        if (previous) found.push(stretch(previous.to, group[0], strays, false));
        found.push(stretch(group[0], group[group.length - 1], group.length, true));
        strays = 0;
    }
    return found;
}
