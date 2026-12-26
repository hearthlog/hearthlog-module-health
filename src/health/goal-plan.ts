/** A weight goal and a pace as a daily budget: the maths behind the Log's figure panel. */

import type { AddNutritionGoalEvent, NutritionGoal, UpdateNutritionGoalEvent } from '@hearthlog/sdk/data';
import { executeLocalCommand, queryDatabase } from '@hearthlog/sdk/data';
import { refreshPageData } from '@hearthlog/sdk/runtime';
import { calculateCalorieGoal, CALORIE_CALCULATION_METHOD, type CalorieActivityLevel, type CalorieCalculationSex } from '../calories/goal-calculator.js';
import { shiftLocalDate } from '../calories/logic.js';
import { arrivalDate, DAILY_LIFE, macroTargets, PACES, type PaceId } from './budget.js';

export interface GoalInput {
    weightKg: number | null;
    heightCm: number | null;
    ageYears: number | null;
    sex: CalorieCalculationSex;
    level: CalorieActivityLevel;
    goalKg: number | null;
}

export interface PaceOption {
    id: PaceId;
    label: string;
    kgPerWeek: number;
    /** The day the goal is reached; null when the pace leads nowhere. */
    date: string | null;
    budget: number | null;
}

/** The goal in force and the latest measurements as the panel's starting point. */
export function goalInput(goal: NutritionGoal | null, trendKg: number | null, heightCm: number | null): GoalInput {
    const weightKg = trendKg !== null ? Number(trendKg.toFixed(1)) : Number(goal?.calculation_current_weight_kg) || null;
    const level = DAILY_LIFE.find((option) => option.level === goal?.calculation_activity_level)?.level ?? 'inactive';
    return {
        weightKg,
        heightCm: heightCm ?? (Number(goal?.calculation_height_cm) || null),
        ageYears: Number(goal?.calculation_age_years) || null,
        sex: goal?.calculation_sex === 'female' ? 'female' : 'male',
        level,
        goalKg: Number(goal?.calculation_target_weight_kg) || (weightKg ? Math.round(weightKg - 5) : null),
    };
}

export function goalReady(input: GoalInput): input is GoalInput & { weightKg: number; heightCm: number; ageYears: number; goalKg: number } {
    const { weightKg, heightCm, ageYears, goalKg } = input;
    return Number(weightKg) > 0 && Number(heightCm) > 0 && Number(goalKg) > 0
        && ageYears !== null && Number.isInteger(ageYears) && ageYears >= 18 && ageYears <= 120;
}

const round10 = (value: number) => Math.round(value / 10) * 10;

/** Each pace with the budget it takes and the day it arrives. */
export function paceOptions(input: GoalInput, from: string): PaceOption[] {
    return PACES.map((pace) => {
        const nowhere = { ...pace, date: null, budget: null };
        if (!goalReady(input)) return nowhere;
        const { weightKg, heightCm, ageYears, goalKg, sex, level } = input;
        const shared = { effectiveFrom: from, currentWeightKg: weightKg, heightCm, ageYears, sex, activityLevel: level };
        const direction = Math.sign(goalKg - weightKg);
        try {
            if (direction === 0) {
                const keep = calculateCalorieGoal({ ...shared, targetDate: shiftLocalDate(from, 28), targetWeightKg: weightKg });
                return { ...pace, date: from, budget: round10(keep.currentMaintenanceCalories) };
            }
            const date = arrivalDate(from, weightKg, goalKg, direction * pace.kgPerWeek);
            if (!date) return nowhere;
            const reach = calculateCalorieGoal({ ...shared, targetDate: date, targetWeightKg: goalKg }).reachGoalCalories;
            return { ...pace, date, budget: reach !== null ? round10(reach) : null };
        } catch {
            return nowhere;
        }
    });
}

/** The pace a stored goal was made with, read back from its budget; steady when none fits. */
export function paceOf(goal: NutritionGoal | null): PaceId {
    const weight = Number(goal?.calculation_current_weight_kg) || 0;
    const target = Number(goal?.calculation_target_weight_kg) || 0;
    const from = String(goal?.effective_from ?? '').slice(0, 10);
    const to = String(goal?.calculation_target_date ?? '').slice(0, 10);
    const days = from && to ? (Date.parse(to) - Date.parse(from)) / 86_400_000 : 0;
    if (!weight || !target || !(days > 0)) return 'steady';
    const perWeek = (Math.abs(weight - target) / days) * 7;
    return PACES.reduce((best, pace) => (Math.abs(pace.kgPerWeek - perWeek) < Math.abs(best.kgPerWeek - perWeek) ? pace : best)).id;
}

/** Saves the goal from a day on, replacing one that starts that same day. */
export async function saveGoal(input: GoalInput, option: PaceOption, from: string): Promise<void> {
    if (!goalReady(input) || option.budget === null) return;
    const macros = macroTargets(option.budget, input.goalKg);
    const payload = {
        effectiveFrom: from,
        caloriesTarget: option.budget,
        proteinTargetG: macros.proteinG,
        carbsTargetG: macros.carbsG,
        fatTargetG: macros.fatG,
        calorieTargetSource: 'calculator',
        calculationMethod: CALORIE_CALCULATION_METHOD,
        calculationResult: 'reach_goal',
        calculatedCalories: option.budget,
        calculationCurrentWeightKg: input.weightKg,
        calculationTargetWeightKg: input.goalKg,
        calculationHeightCm: input.heightCm,
        calculationAgeYears: input.ageYears,
        calculationSex: input.sex,
        calculationActivityLevel: input.level,
        calculationTargetDate: option.date ?? '',
    };
    const same = await queryDatabase((repositories) => repositories.calories.getNutritionGoalForDate(from));
    const stamp = { id: crypto.randomUUID(), timestamp: Date.now() };
    await executeLocalCommand(same
        ? { ...stamp, type: 'NUTRITION_GOAL_UPDATED', payload: { id: same.id, ...payload } } satisfies UpdateNutritionGoalEvent
        : { ...stamp, type: 'NUTRITION_GOAL_ADDED', payload: { id: crypto.randomUUID(), ...payload } } satisfies AddNutritionGoalEvent);
    await refreshPageData('app:calories');
}
