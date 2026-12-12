<script lang="ts">
    import IconArrowLeft from "~icons/mdi/arrow-left";
    import IconArrowRight from "~icons/mdi/arrow-right";

    /**
     * The day or month a Health page shows, for the header row from 768px: the same arrows, serif title and Today
     * button as core's month switcher in Finance and Calendar.
     */
    let { title, unit, onStep, nextDisabled = false, showToday = false, onToday }: {
        title: string;
        /** "day" or "month", for the arrows' names. */
        unit: string;
        onStep: (step: -1 | 1) => void;
        nextDisabled?: boolean;
        showToday?: boolean;
        onToday?: () => void;
    } = $props();
</script>

<div class="period">
    <button type="button" class="arrow" aria-label="Previous {unit}" onclick={() => onStep(-1)}><IconArrowLeft class="h-5 w-5" /></button>
    <h2 class="stor-serif-title title">{title}</h2>
    <button type="button" class="arrow" aria-label="Next {unit}" disabled={nextDisabled} onclick={() => onStep(1)}><IconArrowRight class="h-5 w-5" /></button>
    {#if showToday && onToday}<button type="button" class="today" aria-keyshortcuts="T" onclick={onToday}>Today</button>{/if}
</div>

<style>
    .period { display: flex; min-width: 0; align-items: center; gap: 8px; }
    .arrow { display: flex; width: 44px; height: 44px; flex: none; align-items: center; justify-content: center; border-radius: 12px; background: var(--stor-surface-raised); box-shadow: var(--stor-shadow-sm); color: var(--stor-muted-text); }
    .arrow:hover:not(:disabled) { background: var(--stor-surface-hover); color: var(--stor-ink); }
    .arrow:disabled { opacity: .4; }
    .title { min-width: 0; overflow: hidden; padding: 0 4px; font-size: 22px; line-height: 1.2; color: var(--stor-ink); text-overflow: ellipsis; white-space: nowrap; }
    .today { height: 44px; padding: 0 14px; border-radius: 12px; background: var(--stor-surface-raised); box-shadow: var(--stor-shadow-sm); color: var(--stor-accent-strong); font-size: 14px; font-weight: 600; }
    .today:hover { background: var(--stor-accent-soft); }
    .arrow:focus-visible, .today:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }
</style>
