<script lang="ts">
    import { MediaQuery } from "svelte/reactivity";
    import { Popover } from "bits-ui";
    import { executeLocalCommand } from "@hearthlog/sdk/data";
    import type { AddWeightlogEvent, AppEvent, RemoveWeightlogEvent, UpdateWeightlogEvent } from "@hearthlog/sdk/data";
    import { appClock, keepPageData, notify, providePageResource, refreshPageData, tenant } from "@hearthlog/sdk/runtime";
    import { Button, CommandDrawer, DataPlaceholder, MobilePageAction, PageDataStatus, PageHeader, PhoneGlance } from "@hearthlog/sdk/ui";
    import { formatFixed } from "@hearthlog/sdk/format";
    import IconChevronDown from "~icons/mdi/chevron-down";
    import IconPlus from "~icons/mdi/plus";
    import WeighIn from "../components/body/WeighIn.svelte";
    import BudgetPanel from "../components/log/BudgetPanel.svelte";
    import WeighInRows from "../components/weight/WeighInRows.svelte";
    import WeightChart from "../components/weight/WeightChart.svelte";
    import { shiftLocalDate, toLocalDateString } from "../calories/logic.js";
    import type { WeighInStep } from "../data/log.js";
    import { comingDate, daysBetween, dayWord, shortDate } from "../health/format.js";
    import { goalInput, paceOf, paceOptions } from "../health/goal-plan.js";
    import { foodStretches } from "../health/weight-chart.js";
    import type { WeightPageData } from "./weight.js";

    /** Weight: where it stands, how it got there beside the food that was logged, and every weigh-in. */
    let { data: routeData } = $props();
    const resource = $derived(routeData.pageResource);
    const kept = keepPageData<WeightPageData>(() => resource);
    providePageResource(() => kept.display);
    const data = $derived(kept.data);

    const phone = new MediaQuery("max-width: 767px");
    const today = $derived(kept.loading ? toLocalDateString(appClock.now()) : data.today);
    const steps = $derived(data.weighIns);
    const latest = $derived(steps.length > 0 ? steps[0] : null);
    const previous = $derived(steps.find((step) => latest !== null && step.date < latest.date) ?? null);
    const bmi = $derived(latest?.heightCm ? latest.weight / (latest.heightCm / 100) ** 2 : null);
    const healthy = $derived(latest?.heightCm ? { low: 18.5 * (latest.heightCm / 100) ** 2, high: 24.9 * (latest.heightCm / 100) ** 2 } : null);

    // ------------------------------------------------------------------ the goal, and when the chosen pace gets there

    const goal = $derived(data.nextGoal ?? data.goal);
    const goalKg = $derived(Number(goal?.calculation_target_weight_kg) || null);
    const pace = $derived.by(() => {
        if (!goalKg || !latest) return null;
        const options = paceOptions(goalInput(goal, data.trendKg, latest.heightCm), shiftLocalDate(today, 1));
        return options.find((option) => option.id === paceOf(goal)) ?? null;
    });
    const toGo = $derived(goalKg && latest ? latest.weight - goalKg : null);
    const arrival = $derived(pace?.date && toGo !== null && Math.abs(toGo) >= 0.1 ? pace.date : null);

    // ------------------------------------------------------------------ the range

    const RANGES = [{ id: "half", label: "6 months", days: 182 }, { id: "year", label: "Year", days: 365 }, { id: "all", label: "All", days: Infinity }] as const;
    let chosen = $state<(typeof RANGES)[number]["id"]>("half");
    const first = $derived(steps.at(-1)?.date ?? today);
    const oldestFirst = $derived(steps.toReversed().map(({ date, weight }) => ({ date, weight })));
    const from = $derived.by(() => {
        const days = RANGES.find((range) => range.id === chosen)?.days ?? 182;
        const furthest = days === Infinity ? first : shiftLocalDate(today, -days);
        // Starts at the first thing to show, not at an empty month; nothing weighed lately still shows the last of it.
        const found = [oldestFirst.find((point) => point.date >= furthest)?.date, data.foodDays.find((day) => day >= furthest)].filter((day) => day !== undefined).sort()[0];
        const start = found ?? latest?.date ?? today;
        return shiftLocalDate(latest && latest.date < start ? latest.date : start, -Math.max(3, Math.round(daysBetween(start, today) * 0.03)));
    });
    /** The axis runs on to the goal, but never so far that the past is squeezed. */
    const to = $derived.by(() => {
        const past = daysBetween(from, today);
        const furthest = shiftLocalDate(today, Math.max(40, Math.round(past * 0.6)));
        const end = arrival ? shiftLocalDate(arrival, Math.max(3, Math.round(past * 0.08))) : shiftLocalDate(today, Math.max(2, Math.round(past * 0.12)));
        return end < furthest ? end : furthest;
    });
    const points = $derived(oldestFirst.filter((point) => point.date >= from));
    const stretches = $derived(foodStretches(data.foodDays, oldestFirst));

    // ------------------------------------------------------------------ weighing in, changing and removing

    let weighing = $state(false);
    let panelOpen = $state(false);

    async function save(event: AppEvent, back: AppEvent, message: string): Promise<void> {
        try {
            await executeLocalCommand(event);
            await refreshPageData("app:weight-logs");
        } catch (error) {
            console.error("Failed to change a weigh-in:", error);
            notify.error("The weigh-in could not be changed. Try again.");
            return;
        }
        notify.success(message, {
            label: "Undo",
            run: async () => {
                try {
                    await executeLocalCommand({ ...back, id: crypto.randomUUID(), timestamp: Date.now() } as AppEvent);
                    await refreshPageData("app:weight-logs");
                } catch {
                    notify.error("Could not undo");
                }
            },
        });
    }
    const stamp = () => ({ id: crypto.randomUUID(), timestamp: Date.now() });
    const update = (id: string, weight: number): UpdateWeightlogEvent => ({ ...stamp(), type: "WEIGHTLOG_UPDATED", payload: { id, weight } });
    const change = (step: WeighInStep, weight: number) => save(update(step.id, weight), update(step.id, step.weight), `${formatFixed(weight, 1)} kg on ${shortDate(step.date, today)}`);
    function remove(step: WeighInStep): Promise<void> {
        const gone: RemoveWeightlogEvent = { ...stamp(), type: "WEIGHTLOG_REMOVED", payload: { id: step.id } };
        const back: AddWeightlogEvent = { ...stamp(), type: "WEIGHTLOG_ADDED", payload: { id: crypto.randomUUID(), weight: step.weight, height: step.heightCm ?? 0, date: step.date, notes: "" } };
        return save(gone, back, `Removed ${formatFixed(step.weight, 1)} kg from ${shortDate(step.date, today)}`);
    }

    function keydown(event: KeyboardEvent): void {
        const target = event.target as HTMLElement | null;
        if (weighing || event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== "w") return;
        if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
        event.preventDefault();
        weighing = true;
    }
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>Weight | {tenant.title}</title></svelte:head>

