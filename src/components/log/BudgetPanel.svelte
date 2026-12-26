<script lang="ts">
    import { untrack } from "svelte";
    import type { NutritionGoal } from "@hearthlog/sdk/data";
    import { contextualHref, notify } from "@hearthlog/sdk/runtime";
    import { CommandOnly } from "@hearthlog/sdk/ui";
    import { formatFixed, formatNumber } from "@hearthlog/sdk/format";
    import IconMinus from "~icons/mdi/minus";
    import IconPlus from "~icons/mdi/plus";
    import { shiftLocalDate } from "../../calories/logic.js";
    import type { LogDay } from "../../data/log.js";
    import { DAILY_LIFE, lowBudgetFloor, type DayBudget, type PaceId } from "../../health/budget.js";
    import { comingDate } from "../../health/format.js";
    import { goalInput, goalReady, paceOf, paceOptions, saveGoal } from "../../health/goal-plan.js";

    /**
     * What is behind "left today": the sum, the nutrients, and the goal that sets
     * the budget. The goal is a weight and a pace; the rest is worked out from
     * the latest weigh-in. A change starts tomorrow, so today keeps its budget.
     */
    let { today, budget = null, day = null, goal, nextGoal, weight, steps, onSaved }: {
        today: string;
        /** Left out where only the goal is wanted. */
        budget?: DayBudget | null;
        day?: LogDay | null;
        goal: NutritionGoal | null;
        nextGoal: NutritionGoal | null;
        weight: { trendKg: number; heightCm: number | null } | null;
        /** The log has steps, which are added to the budget. */
        steps: boolean;
        onSaved?: () => void;
    } = $props();

    // The panel is made when it opens and starts from the goal that applies from tomorrow.
    const stored = untrack(() => nextGoal ?? goal);
    const start = untrack(() => goalInput(stored, weight?.trendKg ?? null, weight?.heightCm ?? null));
    const startPace = paceOf(stored);
    let input = $state({ ...start });
    let pace = $state<PaceId>(startPace);
    let saving = $state(false);
    let measures = $state(!goalReady(start));

    const from = $derived(goal ? shiftLocalDate(today, 1) : today);
    const options = $derived(paceOptions(input, from));
    const chosen = $derived(options.find((option) => option.id === pace) ?? options[1]);
    const direction = $derived(input.weightKg && input.goalKg ? Math.sign(input.goalKg - input.weightKg) : 0);
    const changed = $derived(pace !== startPace || (Object.keys(start) as (keyof typeof start)[]).some((key) => input[key] !== start[key]));
    const storedBudget = $derived(Number(stored?.calories_target ?? 0));
    /** The same goal takes less as the weight comes down; worth saying once it adds up. */
    const drifted = $derived(!changed && chosen.budget !== null && storedBudget > 0 && Math.abs(chosen.budget - storedBudget) >= 50);
    const shown = $derived(changed || !storedBudget ? chosen.budget : storedBudget);
    const upcoming = $derived(!!nextGoal && !!goal && nextGoal.id !== goal.id);
    const macros = $derived([
        { name: "Protein", eaten: day?.proteinG ?? 0, target: Number(goal?.protein_target_g ?? 0) },
        { name: "Carbs", eaten: day?.carbsG ?? 0, target: Number(goal?.carbs_target_g ?? 0) },
        { name: "Fat", eaten: day?.fatG ?? 0, target: Number(goal?.fat_target_g ?? 0) },
    ]);
    const life = $derived(DAILY_LIFE.find((option) => option.level === input.level)?.label.toLowerCase() ?? "");

    function nudge(step: number): void {
        input.goalKg = Math.max(30, Math.min(300, Number(((input.goalKg ?? input.weightKg ?? 70) + step).toFixed(1))));
    }

    async function save(): Promise<void> {
        if (saving || chosen.budget === null) return;
        saving = true;
        try {
            await saveGoal($state.snapshot(input), chosen, from);
            notify.success(`${formatNumber(chosen.budget)} kcal a day from ${from === today ? "today" : "tomorrow"}`);
            onSaved?.();
        } catch (error) {
            console.error("Failed to save goal:", error);
            notify.error("The goal could not be saved. Your choices are still here.");
        } finally {
            saving = false;
        }
    }
