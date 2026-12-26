import { expect, it, vi } from 'vitest';
import { foodStretches } from './weight-chart.js';

vi.mock('@hearthlog/sdk/runtime', () => ({}));

const points = [['2026-08-31', 84.4], ['2026-10-20', 81.8], ['2026-12-14', 83.1], ['2026-12-21', 82.9], ['2026-12-26', 82.1]].map(([date, weight]) => ({ date: String(date), weight: Number(weight) }));

it('joins days with food into stretches and says what the weight did over each', () => {
    const days = ['2026-09-02', '2026-09-10', '2026-09-20', '2026-10-20', '2026-11-22', '2026-12-21', '2026-12-22', '2026-12-26'];
    expect(foodStretches(days, points).map(({ from, to, days: count, change, logged }) => [from, to, count, change === null ? null : Number(change.toFixed(1)), logged])).toEqual([
        ['2026-09-02', '2026-09-20', 3, 0, true],
        ['2026-09-20', '2026-12-21', 2, -1.5, false],
        ['2026-12-21', '2026-12-26', 3, -0.8, true],
    ]);
});

it('leaves out the change where nobody stood on the scale', () => {
    expect(foodStretches(['2026-01-01', '2026-01-02', '2026-01-03'], points)[0].change).toBeNull();
    expect(foodStretches([], points)).toEqual([]);
});
