<script lang="ts">
    import { DropdownMenu } from "bits-ui";
    import { tick } from "svelte";
    import type { CalorieEntry } from "@hearthlog/sdk/data";
    import { notify } from "@hearthlog/sdk/runtime";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconDots from "~icons/mdi/dots-horizontal";
    import type { LogEntry } from "../../data/log.js";
    import { shiftLocalDate } from "../../calories/logic.js";
    import { removeEntry, updateEntry } from "../../health/entries.js";
    import { amountEdit, readAmount } from "../../health/entry-edit.js";
    import { clockTime, dayWord } from "../../health/format.js";
    import { isEstimate } from "../../health/log-rows.js";

    /** One food in the log. Its amount and time change in place; the rest is in its menu, which on phones is the row itself. */
    let { entry, time, date, today, phone, onAgain }: {
        entry: LogEntry;
        /** Shown on a sitting's first food only. */
        time: string;
        date: string;
        today: string;
        phone: boolean;
        onAgain: (entry: CalorieEntry) => void;
    } = $props();

    let editing = $state<"amount" | "time" | null>(null);
    let field = $state<HTMLInputElement>();
    const estimate = $derived(isEstimate(entry));
    const amount = $derived(amountEdit(entry));
    const portion = $derived(estimate ? "estimate" : entry.portion_label || (Number(entry.quantity_g) > 0 ? `${formatNumber(Number(entry.quantity_g))} g` : "only the energy"));
    const energy = $derived(`${estimate ? "~" : ""}${formatNumber(Math.round(Number(entry.calories)))}`);
    const protein = $derived(Number(entry.protein_g) > 0 ? formatNumber(Math.round(Number(entry.protein_g))) : estimate || !entry.food_item_id ? "–" : "0");
    const clock = $derived(clockTime(String(entry.logged_at)));

    async function edit(what: "amount" | "time"): Promise<void> {
        editing = what;
        await tick();
        field?.focus();
        field?.select();
    }

    async function change(changes: Parameters<typeof updateEntry>[1] | null, message: string): Promise<void> {
        editing = null;
        if (!changes || Object.keys(changes).length === 0) return;
        try {
            await updateEntry(entry, changes, message);
        } catch (error) {
            console.error("Failed to change an entry:", error);
            notify.error("The change could not be saved. Try again.");
        }
    }

    function commit(text: string): void {
        if (editing === "time") {
            void change(/^\d{2}:\d{2}$/.test(text) && text !== clock ? { loggedAt: `${date}T${text}` } : null, `${entry.name} at ${text}`);
        } else if (editing === "amount") {
            const value = readAmount(text);
            void change(value !== null && value !== amount.value ? amount.changes(value) : null, `${entry.name}, ${formatNumber(value ?? 0, 2)} ${amount.unit}`);
        }
    }

    function keydown(event: KeyboardEvent): void {
        event.stopPropagation();
        if (event.key === "Enter") commit((event.currentTarget as HTMLInputElement).value);
        else if (event.key === "Escape") editing = null;
    }

    function move(days: number): void {
        const day = shiftLocalDate(date, days);
        void change({ loggedAt: `${day}T${clock || "12:00"}` }, `Moved ${entry.name} to ${dayWord(day, today)}`);
    }

    const item = "flex min-h-9 cursor-default items-center rounded-lg px-3 text-sm text-[var(--stor-ink)] outline-none pointer-coarse:min-h-11 data-[highlighted]:bg-[var(--stor-surface-hover)]";
</script>

