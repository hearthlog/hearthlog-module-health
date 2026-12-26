<script lang="ts">
    import type { FoodItem } from "@hearthlog/sdk/data";
    import { foodPortions, inPortion, stepAmount, type PortionChoice } from "../../health/entries.js";
    import { readAmount } from "../../health/entry-edit.js";

    /** How much of a food: a number to type or step, and the portion it counts. */
    let { food, amount, choice, onChange, onDone }: {
        food: FoodItem;
        amount: number;
        choice: PortionChoice;
        onChange: (amount: number, choice: PortionChoice) => void;
        /** Enter in the number. */
        onDone?: () => void;
    } = $props();

    const choices = $derived(foodPortions(food));
    const shown = $derived(String(Number(amount.toFixed(choice.label === "g" ? 0 : 2))).replace(".", ","));

    function keydown(event: KeyboardEvent): void {
        const up = event.key === "ArrowUp";
        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); onDone?.(); }
        else if (up || event.key === "ArrowDown") { event.preventDefault(); onChange(stepAmount(amount, choice, up ? 1 : -1), choice); }
    }
</script>

<span class="amount" role="group" aria-label="Amount of {food.name}">
    <button type="button" aria-label="Less" onclick={() => onChange(stepAmount(amount, choice, -1), choice)}>−</button>
    <input type="text" inputmode="decimal" autocomplete="off" aria-label="Amount in {choice.label}" value={shown}
        onfocus={(event) => event.currentTarget.select()}
        oninput={(event) => { const value = readAmount(event.currentTarget.value); if (value !== null) onChange(value, choice); }}
        onblur={(event) => (event.currentTarget.value = shown)} onkeydown={keydown} />
    <button type="button" aria-label="More" onclick={() => onChange(stepAmount(amount, choice, 1), choice)}>+</button>
    {#if choices.length > 1}
        <select aria-label="Portion" value={choice.label} onchange={(event) => { const next = choices.find((one) => one.label === event.currentTarget.value); if (next) onChange(inPortion(amount * choice.grams, next), next); }}>
            {#each choices as one (one.label)}<option value={one.label}>{one.label === "g" ? "g" : `× ${one.label}`}</option>{/each}
        </select>
    {:else}<span class="unit">g</span>{/if}
</span>

<style>
    .amount { display: inline-flex; max-width: 100%; height: 32px; align-items: center; border-radius: 9px; background: var(--stor-field-fill); color: var(--stor-ink); font-size: 13.5px; font-variant-numeric: tabular-nums; }
    button { width: 30px; height: 100%; flex: none; border-radius: 9px; font-size: 16px; color: var(--stor-muted-text); }
    button:hover { background: color-mix(in srgb, var(--stor-ink) 7%, transparent); color: var(--stor-ink); }
    input { width: 42px; height: 100%; padding: 0; border: 0; border-radius: 7px; background: none; font-size: inherit; font-weight: 600; text-align: center; outline: none; }
    select { min-width: 0; max-width: 130px; height: 100%; padding: 0 8px 0 4px; border: 0; border-radius: 9px; background: none; font-size: inherit; color: var(--stor-muted-text); text-overflow: ellipsis; }
    select:hover { color: var(--stor-ink); }
    :is(button, input, select):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: -2px; }
    .unit { padding: 0 12px 0 4px; color: var(--stor-muted-text); }
    @media (max-width: 767px) {
        .amount { height: 44px; border-radius: 12px; }
        button { width: 44px; font-size: 18px; }
        input { width: 48px; font-size: 16px; }
        select { font-size: 16px; }
    }
</style>
