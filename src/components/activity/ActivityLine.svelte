<script lang="ts">
    import { executeLocalCommand } from "@hearthlog/sdk/data";
    import type { AddActivityEntryEvent, RemoveActivityEntryEvent } from "@hearthlog/sdk/data";
    import { appClock, notify, refreshPageData } from "@hearthlog/sdk/runtime";
    import { CommandOnly } from "@hearthlog/sdk/ui";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconCheck from "~icons/mdi/check";
    import IconPlus from "~icons/mdi/plus";
    import IconRun from "~icons/mdi/run";
    import {
        ACTIVITY_INTENSITIES,
        calculateActivityCalories,
        validateActivityEntryDraft,
        type ActivityEntryDraft,
        type ActivityIntensity,
    } from "../../activities/logic.js";
    import {
        parseActivityLine,
        parsedToEntryDraft,
        QUICK_ACTIVITY_CHIPS,
        type ParsedActivityEntry,
    } from "../../activities/quick-parse.js";
    import { normalizeLocalDateTime } from "../../calories/logic.js";
    import { dayWord } from "../../health/format.js";
    import { activityIcon } from "../health/health-icons.js";
    import LineWhen from "../log/LineWhen.svelte";

    /**
     * Direct quick-entry bar at the top of the Activity sheet. Parses natural
     * step counts and timed workouts into a live preview and saves with Enter,
     * with one-tap chips below for common entries.
     */
    let {
        today,
        now,
        latestWeightKg,
        phone = false,
        onSaved,
        onOpenForm,
    }: {
        today: string;
        /** Live clock, updated periodically by the page. */
        now: Date;
        latestWeightKg: number | null;
        phone?: boolean;
        onSaved: (date: string) => void;
        onOpenForm: (draft?: Partial<ActivityEntryDraft>) => void;
    } = $props();

    const uid = $props.id();
    const INTENSITY_LABELS: Record<ActivityIntensity, string> = {
        light: "Light",
        moderate: "Moderate",
        vigorous: "Vigorous",
    };

    let text = $state("");
    let picked = $state.raw<{ date: string; time: string | null } | null>(null);
    let intensityOverride = $state<ActivityIntensity | null>(null);
    let field = $state<HTMLInputElement>();
    let saving = $state(false);

    const clockOf = (at: Date) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

    const parsed = $derived(parseActivityLine(text, today));
    const own = $derived(parsed.date === null ? picked : null);
    const date = $derived(parsed.date ?? own?.date ?? today);
    const time = $derived(own?.time ?? (date === today ? clockOf(now) : "12:00"));
    const typing = $derived(text.trim().length > 0);
    const effectiveIntensity = $derived(intensityOverride ?? parsed.entry?.intensity ?? "moderate");

    const draft = $derived(
        parsed.entry
            ? parsedToEntryDraft(parsed.entry, `${date}T${time}`, effectiveIntensity)
            : null,
    );
    const caloriePreview = $derived(
        draft ? calculateActivityCalories(draft, latestWeightKg) : null,
    );
    const canSave = $derived(draft !== null && Object.keys(validateActivityEntryDraft(draft)).length === 0);

    const measureLabel = $derived.by(() => {
        const entry = parsed.entry;
        if (!entry) return "";
        if (entry.kind === "steps") return `${formatNumber(entry.amount)} steps`;
        if (entry.durationMinutes && entry.durationMinutes > 0) return `${formatNumber(entry.durationMinutes)} min`;
        return `${formatNumber(entry.amount)} ${entry.unit}`;
    });

    const whenNow = () => ({
        date,
        time: own?.time ?? (date === today ? clockOf(appClock.now()) : "12:00"),
    });

    async function saveEntry(
        entry: ParsedActivityEntry,
        options?: { intensity?: ActivityIntensity; clearInput?: boolean },
    ): Promise<void> {
        if (saving) return;
        const at = whenNow();
        const readyDraft = parsedToEntryDraft(entry, `${at.date}T${at.time}`, options?.intensity);
        if (Object.keys(validateActivityEntryDraft(readyDraft)).length > 0) return;

        saving = true;
        const calories = calculateActivityCalories(readyDraft, latestWeightKg);
        const entryId = crypto.randomUUID();
        const addEvent: AddActivityEntryEvent = {
            id: crypto.randomUUID(),
            type: "ACTIVITY_ENTRY_ADDED",
            timestamp: Date.now(),
            payload: {
                id: entryId,
                name: readyDraft.name.trim(),
                kind: readyDraft.kind,
                amount: Number(readyDraft.amount),
                unit: readyDraft.unit.trim(),
                durationMinutes: Number(readyDraft.durationMinutes ?? 0),
                intensity: readyDraft.intensity,
                loggedAt: normalizeLocalDateTime(readyDraft.loggedAt),
                activeCalories: calories.activeCalories,
                calorieSource: calories.source,
                calculationMethod: calories.method,
                calculationWeightKg: calories.weightKg,
                notes: readyDraft.notes.trim(),
                source: "",
            },
        };

        try {
            await executeLocalCommand(addEvent);
            if (options?.clearInput) {
                text = "";
                intensityOverride = null;
            }
            await refreshPageData("app:activities");
            onSaved(at.date);

            const summary = readyDraft.kind === "steps"
                ? `${formatNumber(Number(readyDraft.amount))} steps`
                : readyDraft.durationMinutes
                    ? `${readyDraft.name} · ${formatNumber(readyDraft.durationMinutes)} min`
                    : `${readyDraft.name} · ${formatNumber(Number(readyDraft.amount))} ${readyDraft.unit}`;
            const dayNote = at.date === today ? "" : ` on ${dayWord(at.date, today)}`;

            notify.success(`Logged ${summary}${dayNote}`, {
                label: "Undo",
                run: async () => {
                    try {
                        const removeEvent: RemoveActivityEntryEvent = {
                            id: crypto.randomUUID(),
                            type: "ACTIVITY_ENTRY_REMOVED",
                            timestamp: Date.now(),
                            payload: { id: entryId },
                        };
                        await executeLocalCommand(removeEvent);
                        await refreshPageData("app:activities");
                    } catch {
                        notify.error("Could not undo");
                    }
                },
            });
        } catch (error) {
            console.error("Failed to log activity:", error);
            notify.error("Could not save the activity. What you typed is still here.");
        } finally {
            saving = false;
        }
    }

    function openInFullForm(): void {
        const at = whenNow();
        const prefill: Partial<ActivityEntryDraft> = draft
            ? { ...draft, loggedAt: `${at.date}T${at.time}` }
            : { name: text.trim(), loggedAt: `${at.date}T${at.time}` };
        text = "";
        intensityOverride = null;
        onOpenForm(prefill);
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (event.isComposing) return;
        if (event.key === "Enter") {
            event.preventDefault();
            if (parsed.entry && canSave) {
                void saveEntry(parsed.entry, { intensity: effectiveIntensity, clearInput: true });
            }
        } else if (event.key === "Escape") {
            event.stopPropagation();
            if (text) {
                text = "";
                intensityOverride = null;
            } else if (picked) {
                picked = null;
            } else {
                field?.blur();
            }
        }
    }

    /** Focuses the quick-entry field, optionally targeting a specific past day. */
    export function focus(day?: string): void {
        if (day !== undefined) picked = day === today ? null : { date: day, time: null };
        field?.focus();
    }