{#snippet menu()}
    <DropdownMenu.Portal>
        <DropdownMenu.Content side="bottom" align="end" sideOffset={4} collisionPadding={12} loop class="stor-menu z-[var(--stor-layer-menu)] w-56 p-1.5 outline-none" onCloseAutoFocus={(event) => { if (editing) event.preventDefault(); }}>
            <DropdownMenu.Item class={item} onSelect={() => void edit("amount")}>Change the amount</DropdownMenu.Item>
            {#if !estimate}
                <DropdownMenu.Item class={item} onSelect={() => void edit("time")}>Change the time</DropdownMenu.Item>
                <DropdownMenu.Item class={item} onSelect={() => onAgain(entry)}>Log it again now</DropdownMenu.Item>
                <DropdownMenu.Item class={item} onSelect={() => move(-1)}>Move to {dayWord(shiftLocalDate(date, -1), today)}</DropdownMenu.Item>
                {#if date < today}<DropdownMenu.Item class={item} onSelect={() => move(1)}>Move to {dayWord(shiftLocalDate(date, 1), today)}</DropdownMenu.Item>{/if}
            {/if}
            <DropdownMenu.Item class="{item} !text-[var(--stor-negative)]" onSelect={() => void removeEntry(entry)}>Remove</DropdownMenu.Item>
        </DropdownMenu.Content>
    </DropdownMenu.Portal>
{/snippet}

{#snippet amountField()}
    <span class="edit">
        <input bind:this={field} type="text" inputmode="decimal" value={String(amount.value).replace(".", ",")} aria-label="Amount of {entry.name} in {amount.unit}" onkeydown={keydown} onblur={(event) => commit(event.currentTarget.value)} />{amount.unit}
    </span>
{/snippet}

{#snippet timeField()}
    <input class="clock" bind:this={field} type="time" value={clock} aria-label="Time of {entry.name}" onkeydown={keydown} onblur={(event) => commit(event.currentTarget.value)} />
{/snippet}

{#if phone}
    <div class="pe">
        {#if editing === "time"}{@render timeField()}{:else}<span class="time">{time}</span>{/if}
        {#if editing}
            <span class="nm editing">{entry.name} {#if editing === "amount"}{@render amountField()}{/if}</span>
        {:else}
            <DropdownMenu.Root>
                <DropdownMenu.Trigger class="health-row-trigger" aria-label="{entry.name}, {portion}, {energy} kcal"></DropdownMenu.Trigger>
                {@render menu()}
            </DropdownMenu.Root>
            <span class="nm">{entry.name} <small>{portion}</small></span>
        {/if}
        <span class="n k">{energy}</span>
    </div>
{:else}
    <div class="g e">
        <span></span>
        {#if editing === "time"}{@render timeField()}{:else}<span class="time">{time}</span>{/if}
        <span class="nm" class:quiet={estimate} title={entry.name}>{entry.name}</span>
        {#if editing === "amount"}{@render amountField()}{:else}<button type="button" class="po" title="Change the amount" onclick={() => void edit("amount")}>{portion}</button>{/if}
        <span class="n k">{energy}</span>
        <span class="n">{protein}</span>
        <span class="menu">
            <DropdownMenu.Root>
                <DropdownMenu.Trigger class="health-entry-more" aria-label="More for {entry.name}"><IconDots class="h-[18px] w-[18px]" /></DropdownMenu.Trigger>
                {@render menu()}
            </DropdownMenu.Root>
        </span>
    </div>
{/if}

<style>
    .g { display: grid; grid-template-columns: var(--log-columns); align-items: center; padding: 0 12px; }
    .e { height: 34px; border-radius: 9px; font-size: 13.5px; }
    .e:hover, .e:focus-within { background: var(--stor-surface-hover); }
    .time { font-size: 12.5px; color: var(--stor-muted-text); }
    .nm { min-width: 0; overflow: hidden; padding-right: 12px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
    .nm.quiet { font-weight: 400; color: var(--stor-muted-text); }
    .po { overflow: hidden; max-width: calc(100% + 7px); justify-self: start; margin-left: -7px; padding: 3px 7px; border-radius: 7px; color: var(--stor-muted-text); text-overflow: ellipsis; white-space: nowrap; }
    .po:hover { background: var(--stor-surface-well); color: var(--stor-ink); }
    .po:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 1px; }
    .n { text-align: right; color: var(--stor-muted-text); }
    .k { color: var(--stor-ink); }
    .menu { grid-column: -2; justify-self: end; }
    .edit { display: inline-flex; align-items: center; gap: 5px; margin-left: -7px; color: var(--stor-muted-text); white-space: nowrap; }
    .edit input, .clock { width: 58px; height: 28px; padding: 0 7px; border: 0; border-radius: 7px; background: var(--stor-surface); box-shadow: 0 0 0 2px var(--stor-focus); font-size: 13.5px; color: var(--stor-ink); outline: none; }
    .clock { width: 86px; margin-left: -8px; z-index: 1; }
    :global(.health-entry-more) { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 8px; color: var(--stor-muted-text); opacity: 0; }
    .e:is(:hover, :focus-within) :global(.health-entry-more), :global(.health-entry-more[data-state="open"]) { opacity: 1; }
    :global(.health-entry-more:hover) { background: var(--stor-surface-well); color: var(--stor-ink); }
    :global(.health-entry-more:focus-visible) { outline: 2px solid var(--stor-focus); }
    @media (hover: none) { :global(.health-entry-more) { opacity: 1; } }

    .pe { position: relative; display: grid; height: 44px; grid-template-columns: 48px minmax(0, 1fr) auto 52px; align-items: center; padding: 0 8px; font-size: 14px; }
    .pe .nm { padding-right: 8px; font-weight: 400; }
    .pe .editing { overflow: visible; }
    .pe small { font-size: 13px; color: var(--stor-muted-text); }
    .pe .edit { margin-left: 4px; }
    .pe :is(.edit input, .clock) { height: 36px; font-size: 16px; }
    .pe .edit input { width: 68px; }
    :global(.health-row-trigger) { position: absolute; inset: 0 44px 0 0; border-radius: 10px; }
    :global(.health-row-trigger:is(:active, [data-state="open"])) { background: color-mix(in srgb, var(--stor-ink) 5%, transparent); }
    :global(.health-row-trigger:focus-visible) { outline: 2px solid var(--stor-focus); outline-offset: -2px; }
</style>