<PageDataStatus {resource} />

{#snippet panel()}
    <BudgetPanel {today} goal={data.goal} nextGoal={data.nextGoal} weight={latest ? { trendKg: data.trendKg ?? latest.weight, heightCm: latest.heightCm } : null} steps={data.sources.activity} onSaved={() => (panelOpen = false)} />
{/snippet}

{#snippet ranges()}
    <div class="seg" role="radiogroup" aria-label="Range">
        {#each RANGES as range (range.id)}
            <button type="button" role="radio" aria-checked={chosen === range.id} class:on={chosen === range.id} onclick={() => (chosen = range.id)}>{range.label}</button>
        {/each}
    </div>
{/snippet}

<div class="stor-refined health-page">
    <PageHeader title="Weight" class="max-md:sr-only">
        {#if !phone.current && !kept.loading}
            {#if data.sources.meals}
                <Popover.Root bind:open={panelOpen}>
                    <Popover.Trigger class="health-figure" data-testid="health-goal">
                        {#if goalKg}Goal <b>{formatFixed(goalKg, 1)} kg</b>{#if arrival}{comingDate(arrival, today)}{/if}{:else}Set a goal{/if}<IconChevronDown class="h-[18px] w-[18px]" />
                    </Popover.Trigger>
                    <Popover.Portal>
                        <Popover.Content side="bottom" align="end" sideOffset={6} collisionPadding={12} class="health-figure-panel" aria-label="Goal and pace">{@render panel()}</Popover.Content>
                    </Popover.Portal>
                </Popover.Root>
            {/if}
            <Button shortcut="W" onclick={() => (weighing = true)}><IconPlus class="h-5 w-5" />Weigh in</Button>
        {/if}
    </PageHeader>

    <section class="health-sheet" aria-label="Weight">
        {#if kept.loading}
            <div class="pad"><DataPlaceholder rows={10} label="Loading weight" /></div>
        {:else if !latest}
            <p class="health-empty">Nothing weighed yet. The first weigh-in starts the line{data.sources.meals ? ", and the food you log is shaded behind it" : ""}.</p>
        {:else}
            <div class="strip">
                <p class="lead"><b>{formatFixed(latest.weight, 1)} kg</b> {latest.date === today ? "today" : `on ${shortDate(latest.date, today)}`}</p>
                {#if previous}<p class="wide"><b>{formatFixed(latest.weight - previous.weight, 1, { signed: true })}</b> since {dayWord(previous.date, today)}</p>{/if}
                {#if toGo !== null}<p>{#if Math.abs(toGo) < 0.1}at your goal{:else}<b>{formatFixed(Math.abs(toGo), 1)} kg</b> to go{#if phone.current && arrival}, around {comingDate(arrival, today)}{/if}{/if}</p>{/if}
                {#if bmi !== null && healthy}<p class="wide">BMI <b>{formatFixed(bmi, 1)}</b>, healthy {bmi < 18.5 ? `from ${formatFixed(healthy.low, 1)}` : `up to ${formatFixed(healthy.high, 1)}`} kg</p>{/if}
                {#if !phone.current}{@render ranges()}{/if}
            </div>
            <div class="scroll">
                <WeightChart
                    {points}
                    {stretches}
                    days={data.foodDays}
                    {from}
                    {to}
                    {today}
                    goal={goalKg}
                    {arrival}
                    pace={pace ? `at ${formatFixed(pace.kgPerWeek, 2).replace(/0$/, "")} kg a week` : ""}
                    label="Weight from {formatFixed(points[0]?.weight ?? latest.weight, 1)} kg on {shortDate(points[0]?.date ?? latest.date, today)} to {formatFixed(latest.weight, 1)} kg on {shortDate(latest.date, today)}{goalKg ? `, with the goal of ${formatFixed(goalKg, 1)} kg${arrival ? ` around ${comingDate(arrival, today)}` : ''}` : ''}. Stretches with food logged are shaded."
                />
                {#if phone.current}{@render ranges()}{/if}
                <WeighInRows {steps} {today} food={data.sources.meals} onChange={(step, weight) => void change(step, weight)} onRemove={(step) => void remove(step)} />
            </div>
        {/if}
    </section>
</div>

{#if phone.current && !kept.loading && data.sources.meals}
    <PhoneGlance label="Goal" value={goalKg ? formatFixed(goalKg, 1) : "Set"} unit={goalKg ? "kg" : ""} title="Goal and pace">{@render panel()}</PhoneGlance>
{/if}

<CommandDrawer show={weighing} title="Weigh in" onClose={() => (weighing = false)}>
    {#if weighing}<WeighIn date={today} onSaved={() => (weighing = false)} />{/if}
</CommandDrawer>

{#if phone.current}
<MobilePageAction hideWhenModalOpen isModalOpen={weighing}>
    <button type="button" class="health-action" onclick={() => (weighing = true)}><IconPlus class="h-5 w-5" />Weigh in{#if latest}<span>last {formatFixed(latest.weight, 1)}</span>{/if}</button>
</MobilePageAction>
{/if}

<style>
    .pad { padding: 16px; }
    .strip { display: flex; min-height: 60px; flex: none; flex-wrap: wrap; align-items: center; gap: 4px 22px; padding: 10px 12px 6px 20px; font-size: 14px; color: var(--stor-muted-text); font-variant-numeric: tabular-nums; }
    .strip b { font-weight: 650; color: var(--stor-ink); }
    .lead b { font-size: 15px; }
    .seg { display: flex; gap: 2px; margin-left: auto; padding: 3px; border-radius: 11px; background: var(--stor-surface-well); }
    .seg button { min-width: 86px; height: 30px; padding: 0 12px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--stor-muted-text); }
    .seg button:hover { color: var(--stor-ink); }
    .seg .on { background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); color: var(--stor-ink); }
    .seg button:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 1px; }
    .scroll { padding: 0 8px 16px; }
    @media (min-width: 1024px) { .scroll { min-height: 0; flex: 1; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--stor-border-strong) transparent; } }
    @media (max-width: 767px) {
        .strip { min-height: 48px; gap: 2px 12px; padding: 10px 14px 0; font-size: 13.5px; }
        .strip .wide { display: none; }
        .lead b { font-family: var(--stor-font-serif); font-size: 21px; font-weight: 500; }
        .strip p + p b { font-weight: inherit; color: inherit; }
        .seg { margin: 4px 6px 10px; }
        .seg button { min-width: 0; height: 40px; flex: 1; }
        .scroll { padding: 0 6px 96px; }
    }
</style>