</script>

<CommandOnly>
    <div class="entry">
        <div class="line" class:on={typing}>
            <IconPlus class="plus h-5 w-5" />
            <label class="sr-only" for="{uid}-line">Log steps or a workout</label>
            <input
                bind:this={field}
                bind:value={text}
                oninput={() => (intensityOverride = null)}
                id="{uid}-line"
                data-testid="activity-line"
                type="text"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint="done"
                aria-describedby={typing ? `${uid}-preview` : undefined}
                placeholder={phone ? "8500 steps or 40m run" : "Type steps or workout, e.g. 8500 steps or 40m run"}
                onkeydown={handleKeydown}
            />
            {#if !phone || date !== today || typing}
                <LineWhen
                    {date}
                    {time}
                    {today}
                    typed={parsed.date !== null}
                    onPick={(day, at) => (picked = { date: day, time: at })}
                    onNow={() => (picked = null)}
                />
            {/if}
            {#if !phone}<kbd class="key" aria-hidden="true">A</kbd>{/if}
        </div>

        <div class="quick-chips" role="group" aria-label="Quick add">
            <span class="lead">Quick add</span>
            {#each QUICK_ACTIVITY_CHIPS as chip (chip.id)}
                <button
                    type="button"
                    class="chip"
                    disabled={saving}
                    onclick={() => void saveEntry(chip.entry)}
                >
                    {chip.label}
                </button>
            {/each}
        </div>

        {#if typing}
            <div class="under" id="{uid}-preview">
                {#if parsed.entry && draft}
                    {@const Icon = activityIcon(parsed.entry.kind)}
                    <div class="preview-row">
                        <span class="tile stor-tone-move" aria-hidden="true">
                            <Icon class="h-[18px] w-[18px]" />
                        </span>
                        <div class="preview-main">
                            <div class="preview-title">
                                <b>{parsed.entry.name}</b>
                                {#if parsed.entry.notes}
                                    <span class="quiet">{parsed.entry.notes}</span>
                                {/if}
                            </div>
                            {#if parsed.entry.kind === "workout"}
                                <div class="intensity-row" role="radiogroup" aria-label="Workout intensity">
                                    {#each ACTIVITY_INTENSITIES as level (level)}
                                        <button
                                            type="button"
                                            class="level"
                                            role="radio"
                                            aria-checked={effectiveIntensity === level}
                                            onclick={() => { intensityOverride = level; field?.focus(); }}
                                        >
                                            {INTENSITY_LABELS[level]}
                                        </button>
                                    {/each}
                                </div>
                            {:else}
                                <span class="quiet">{parsed.entry.kind === "steps" ? "Daily steps" : "Custom activity"}</span>
                            {/if}
                        </div>
                        <div class="preview-figures">
                            <b>{measureLabel}</b>
                            {#if caloriePreview && caloriePreview.source !== "none"}
                                <span class="quiet">
                                    {caloriePreview.source === "estimated" ? "~" : ""}{formatNumber(caloriePreview.activeCalories)} kcal
                                </span>
                            {/if}
                        </div>
                    </div>

                    <div class="uf">
                        <p role="status">
                            <span class="ok-dot" aria-hidden="true"><IconCheck class="h-4 w-4" /></span>
                            <b>{measureLabel}</b>
                            <span>for {dayWord(date, today)}{caloriePreview && caloriePreview.source !== "none" ? ` · ${caloriePreview.source === "estimated" ? "~" : ""}${formatNumber(caloriePreview.activeCalories)} kcal` : ""}</span>
                        </p>
                        <div class="uf-actions">
                            <button type="button" class="link" onclick={openInFullForm}>Full form</button>
                            <button
                                type="button"
                                class="cta"
                                disabled={!canSave || saving}
                                onclick={() => parsed.entry && void saveEntry(parsed.entry, { intensity: effectiveIntensity, clearInput: true })}
                            >
                                {saving ? "Saving…" : "Add"}<kbd aria-hidden="true">⏎</kbd>
                            </button>
                        </div>
                    </div>
                {:else}
                    <div class="hint-row">
                        <span class="tile muted" aria-hidden="true"><IconRun class="h-[18px] w-[18px]" /></span>
                        <p class="hint-text" role="status">{parsed.hint}</p>
                        <button type="button" class="link" onclick={openInFullForm}>Open full form</button>
                    </div>
                {/if}
            </div>
        {/if}
    </div>
</CommandOnly>

<style>
    .entry { position: relative; z-index: 6; display: flex; flex: none; flex-direction: column; padding: 8px 8px 0; }
    .line { display: flex; align-items: center; gap: 10px; height: 48px; padding: 0 8px 0 14px; border-radius: 12px; background: var(--stor-field-fill); box-shadow: var(--stor-field-inset), inset 0 -1.5px 0 var(--stor-field-line); transition: background-color var(--stor-dur-1) ease, box-shadow var(--stor-dur-1) ease; }
    .line :global(.plus) { flex: none; color: var(--stor-health-move); }
    .line input { flex: 1; min-width: 0; height: 48px; border: 0; background: transparent; font-size: 15.5px; color: var(--stor-ink); outline: none; }
    .line input::placeholder { color: var(--stor-muted-text); opacity: 1; text-overflow: ellipsis; }
    .line.on, .line:has(input:focus) { background: var(--stor-surface); box-shadow: inset 0 -2px 0 var(--stor-action), 0 0 0 3px var(--stor-accent-soft); }
    .key { display: inline-flex; height: 20px; align-items: center; margin-right: 4px; padding: 0 6px; border-radius: 5px; background: color-mix(in srgb, var(--stor-ink) 6%, transparent); font-family: inherit; font-size: 11px; font-weight: 600; color: var(--stor-muted-text); }
    :is(.chip, .level, .link, .cta):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }

    .quick-chips { display: flex; align-items: center; gap: 6px; height: 48px; padding: 0 6px; overflow-x: auto; scrollbar-width: none; mask-image: linear-gradient(90deg, #000 calc(100% - 28px), transparent); }
    .lead { flex: none; margin-right: 6px; font-size: 12.5px; color: var(--stor-muted-text); white-space: nowrap; }
    .chip { display: inline-flex; height: 32px; flex: none; align-items: center; gap: 6px; padding: 0 11px; border-radius: 9px; background: var(--stor-surface-muted); font-size: 13px; font-weight: 550; color: var(--stor-ink); white-space: nowrap; font-variant-numeric: tabular-nums; transition: background-color var(--stor-dur-1) ease; }
    .chip:hover:not(:disabled) { background: var(--stor-surface-well); }
    .chip:disabled { opacity: .55; cursor: default; }

    .under { position: absolute; left: 8px; right: 8px; top: 62px; z-index: 20; padding: 8px; border-radius: 16px; background: var(--stor-surface-overlay); box-shadow: var(--stor-elevation-3); font-size: 14px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    .preview-row { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 6px 8px; border-radius: 10px; background: var(--stor-surface-muted); }
    .tile { display: grid; width: 36px; height: 36px; flex: none; place-items: center; border-radius: 10px; background: color-mix(in srgb, var(--tone) 15%, var(--stor-surface)); color: var(--tone); }
    .tile.muted { background: var(--stor-surface-muted); color: var(--stor-muted-text); }
    .preview-main { display: flex; min-width: 0; flex-direction: column; gap: 3px; }
    .preview-title { display: flex; min-width: 0; align-items: baseline; gap: 8px; }
    .preview-title b { overflow: hidden; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .quiet { font-size: 12.5px; color: var(--stor-muted-text); }
    .intensity-row { display: inline-flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
    .level { height: 24px; padding: 0 9px; border-radius: 999px; background: var(--stor-surface); font-size: 12px; font-weight: 550; color: var(--stor-muted-text); transition: background-color var(--stor-dur-1) ease, color var(--stor-dur-1) ease; }
    .level:hover { color: var(--stor-ink); }
    .level[aria-checked="true"] { background: color-mix(in srgb, var(--stor-health-move) 18%, var(--stor-surface)); color: var(--stor-ink); font-weight: 650; }
    .preview-figures { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; white-space: nowrap; }
    .preview-figures b { font-size: 14.5px; font-weight: 650; color: var(--stor-ink); }

    .uf { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 14px; padding: 10px 6px 2px 8px; font-size: 13.5px; }
    .uf p { display: inline-flex; min-width: 0; align-items: center; gap: 6px; }
    .ok-dot { display: inline-flex; color: var(--stor-positive); }
    .uf b { font-weight: 650; }
    .uf p span:last-child { color: var(--stor-muted-text); }
    .uf-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
    .link { height: 34px; padding: 0 10px; border-radius: 9px; font-size: 13px; font-weight: 600; color: var(--stor-accent-text); white-space: nowrap; }
    .link:hover { background: var(--stor-accent-soft); }
    .cta { display: inline-flex; height: 36px; flex: none; align-items: center; gap: 8px; padding: 0 14px; border-radius: 10px; background: var(--stor-action); font-size: 14px; font-weight: 600; color: var(--stor-action-text); white-space: nowrap; }
    .cta:hover:not(:disabled) { background: var(--stor-action-hover); }
    .cta:disabled { opacity: .5; cursor: default; }
    .cta kbd { padding: 2px 6px; border-radius: 5px; background: color-mix(in srgb, currentColor 18%, transparent); font-family: inherit; font-size: 11px; }

    .hint-row { display: flex; align-items: center; gap: 10px; padding: 4px 6px; }
    .hint-text { flex: 1; min-width: 0; font-size: 13.5px; color: var(--stor-muted-text); }

    @media (max-width: 1023px) {
        .entry { position: sticky; top: 0; z-index: 12; border-radius: 16px 16px 0 0; background: var(--stor-surface); }
        .chip { height: 38px; padding: 0 12px; }
        .quick-chips { height: 52px; }
    }
    @media (max-width: 767px) {
        .line input { font-size: 16px; }
        .lead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
        .cta kbd { display: none; }
        .level { height: 30px; padding: 0 10px; }
    }
    @media (hover: none), (pointer: coarse) {
        .key, .cta kbd { display: none; }
    }
</style>