</script>

<div class="panel">
    {#if goal && budget}
        <p class="sum">
            <span>Budget {formatNumber(budget.goal)}{#if budget.steps > 0} + {formatNumber(budget.steps)} steps{/if} − eaten {formatNumber(budget.eaten)}</span>
            <span><b>{formatNumber(Math.abs(budget.left))}</b> kcal {budget.left < 0 ? "over" : "left"}</span>
        </p>
        <div class="macros">
            {#each macros as macro (macro.name)}
                {#if macro.target > 0}
                    <div class="mac"><span>{macro.name}</span><span class="mb"><i style:width="{Math.min(100, (macro.eaten / macro.target) * 100)}%"></i></span><span><b>{formatNumber(Math.round(macro.eaten))}</b> / {formatNumber(macro.target)} g</span></div>
                {/if}
            {/each}
            {#if day && day.energyOnly > 0}<p class="small">Nutrients leave out {day.energyOnly === 1 ? "one entry" : `${day.energyOnly} entries`} logged as energy only.</p>{/if}
        </div>
        <div class="rule"></div>
    {:else if !goal}
        <p class="intro">Choose a goal weight and a pace, and the log shows what is left each day.</p>
    {/if}

    <CommandOnly>
        <div class="goal">
            <span class="lab">Goal weight</span>
            <div class="step">
                <button type="button" aria-label="Half a kilogram less" onclick={() => nudge(-0.5)}><IconMinus class="h-[18px] w-[18px]" /></button>
                <b>{input.goalKg ? `${formatFixed(input.goalKg, 1)} kg` : "–"}</b>
                <button type="button" aria-label="Half a kilogram more" onclick={() => nudge(0.5)}><IconPlus class="h-[18px] w-[18px]" /></button>
            </div>
        </div>
        {#if direction !== 0}
            <div class="seg" role="radiogroup" aria-label="Pace">
                {#each options as option (option.id)}
                    <button type="button" role="radio" aria-checked={pace === option.id} class:on={pace === option.id} onclick={() => (pace = option.id)}>{option.label}<small>{formatFixed(option.kgPerWeek, 2)} kg/wk</small></button>
                {/each}
            </div>
        {/if}
        {#if shown}
            <p class="sum plan">
                <b>{formatNumber(shown)} kcal a day</b>
                <span>{direction === 0 ? "keeps your weight" : chosen.date ? `until about ${comingDate(chosen.date, today)}` : ""}</span>
            </p>
        {/if}
        {#if upcoming && !changed}<p class="small">From tomorrow. Today keeps {formatNumber(Number(goal?.calories_target))}.</p>{/if}
        {#if drifted}<p class="small">Your weight has moved since. The same pace now takes {formatNumber(chosen.budget ?? 0)} kcal.</p>{/if}
        {#if shown && shown < lowBudgetFloor(input.sex)}<p class="small warn">This is under {formatNumber(lowBudgetFloor(input.sex))} kcal. A gentler pace is easier to keep and leaves room for enough protein.</p>{/if}

        {#if measures}
            <div class="fields">
                <label>Weight<span><input class="stor-field-control" type="number" inputmode="decimal" step="0.1" min="30" max="300" bind:value={input.weightKg} />kg</span></label>
                <label>Height<span><input class="stor-field-control" type="number" inputmode="numeric" min="100" max="250" bind:value={input.heightCm} />cm</span></label>
                <label>Age<span><input class="stor-field-control" type="number" inputmode="numeric" min="18" max="120" bind:value={input.ageYears} />years</span></label>
                <label>Sex<select class="stor-field-control" bind:value={input.sex}><option value="female">Female</option><option value="male">Male</option></select></label>
                <label class="full">Daily life{steps ? ", before steps" : ""}<select class="stor-field-control" bind:value={input.level}>{#each DAILY_LIFE as option (option.level)}<option value={option.level}>{option.label} · {option.detail.toLowerCase()}</option>{/each}</select></label>
            </div>
        {:else if input.heightCm && input.ageYears}
            <p class="small">Worked out for {input.heightCm} cm, {input.ageYears} years, {life}. <button type="button" class="link" onclick={() => (measures = true)}>Change</button></p>
        {/if}

        {#if changed || drifted || !goal}
            <button type="button" class="cta" disabled={saving || chosen.budget === null} onclick={() => void save()}>{chosen.budget === null ? "Fill in the numbers above" : from === today ? "Start today" : "Use from tomorrow"}</button>
        {/if}
    </CommandOnly>
    {#if steps}<p class="small">Steps are added on top. <a class="link" href={contextualHref("/activities")}>See activity</a></p>{/if}
</div>

<style>
    .panel { font-size: 13.5px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    .sum { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; color: var(--stor-muted-text); }
    .sum b { font-size: 15px; font-weight: 650; color: var(--stor-ink); }
    .sum span:last-child { text-align: right; }
    .plan { margin-top: 14px; }
    .macros { margin-top: 10px; }
    .mac { display: grid; height: 28px; grid-template-columns: 62px minmax(0, 1fr) 96px; align-items: center; gap: 12px; }
    .mac span:last-child { text-align: right; white-space: nowrap; color: var(--stor-muted-text); }
    .mac b { font-weight: 600; color: var(--stor-ink); }
    .mb { position: relative; height: 6px; overflow: hidden; border-radius: 3px; background: var(--stor-surface-well); }
    .mb i { position: absolute; inset: 0 auto 0 0; border-radius: 3px; background: color-mix(in srgb, var(--stor-ink) 46%, var(--stor-surface)); }
    .rule { height: 1px; margin: 14px 0; background: var(--stor-hairline); }
    .intro { margin-bottom: 14px; line-height: 1.45; color: var(--stor-muted-text); }
    .goal { display: flex; align-items: center; justify-content: space-between; }
    .lab { font-size: 13px; font-weight: 600; }
    .step { display: flex; align-items: center; gap: 4px; }
    .step button { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 10px; background: var(--stor-surface-muted); color: var(--stor-muted-text); }
    .step button:hover { background: var(--stor-surface-hover); color: var(--stor-ink); }
    .step b { min-width: 82px; font-size: 17px; font-weight: 650; text-align: center; }
    .seg { display: flex; gap: 2px; margin-top: 10px; padding: 3px; border-radius: 12px; background: var(--stor-surface-well); }
    .seg button { display: flex; min-height: 46px; flex: 1; flex-direction: column; align-items: center; justify-content: center; padding: 4px 8px; border-radius: 9px; font-size: 13px; font-weight: 600; line-height: 1.3; color: var(--stor-muted-text); }
    .seg small { font-size: 12px; font-weight: 450; }
    .seg .on { background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); color: var(--stor-ink); }
    .small { margin-top: 12px; font-size: 13px; line-height: 1.45; color: var(--stor-muted-text); }
    .macros .small { margin-top: 6px; font-size: 12.5px; }
    .warn { color: var(--stor-warning); }
    .link { font-weight: 600; color: var(--stor-accent-text); }
    .link:hover { text-decoration: underline; text-underline-offset: 3px; }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
    .fields label { display: flex; min-width: 0; flex-direction: column; gap: 4px; font-size: 12px; color: var(--stor-muted-text); }
    .fields span { display: flex; align-items: center; gap: 8px; }
    .fields :is(input, select) { width: 100%; min-width: 0; height: 38px; padding: 0 10px; font-size: 14px; color: var(--stor-ink); }
    .full { grid-column: 1 / -1; }
    .cta { width: 100%; height: 40px; margin-top: 14px; border-radius: 10px; background: var(--stor-action); font-size: 14px; font-weight: 600; color: var(--stor-action-text, #fff); }
    .cta:hover { background: var(--stor-action-hover); }
    .cta:disabled { opacity: .5; }
    :is(.step button, .seg button, .link, .cta):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }
    @media (pointer: coarse) { .step button { width: 44px; height: 44px; } .fields :is(input, select) { height: 44px; font-size: 16px; } .cta { height: 46px; } }
</style>
