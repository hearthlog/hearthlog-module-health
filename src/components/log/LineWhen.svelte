<script lang="ts">
    import { Popover } from "bits-ui";
    import IconChevronDown from "~icons/mdi/chevron-down";
    import { shiftLocalDate } from "../../calories/logic.js";
    import { dayWord, weekdayDate } from "../../health/format.js";

    /** The day and time a line is saved to: now, unless a day was picked here or typed in front of the food. */
    let { date, time, today, typed = false, onPick, onNow }: {
        date: string;
        /** `HH:MM`. */
        time: string;
        today: string;
        /** The line itself names the day, so the button only shows it. */
        typed?: boolean;
        onPick: (date: string, time: string | null) => void;
        onNow: () => void;
    } = $props();

    let open = $state(false);
    const days = $derived(Array.from({ length: 7 }, (_, index) => shiftLocalDate(today, -index)));
    const name = $derived.by(() => {
        const word = dayWord(date, today);
        return word.charAt(0).toUpperCase() + word.slice(1);
    });
    const label = $derived(date === today || date === days[1] ? name : weekdayDate(date));

    function pickDay(day: string): void {
        if (day === today) onNow();
        else onPick(day, null);
        open = false;
    }
</script>

<Popover.Root bind:open>
    <Popover.Trigger class="health-when {date !== today ? 'other' : ''}" disabled={typed} aria-label="Saved to {label}, {time}. Change">
        {label}, {time}{#if !typed}<IconChevronDown class="h-4 w-4" />{/if}
    </Popover.Trigger>
    <Popover.Portal>
        <Popover.Content side="bottom" align="end" sideOffset={8} collisionPadding={12} class="stor-menu health-when-menu" aria-label="Day and time">
            <div class="days">
                {#each days as day (day)}
                    <button type="button" aria-pressed={day === date} onclick={() => pickDay(day)}>
                        <span>{day === today ? "Today" : day === days[1] ? "Yesterday" : dayWord(day, today)}</span><small>{Number(day.slice(8))}.</small>
                    </button>
                {/each}
            </div>
            <div class="exact">
                <label>Day<input type="date" class="stor-field-control" max={today} value={date} onchange={(event) => { if (event.currentTarget.value && event.currentTarget.value <= today) onPick(event.currentTarget.value, null); }} /></label>
                <label>Time<input type="time" class="stor-field-control" value={time} onchange={(event) => { if (event.currentTarget.value) onPick(date, event.currentTarget.value); }} /></label>
            </div>
        </Popover.Content>
    </Popover.Portal>
</Popover.Root>

<style>
    :global(.health-when) { display: inline-flex; flex: none; align-items: center; gap: 4px; height: 36px; padding: 0 8px 0 10px; border-radius: 9px; font-size: 13px; font-weight: 500; color: var(--stor-muted-text); white-space: nowrap; font-variant-numeric: tabular-nums; }
    :global(.health-when:not(:disabled):is(:hover, [data-state="open"])) { background: color-mix(in srgb, var(--stor-ink) 6%, transparent); }
    :global(.health-when:focus-visible) { outline: 2px solid var(--stor-focus); outline-offset: 1px; }
    /* Another day than today is easy to forget, so it stands out until the line is back on now. */
    :global(.health-when.other) { color: var(--stor-accent-strong); font-weight: 600; background: var(--stor-accent-soft); }
    :global(.health-when-menu) { z-index: var(--stor-layer-menu); width: 280px; padding: 8px; color: var(--stor-ink); }
    .days { display: flex; flex-direction: column; }
    .days button { display: flex; min-height: 36px; align-items: center; justify-content: space-between; padding: 0 12px; border-radius: 9px; font-size: 14px; text-align: left; }
    .days button:hover { background: var(--stor-surface-hover); }
    .days button[aria-pressed="true"] { font-weight: 600; background: var(--stor-surface-muted); }
    .days button:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: -2px; }
    .days small { font-size: 12.5px; font-weight: 450; color: var(--stor-muted-text); }
    .exact { display: grid; grid-template-columns: minmax(0, 1fr) 104px; gap: 8px; padding: 10px 4px 4px; }
    .exact label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--stor-muted-text); }
    .exact input { width: 100%; height: 38px; padding: 0 10px; font-size: 14px; color: var(--stor-ink); }
    @media (pointer: coarse) { .days button { min-height: 44px; } .exact input { height: 44px; font-size: 16px; } }
</style>
