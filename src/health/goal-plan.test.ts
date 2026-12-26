import { describe, expect, it, vi } from 'vitest';
import type { NutritionGoal } from '@hearthlog/sdk/data';
import { goalInput, goalReady, paceOf, paceOptions, type GoalInput } from './goal-plan.js';

vi.mock('@hearthlog/sdk/runtime', () => ({ refreshPageData: async () => {} }));

const input: GoalInput = { weightKg: 82, heightCm: 182, ageYears: 38, sex: 'male', level: 'inactive', goalKg: 78 };

describe('paceOptions', () => {
    it('gives a faster pace a smaller budget and an earlier day', () => {
        const [gentle, steady, faster] = paceOptions(input, '2026-12-27');
        expect(gentle.budget!).toBeGreaterThan(steady.budget!);
        expect(steady.budget!).toBeGreaterThan(faster.budget!);
        // 4 kg at half a kilogram a week.
        expect(steady.date).toBe('2027-02-21');
        expect(faster.date! < steady.date!).toBe(true);
    });

    it('has no budget until every measurement is there', () => {
        expect(goalReady({ ...input, ageYears: null })).toBe(false);
        expect(paceOptions({ ...input, ageYears: null }, '2026-12-27').every((option) => option.budget === null)).toBe(true);
    });

    it('keeps the weight when that is the goal', () => {
        const budgets = paceOptions({ ...input, goalKg: 82 }, '2026-12-27').map((option) => option.budget);
        expect(new Set(budgets).size).toBe(1);
    });
});

it('reads the pace back from a stored goal', () => {
    const goal = (to: string) => ({ calculation_current_weight_kg: 82, calculation_target_weight_kg: 78, effective_from: '2026-12-27', calculation_target_date: to }) as NutritionGoal;
    expect(paceOf(goal('2027-02-21'))).toBe('steady');
    expect(paceOf(goal('2027-04-18'))).toBe('gentle');
    expect(paceOf(null)).toBe('steady');
});

it('starts from the latest weight, five kilograms lower without a goal', () => {
    expect(goalInput(null, 82.14, 182)).toMatchObject({ weightKg: 82.1, heightCm: 182, goalKg: 77, sex: 'male', level: 'inactive' });
});
