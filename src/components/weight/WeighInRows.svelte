<script lang="ts">
    import { DropdownMenu } from "bits-ui";
    import { tick } from "svelte";
    import { formatFixed } from "@hearthlog/sdk/format";
    import IconDots from "~icons/mdi/dots-horizontal";
    import type { WeighInStep } from "../../data/log.js";
    import { readAmount } from "../../health/entry-edit.js";
    import { daysBetween, shortDate, weekdayName } from "../../health/format.js";

    /** Every weigh-in, newest first, with how much of the time since the one before was logged. */
    let { steps, today, food, onChange, onRemove }: {
        steps: readonly WeighInStep[];
        today: string;
        food: boolean;
        onChange: (step: WeighInStep, weight: number) => void;
        onRemove: (step: WeighInStep) => void;
    } = $props();

    const PAGE = 40;
    let shown = $state(PAGE);
    let editing = $state("");
    let field = $state<HTMLInputElement>();

    async function edit(id: string): Promise<void> {
        editing = id;
        await tick();
        field?.focus();
        field?.select();
    }
    function commit(step: WeighInStep, text: string): void {
        if (editing !== step.id) return;
        editing = "";
        const weight = readAmount(text);
        if (weight !== null && weight >= 20 && weight <= 400 && weight !== step.weight) onChange(step, weight);
    }
    const bmi = (step: WeighInStep) => (step.heightCm ? formatFixed(step.weight / (step.heightCm / 100) ** 2, 1) : "–");
    const item = "flex min-h-9 cursor-default items-center rounded-lg px-3 text-sm text-[var(--stor-ink)] outline-none pointer-coarse:min-h-11 data-[highlighted]:bg-[var(--stor-surface-hover)]";
</script>

<table data-testid="weigh-in-table">
    <thead><tr>
        <th scope="col">Weighed</th><th scope="col" class="num">kg</th><th scope="col" class="num">Change</th>
        {#if food}<th scope="col" class="food">Food logged since the one before</th>{/if}
        <th scope="col" class="num bmi">BMI</th><th scope="col" class="act"><span class="sr-only">Actions</span></th>
    </tr></thead>
    <tbody>
        {#each steps.slice(0, shown) as step (step.id)}
            {@const date = shortDate(step.date, today)}
            <tr>
                <th scope="row">{date} <span>{weekdayName(step.date)}</span></th>
                <td class="num kg">
                    {#if editing === step.id}
                        <input bind:this={field} type="text" inputmode="decimal" value={formatFixed(step.weight, 1)} aria-label="Weight on {date} in kilograms"
                            onkeydown={(event) => { if (event.key === "Enter") commit(step, event.currentTarget.value); else if (event.key === "Escape") editing = ""; }}
                            onblur={(event) => commit(step, event.currentTarget.value)} />
                    {:else}{formatFixed(step.weight, 1)}{/if}
                </td>
                <td class="num">{step.change === null ? "" : formatFixed(step.change, 1, { signed: true })}</td>
                {#if food}<td class="food">{step.previous === null ? "" : step.previous === step.date ? "Weighed twice that day" : `${step.loggedDays} of ${daysBetween(step.previous, step.date)} days`}</td>{/if}
                <td class="num bmi">{bmi(step)}</td>
                <td class="act">
                    <DropdownMenu.Root>
                        <DropdownMenu.Trigger class="health-more" aria-label="More for {date}"><IconDots class="h-[18px] w-[18px]" /></DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                            <DropdownMenu.Content side="bottom" align="end" sideOffset={4} collisionPadding={12} loop class="stor-menu z-[var(--stor-layer-menu)] w-48 p-1.5 outline-none" onCloseAutoFocus={(event) => { if (editing) event.preventDefault(); }}>
                                <DropdownMenu.Item class={item} onSelect={() => void edit(step.id)}>Change the weight</DropdownMenu.Item>
                                <DropdownMenu.Item class="{item} !text-[var(--stor-negative)]" onSelect={() => onRemove(step)}>Remove</DropdownMenu.Item>
                            </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                </td>
            </tr>
        {/each}
    </tbody>
</table>
{#if steps.length > shown}<button type="button" class="older" onclick={() => (shown += PAGE * 3)}>Show earlier weigh-ins</button>{/if}

<style>
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    thead th { height: 34px; padding: 0 12px; font-size: 12px; font-weight: 450; color: var(--stor-muted-text); text-align: left; }
    tbody tr { box-shadow: inset 0 1px 0 var(--stor-hairline); }
    tbody tr:hover { background: var(--stor-surface-hover); }
    tbody :is(th, td) { height: 42px; padding: 0 12px; text-align: left; white-space: nowrap; color: var(--stor-muted-text); }
    tbody th { font-weight: 600; color: var(--stor-ink); }
    tbody th span { font-weight: 400; color: var(--stor-muted-text); }
    thead .num, tbody .num { width: 13%; text-align: right; }
    tbody .kg { font-weight: 650; color: var(--stor-ink); }
    thead .food, tbody .food { width: 34%; padding-left: 72px; }
    .act { width: 60px; }
    .kg input { width: 72px; height: 30px; margin-right: -9px; padding: 0 9px; border: 0; border-radius: 8px; background: var(--stor-surface); box-shadow: 0 0 0 2px var(--stor-focus); font-size: 13.5px; text-align: right; outline: none; }
    :global(.health-more) { display: grid; width: 32px; height: 32px; margin-left: auto; place-items: center; border-radius: 8px; color: var(--stor-muted-text); }
    :global(.health-more:is(:hover, [data-state="open"])) { background: var(--stor-surface-well); color: var(--stor-ink); }
    :global(.health-more:focus-visible) { outline: 2px solid var(--stor-focus); }
    .older { height: 40px; margin: 8px 4px; padding: 0 12px; border-radius: 10px; font-size: 13.5px; font-weight: 600; color: var(--stor-accent-text); }
    .older:hover { background: var(--stor-accent-soft); }
    .older:focus-visible { outline: 2px solid var(--stor-focus); }
    @media (max-width: 900px) { thead .food, tbody .food { padding-left: 24px; } }
    @media (max-width: 767px) {
        thead, .food, .bmi { display: none; }
        tbody :is(th, td) { height: 48px; padding: 0 8px; font-size: 14px; }
        tbody .num { width: 74px; }
        .act { width: 48px; padding: 0 !important; }
        .kg input { font-size: 16px; }
        :global(.health-more) { width: 44px; height: 44px; }
    }
</style>
