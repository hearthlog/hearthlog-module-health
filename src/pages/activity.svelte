<script lang="ts">
    import { tick, untrack } from "svelte";
    import { MediaQuery } from "svelte/reactivity";
    import { goto } from "$app/navigation";
    import { page } from "$app/state";
    import { DropdownMenu } from "bits-ui";
    import {
        executeLocalCommand,
        queryDatabase,
        type AddActivityEntryEvent,
        type AddActivityGoalEvent,
        type RemoveActivityEntryEvent,
        type UpdateActivityEntryEvent,
        type UpdateActivityGoalEvent,
    } from "@hearthlog/sdk/data";
    import { appClock, keepPageData, notify, providePageResource, refreshPageData, runCommandAction, tenant } from "@hearthlog/sdk/runtime";
    import {
        Button,
        CommandConfirmDialog,
        CommandDrawer,
        CommandOnly,
        DataPlaceholder,
        DataValue,
        DateTimePicker,
        Field,
        HeaderGlance,
        Input,
        MobilePageAction,
        MonthNavigator,
        PageDataStatus,
        PageHeader,
        PageSheet,
        Select,
        Textarea,
    } from "@hearthlog/sdk/ui";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconDots from "~icons/mdi/dots-horizontal";
    import IconPencil from "~icons/mdi/pencil-outline";
    import IconPlus from "~icons/mdi/plus";
    import IconTrash from "~icons/mdi/trash-can-outline";
    import ActivityLine from "../components/activity/ActivityLine.svelte";
    import WeekBars from "../components/health/WeekBars.svelte";
    import { activityIcon } from "../components/health/health-icons.js";
    import {
        ACTIVITY_INTENSITIES,
        ACTIVITY_KINDS,
        activityKindLabel,
        calculateActivityCalories,
        validateActivityEntryDraft,
        validateActivityGoalDraft,
        type ActivityEntryDraft,
        type ActivityGoalDraft,
        type ActivityIntensity,
        type ActivityKind,
    } from "../activities/logic.js";
    import { activityEntryDetail, activityMonthCaption, buildActivityLedger, withActivityDraft } from "../activities/ledger-rows.js";
    import {
        ACTIVITY_BATCH_DAYS,
        joinActivityRanges,
        loadActivityRange,
        type ActivityPageData,
        type ActivityRange,
    } from "../activities/page-data.js";
    import { normalizeLocalDateTime, shiftLocalDate, toLocalDateString } from "../calories/logic.js";
    import type { ActivityEntryRow, ActivityGoal } from "../data/activities.js";
    import { activityEntryRow, timelineActivityKind, timelineMeasure } from "../health/day.js";
    import { shortDate } from "../health/format.js";

    const drawerId = $props.id();
    const entryFormId = `${drawerId}-entry`;
    const goalFormId = `${drawerId}-goal`;

    let { data: routeData } = $props();
    const resource = $derived(routeData.pageResource);
    const kept = keepPageData<ActivityPageData>(() => resource);
    providePageResource(() => kept.display);
    const data = $derived(kept.data);

    const phone = new MediaQuery("max-width: 767px");
    let now = $state(appClock.now());
    $effect(() => {
        const timer = setInterval(() => (now = appClock.now()), 15_000);
        return () => clearInterval(timer);
    });
    const today = $derived(data.range ? data.today : toLocalDateString(now));
    const latestWeightKg = $derived(data.latestWeightLog?.weight ?? null);

    // ------------------------------------------------------------------ endless vertical ledger

    let older = $state.raw<ActivityRange | null>(null);
    let olderFrom = $state<string | null>(null);
    let extending = false;

    async function readOlder(from: string, newest: ActivityRange): Promise<void> {
        older = await queryDatabase((repositories) => loadActivityRange(repositories, from, shiftLocalDate(newest.from, -1)));
    }

    $effect(() => {
        void kept.revision;
        const newest = data.range;
        const from = untrack(() => olderFrom);
        if (newest && from) void untrack(() => readOlder(from, newest)).catch((error) => console.error("Failed to read older activity:", error));
    });

    const range = $derived(data.range ? joinActivityRanges(data.range, older) : null);
    const complete = $derived(!range || !data.first || range.from <= data.first);

    async function extend(to?: string): Promise<void> {
        if (extending || !range || !data.range || (complete && !to)) return;
        extending = true;
        try {
            const from = to ?? (await queryDatabase((repositories) => repositories.activities.getActivityStart(range.from, ACTIVITY_BATCH_DAYS))).from;
            if (from && from < range.from) {
                await readOlder(from, data.range);
                olderFrom = from;
            }
        } catch (error) {
            console.error("Failed to read older activity:", error);
        } finally {
            extending = false;
        }
    }

    let sentinel = $state<HTMLElement>();
    $effect(() => {
        const target = sentinel;
        if (!target || complete) return;
        void range;
        const observer = new IntersectionObserver((seen) => { if (seen.some((entry) => entry.isIntersecting)) void extend(); }, { rootMargin: "600px" });
        observer.observe(target);
        return () => observer.disconnect();
    });

    const todayTarget = $derived(Number(data.glance?.goal?.steps_target ?? 0));
    const ledger = $derived(range ? buildActivityLedger(range, today, todayTarget) : []);

    // A new activity has its row from the start and the side panel grows from it. Phones have a sheet.
    const desktop = new MediaQuery("min-width: 1024px");
    let newEntryId = $state("");
    /** Set while a saved activity's own row is still being read, so its place does not close up. */
    let landing = $state(false);
    const adding = $derived(desktop.current && entryDrawerOpen && !editingEntryId);
    /** The last whole date: the field is empty or in year 2 for a moment while a date is typed. */
    let typedAt = "";
    const wholeAt = $derived.by(() => {
        if (entryDraft.loggedAt >= "1900") typedAt = entryDraft.loggedAt;
        return typedAt;
    });
    const draftRow = $derived.by<ActivityEntryRow | null>(() => {
        if (!(adding || (landing && desktop.current)) || !wholeAt) return null;
        return {
            id: newEntryId,
            name: entryDraft.name.trim(),
            kind: entryDraft.kind,
            amount: Number(entryDraft.amount ?? 0),
            unit: entryDraft.unit.trim(),
            duration_minutes: Number(entryDraft.durationMinutes ?? 0),
            intensity: entryDraft.intensity,
            logged_at: wholeAt,
            active_calories: caloriePreview.activeCalories,
            effective_active_calories: caloriePreview.activeCalories,
            notes: entryDraft.notes.trim(),
            source: "",
        } as ActivityEntryRow;
    });
    const months = $derived(draftRow ? withActivityDraft(ledger, draftRow, today) : ledger);
    const draftDay = $derived(adding ? draftRow?.logged_at.slice(0, 10) ?? "" : "");
    // Days before the loaded ones come in with the row, so the ledger has no hole in it.
    $effect(() => {
        if (draftDay && range && draftDay < range.from) void untrack(() => extend(`${draftDay.slice(0, 7)}-01`));
    });

    // ------------------------------------------------------------------ visible month tracking

    let list = $state<HTMLElement>();
    let month = $state("");
    let asked = false;
    const shownMonth = $derived(month || today.slice(0, 7));

    function scroller(): HTMLElement | null {
        if (!list) return null;
        return list.scrollHeight > list.clientHeight + 2 ? list : list.closest<HTMLElement>("[data-stor-main]");
    }

    function readMonth(): void {
        if (asked || !list) return;
        const box = scroller()?.getBoundingClientRect();
        const top = (box?.top ?? 0) + 72;
        let seen = "";
        for (const heading of list.querySelectorAll<HTMLElement>("[data-month]")) {
            if (heading.getBoundingClientRect().top > top) break;
            seen = heading.dataset.month ?? "";
        }
        month = seen;
    }

    $effect(() => {
        let frame = 0;
        const scrolled = () => { frame ||= requestAnimationFrame(() => { frame = 0; readMonth(); }); };
        const byHand = () => (asked = false);
        document.addEventListener("scroll", scrolled, { capture: true, passive: true });
        document.addEventListener("wheel", byHand, { passive: true });
        document.addEventListener("touchmove", byHand, { passive: true });
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener("scroll", scrolled, { capture: true });
            document.removeEventListener("wheel", byHand);
            document.removeEventListener("touchmove", byHand);
        };
    });

    async function goToMonth(year: number, monthNumber: number): Promise<void> {
        const current = today.slice(0, 7);
        const first = (data.first ?? today).slice(0, 7);
        const wanted = `${year}-${String(monthNumber).padStart(2, "0")}`;
        const target = wanted > current ? current : wanted < first ? first : wanted;
        if (range && `${target}-01` < range.from) await extend(`${target}-01`);
        asked = true;
        month = target;
        if (target === current) {
            scroller()?.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        await tick();
        list?.querySelector<HTMLElement>(`[data-month="${target}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    }

    async function revealDay(date: string): Promise<void> {
        if (range && date < range.from) await extend(`${date.slice(0, 7)}-01`);
        await tick();
        const row = list?.querySelector<HTMLElement>(`[data-day="${date}"]`);
        const box = row?.getBoundingClientRect();
        if (row && box && (box.top < 150 || box.bottom > window.innerHeight - 160)) row.scrollIntoView({ block: "center", behavior: "smooth" });
    }

    // ------------------------------------------------------------------ glance, entry & goal drawers

    let line = $state<ReturnType<typeof ActivityLine>>();
    let glanceOpen = $state(false);
    let entryDrawerOpen = $state(false);
    let goalDrawerOpen = $state(false);
    let editingEntryId = $state<string | null>(null);
    let deleteEntry = $state<ActivityEntryRow | null>(null);
    let savingEntry = $state(false);
    let savingGoal = $state(false);

    const kindOptions = ACTIVITY_KINDS.map((kind) => ({ value: kind, label: activityKindLabel(kind) }));
    const intensityOptions = ACTIVITY_INTENSITIES.map((intensity) => ({
        value: intensity,
        label: intensity.charAt(0).toUpperCase() + intensity.slice(1),
    }));

    function defaultLoggedAt(date = today): string {
        const clock = appClock.now();
        const hh = String(clock.getHours()).padStart(2, "0");
        const mm = String(clock.getMinutes()).padStart(2, "0");
        return `${date}T${date === today ? `${hh}:${mm}` : "12:00"}`;
    }

    function draftForKind(kind: ActivityKind, loggedAt = defaultLoggedAt()): ActivityEntryDraft {
        if (kind === "steps") return { name: "Daily steps", kind, amount: null, unit: "steps", durationMinutes: null, intensity: "moderate", loggedAt, manualActiveCalories: null, notes: "" };
        if (kind === "workout") return { name: "", kind, amount: 1, unit: "session", durationMinutes: 30, intensity: "moderate", loggedAt, manualActiveCalories: null, notes: "" };
        return { name: "", kind: "custom", amount: 1, unit: "session", durationMinutes: null, intensity: "moderate", loggedAt, manualActiveCalories: null, notes: "" };
    }

    let entryDraft = $state<ActivityEntryDraft>(draftForKind("workout"));
    let entryErrors = $state<Record<string, string>>({});
    const caloriePreview = $derived(calculateActivityCalories(entryDraft, latestWeightKg));

    let goalDraft = $state<ActivityGoalDraft>({ effectiveFrom: "", stepsTarget: 8000, exerciseMinutesTarget: 150 });
    let goalErrors = $state<Record<string, string>>({});

    function openCreate(prefill?: Partial<ActivityEntryDraft>): void {
        landing = false;
        newEntryId = crypto.randomUUID();
        editingEntryId = null;
        const base = draftForKind(prefill?.kind ?? "workout", prefill?.loggedAt ?? defaultLoggedAt());
        entryDraft = { ...base, ...prefill };
        entryErrors = {};
        entryDrawerOpen = true;
    }

    function openEdit(entry: ActivityEntryRow): void {
        const kind = ACTIVITY_KINDS.includes(entry.kind as ActivityKind) ? (entry.kind as ActivityKind) : "custom";
        const intensity = ACTIVITY_INTENSITIES.includes(entry.intensity as ActivityIntensity) ? (entry.intensity as ActivityIntensity) : "moderate";
        editingEntryId = entry.id;
        entryDraft = {
            name: entry.name,
            kind,
            amount: entry.amount,
            unit: entry.unit,
            durationMinutes: entry.duration_minutes || null,
            intensity,
            loggedAt: normalizeLocalDateTime(entry.logged_at),
            manualActiveCalories: entry.calorie_source === "manual" ? entry.active_calories : null,
            notes: entry.notes ?? "",
        };
        entryErrors = {};
        entryDrawerOpen = true;
    }

    function closeEntryDrawer(): void {
        entryDrawerOpen = false;
        editingEntryId = null;
        entryErrors = {};
        if (!page.url.searchParams.has("newEntry")) return;
        const next = new URL(page.url.href);
        next.searchParams.delete("newEntry");
        void goto(`${next.pathname}${next.search}${next.hash}`, { replace: true, reset: false });
    }

    async function openGoalDrawer(): Promise<void> {
        glanceOpen = false;
        const [latest, sameDay] = await queryDatabase((repositories) => Promise.all([
            repositories.activities.getLatestActivityGoal(today),
            repositories.activities.getActivityGoalForDate(today),
        ]));
        const source: ActivityGoal | null = sameDay ?? latest;
        goalDraft = {
            effectiveFrom: today,
            stepsTarget: source?.steps_target ?? 8000,
            exerciseMinutesTarget: source?.exercise_minutes_target ?? 150,
        };
        goalErrors = {};
        goalDrawerOpen = true;
    }

    async function saveEntry(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (savingEntry) return;
        entryErrors = validateActivityEntryDraft(entryDraft);
        if (Object.keys(entryErrors).length > 0) return;
        savingEntry = true;
        const calories = calculateActivityCalories(entryDraft, latestWeightKg);
        const payload = {
            name: entryDraft.name.trim(),
            kind: entryDraft.kind,
            amount: Number(entryDraft.amount),
            unit: entryDraft.unit.trim(),
            durationMinutes: Number(entryDraft.durationMinutes ?? 0),
            intensity: entryDraft.intensity,
            loggedAt: normalizeLocalDateTime(entryDraft.loggedAt),
            activeCalories: calories.activeCalories,
            calorieSource: calories.source,
            calculationMethod: calories.method,
            calculationWeightKg: calories.weightKg,
            notes: entryDraft.notes.trim(),
        };
        try {
            if (editingEntryId) {
                const updateEvent: UpdateActivityEntryEvent = {
                    id: crypto.randomUUID(),
                    type: "ACTIVITY_ENTRY_UPDATED",
                    timestamp: Date.now(),
                    payload: { id: editingEntryId, ...payload },
                };
                await executeLocalCommand(updateEvent);
                notify.success("Activity updated");
            } else {
                const addEvent: AddActivityEntryEvent = {
                    id: crypto.randomUUID(),
                    type: "ACTIVITY_ENTRY_ADDED",
                    timestamp: Date.now(),
                    payload: { id: newEntryId, ...payload, source: "" },
                };
                await executeLocalCommand(addEvent);
                notify.success("Activity saved");
                landing = true;
                setTimeout(() => (landing = false), 2000);
            }
            const targetDay = payload.loggedAt.slice(0, 10);
            closeEntryDrawer();
            await refreshPageData("app:activities");
            void revealDay(targetDay);
        } catch (error) {
            console.error("Failed to save activity:", error);
            newEntryId = crypto.randomUUID();
            notify.error("Could not save the activity");
        } finally {
            savingEntry = false;
        }
    }

    async function saveGoal(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (savingGoal) return;
        goalErrors = validateActivityGoalDraft(goalDraft);
        if (Object.keys(goalErrors).length > 0) return;
        savingGoal = true;
        try {
            const sameDay = await queryDatabase((repositories) => repositories.activities.getActivityGoalForDate(goalDraft.effectiveFrom));
            const payload = {
                effectiveFrom: goalDraft.effectiveFrom,
                stepsTarget: Number(goalDraft.stepsTarget ?? 0),
                exerciseMinutesTarget: Number(goalDraft.exerciseMinutesTarget ?? 0),
            };
            if (sameDay) {
                await executeLocalCommand({ id: crypto.randomUUID(), type: "ACTIVITY_GOAL_UPDATED", timestamp: Date.now(), payload: { id: sameDay.id, ...payload } } satisfies UpdateActivityGoalEvent);
            } else {
                await executeLocalCommand({ id: crypto.randomUUID(), type: "ACTIVITY_GOAL_ADDED", timestamp: Date.now(), payload: { id: crypto.randomUUID(), ...payload } } satisfies AddActivityGoalEvent);
            }
            goalDrawerOpen = false;
            notify.success("Activity goals saved");
            await refreshPageData("app:activities");
        } catch (error) {
            console.error("Failed to save activity goals:", error);
            notify.error("Could not save activity goals");
        } finally {
            savingGoal = false;
        }
    }

    async function removeEntry(): Promise<void> {
        const target = deleteEntry;
        if (!target) return;
        deleteEntry = null;
        try {
            await executeLocalCommand({ id: crypto.randomUUID(), type: "ACTIVITY_ENTRY_REMOVED", timestamp: Date.now(), payload: { id: target.id } } satisfies RemoveActivityEntryEvent);
            notify.success("Activity removed");
            await refreshPageData("app:activities");
        } catch (error) {
            console.error("Failed to remove activity:", error);
            notify.error("Could not remove the activity");
        }
    }

    let handledUrl = "";
    $effect(() => {
        const key = page.url.search;
        if (kept.loading || key === handledUrl) return;
        const params = page.url.searchParams;
        if (!params.has("newEntry") && !params.has("date")) return;
        handledUrl = key;
        untrack(() => {
            const targetDate = params.get("date");
            if (targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) void revealDay(targetDate);
            if (params.get("newEntry") === "1") runCommandAction(() => openCreate());
        });
    });

    function keydown(event: KeyboardEvent): void {
        const target = event.target as HTMLElement | null;
        if (entryDrawerOpen || goalDrawerOpen || event.metaKey || event.ctrlKey || event.altKey) return;
        if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
        const key = event.key.toLowerCase();
        if (key === "a") { event.preventDefault(); line?.focus(); }
        else if (key === "n") { event.preventDefault(); runCommandAction(() => openCreate()); }
    }

    const glance = $derived(data.glance);
    const todaySteps = $derived(glance?.todaySteps ?? 0);
    const glanceUnit = $derived(todayTarget > 0 ? `/ ${formatNumber(todayTarget)} steps` : "steps");
    const glanceTone = $derived<"positive" | "default">(todayTarget > 0 && todaySteps >= todayTarget ? "positive" : "default");
    const weekdayFmt = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(new Date(`${date}T12:00:00`));
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>Activity | Health | {tenant.title}</title></svelte:head>
<PageDataStatus {resource} />

{#snippet period()}
    <MonthNavigator
        year={Number(shownMonth.slice(0, 4))}
        month={Number(shownMonth.slice(5, 7))}
        currentYear={Number(today.slice(0, 4))}
        currentMonth={Number(today.slice(5, 7))}
        compact
        phoneArrows={false}
        slide={false}
        onNavigate={(year, monthNumber) => goToMonth(year, monthNumber)}
    />
{/snippet}

<div class="stor-refined health-page">
    <PageHeader title="Activity" class="max-md:sr-only" tabs={phone.current ? undefined : period}>
        {#if !kept.loading}
            <HeaderGlance
                bind:open={glanceOpen}
                testId="activity-glance"
                title="Activity & goals"
                label="Today"
                value={formatNumber(todaySteps)}
                unit={glanceUnit}
                tone={glanceTone}
                phoneLabel={todayTarget > 0 ? `Today · ${Math.min(999, Math.round((todaySteps / todayTarget) * 100))}%` : "Today"}
                phoneValue={formatNumber(todaySteps)}
                phoneUnit="steps"
                phoneTone={glanceTone}
                width="392px"
            >
                <div class="act-glance">
                    <div class="act-glance-sum">
                        <span>Today <b>{formatNumber(todaySteps)}</b> {glanceUnit}</span>
                        {#if glance && glance.todayActiveCalories > 0}
                            <span>+{formatNumber(glance.todayActiveCalories)} kcal</span>
                        {/if}
                    </div>
                    {#if glance && glance.week.length > 0}
                        <div class="act-glance-bars">
                            <WeekBars
                                values={glance.week.map((day) => day.steps)}
                                dates={glance.week.map((day) => day.date)}
                                selected={today}
                                {today}
                                target={todayTarget}
                                tone="move"
                                mode="minimum"
                                format={(value) => formatNumber(value)}
                                label="Steps this week"
                            />
                        </div>
                        <dl class="act-glance-stats">
                            <div><dt>Weekly average</dt><dd>{formatNumber(Math.round(glance.trend.averageSteps))} steps/day</dd></div>
                            {#if todayTarget > 0}
                                <div><dt>Days at goal</dt><dd>{glance.trend.daysAtGoal} / 7</dd></div>
                            {/if}
                            <div><dt>Exercise this week</dt><dd>{formatNumber(glance.trend.weekTotals.exerciseMinutes)}{glance.goal?.exercise_minutes_target ? ` / ${formatNumber(glance.goal.exercise_minutes_target)}` : ""} min</dd></div>
                            <div><dt>Workouts</dt><dd>{formatNumber(glance.trend.weekTotals.workoutSessions)}</dd></div>
                        </dl>
                    {/if}
                    <CommandOnly>
                        <Button variant="secondary" size="sm" class="mt-4 w-full" onclick={() => void openGoalDrawer()}>Edit activity goals</Button>
                    </CommandOnly>
                </div>
            </HeaderGlance>
            <CommandOnly>
                <Button class="hidden md:inline-flex" shortcut="N" onclick={() => openCreate()}>
                    <IconPlus class="h-4 w-4" />Log activity
                </Button>
            </CommandOnly>
        {/if}
    </PageHeader>

    <PageSheet label="Activity log" class="health-sheet">
        <ActivityLine
            bind:this={line}
            {today}
            {now}
            {latestWeightKg}
            phone={phone.current}
            onSaved={(date) => void revealDay(date)}
            onOpenForm={(prefill) => runCommandAction(() => openCreate(prefill))}
        />

        <div class="rows" bind:this={list}>
            {#if !range}
                <div class="more"><DataPlaceholder rows={8} label="Loading activity" /></div>
            {:else if range.days.length === 0 && complete && !draftRow}
                <p class="stor-empty-inline">Type your steps or a workout above. Days and monthly averages line up here as you log them.</p>
            {:else}
                {#each months as group (group.month)}
                    <section class="month" data-month={group.month} aria-label={group.title}>
                        <header class="month-head">
                            <h2 class="stor-title-2">{group.title}</h2>
                            {#if activityMonthCaption(group.summary, phone.current)}
                                <span class="month-meta">{activityMonthCaption(group.summary, phone.current)}</span>
                            {/if}
                        </header>

                        {#each group.days as day, dayIndex (day.date)}
                            <div class="day-group" class:divider={dayIndex > 0} class:is-today={day.isToday} data-day={day.date}>
                                {#if day.entries.length === 0}
                                    <div class="entry-row empty-today">
                                        <div class="cell-date">
                                            <b>{Number(day.date.slice(8, 10))}</b>
                                            <span>{weekdayFmt(day.date)}</span>
                                        </div>
                                        <div class="cell-main">
                                            <span class="muted">No activity logged yet today</span>
                                        </div>
                                        <CommandOnly>
                                            <button type="button" class="link-btn" onclick={() => line?.focus(day.date)}>Log</button>
                                        </CommandOnly>
                                    </div>
                                {:else}
                                    {#each day.entries as entry, entryIndex (entry.id)}
                                        {@const row = activityEntryRow(entry)}
                                        {@const kind = timelineActivityKind(row)}
                                        {@const Icon = activityIcon(kind)}
                                        {@const measure = timelineMeasure(row)}
                                        {@const detail = activityEntryDetail(entry)}
                                        {@const drafted = entry === draftRow}
                                        <div class="entry-row" class:drafted data-panel-origin={entry.id} data-panel-draft={adding && entry.id === newEntryId ? day.date : undefined} aria-hidden={drafted || undefined}>
                                            <div class="cell-date" aria-hidden={entryIndex > 0 ? "true" : undefined}>
                                                {#if entryIndex === 0}
                                                    <b>{Number(day.date.slice(8, 10))}</b>
                                                    <span>{weekdayFmt(day.date)}</span>
                                                {/if}
                                            </div>
                                            <span class="tile stor-tone-move" class:workout={kind !== "steps"} class:open={drafted && !entry.name} aria-hidden="true">
                                                {#if drafted && !entry.name}<IconPlus class="h-[18px] w-[18px]" />{:else}<Icon class="h-[18px] w-[18px]" />{/if}
                                            </span>
                                            <div class="cell-main">
                                                <span class="name" class:blank={!entry.name}>{entry.name || (drafted ? "New activity" : "")}</span>
                                                {#if detail}<span class="detail">{detail}</span>{/if}
                                            </div>
                                            <div class="cell-measure">
                                                {#if measure}
                                                    <span class="measure"><b>{formatNumber(measure.amount)}</b> <small>{measure.unit}</small></span>
                                                {/if}
                                                {#if entry.active_calories > 0}
                                                    <span class="kcal">+{formatNumber(entry.active_calories)} kcal</span>
                                                {/if}
                                            </div>
                                            <div class="cell-menu">
                                                {#if !entry.source && !drafted}
                                                    <CommandOnly>
                                                        <DropdownMenu.Root>
                                                            <DropdownMenu.Trigger class="menu-trigger" aria-label={`Actions for ${entry.name}`}>
                                                                <IconDots class="h-4 w-4" />
                                                            </DropdownMenu.Trigger>
                                                            <DropdownMenu.Portal>
                                                                <DropdownMenu.Content side="bottom" align="end" sideOffset={4} class="stor-menu z-[var(--stor-layer-menu)] w-40 overflow-hidden py-1">
                                                                    <DropdownMenu.Item class="flex cursor-default items-center gap-2 px-3 py-2 text-sm text-[var(--stor-ink)] outline-none data-[highlighted]:bg-[var(--stor-surface-muted)]" onSelect={() => openEdit(entry)}>
                                                                        <IconPencil class="h-4 w-4" />Edit
                                                                    </DropdownMenu.Item>
                                                                    <DropdownMenu.Item class="flex cursor-default items-center gap-2 px-3 py-2 text-sm text-[var(--stor-negative)] outline-none data-[highlighted]:bg-[var(--stor-negative-soft)]" onSelect={() => (deleteEntry = entry)}>
                                                                        <IconTrash class="h-4 w-4" />Remove
                                                                    </DropdownMenu.Item>
                                                                </DropdownMenu.Content>
                                                            </DropdownMenu.Portal>
                                                        </DropdownMenu.Root>
                                                    </CommandOnly>
                                                {/if}
                                            </div>
                                        </div>
                                    {/each}
                                {/if}
                            </div>
                        {/each}
                    </section>
                {/each}
                {#if !complete}
                    <div bind:this={sentinel} class="more"><DataPlaceholder rows={3} label="Loading earlier activity" /></div>
                {/if}
            {/if}
        </div>
    </PageSheet>
</div>

{#if phone.current}
    <MobilePageAction layout="bar" hideWhenModalOpen isModalOpen={entryDrawerOpen || goalDrawerOpen}>
        <button type="button" class="health-action" onclick={() => runCommandAction(() => openCreate())}>
            <IconPlus class="h-5 w-5" />Log activity
            {#if todaySteps > 0}<span>{formatNumber(todaySteps)} steps</span>{/if}
        </button>
    </MobilePageAction>
{/if}

<CommandDrawer show={entryDrawerOpen} title={editingEntryId ? "Edit activity" : "Log activity"} onClose={closeEntryDrawer}>
    <form id={entryFormId} class="space-y-4" onsubmit={saveEntry}>
        <Field label="Activity type" htmlFor="activity-kind" required error={entryErrors.kind}>
            <Select
                id="activity-kind"
                value={entryDraft.kind}
                options={kindOptions}
                onValueChange={(value) => {
                    const kind = ACTIVITY_KINDS.includes(value as ActivityKind) ? (value as ActivityKind) : "custom";
                    entryDraft = { ...draftForKind(kind, entryDraft.loggedAt), notes: entryDraft.notes, manualActiveCalories: entryDraft.manualActiveCalories };
                    entryErrors = {};
                }}
            />
        </Field>
        {#if entryDraft.kind === "steps"}
            <Field label="Steps" htmlFor="activity-steps" required error={entryErrors.amount}>
                <Input id="activity-steps" type="number" min="1" step="1" bind:value={entryDraft.amount} placeholder="e.g. 8500" autofocus />
            </Field>
        {:else if entryDraft.kind === "workout"}
            <div class="grid gap-3 sm:grid-cols-2">
                <Field label="Workout name" htmlFor="activity-name" required error={entryErrors.name}>
                    <Input id="activity-name" bind:value={entryDraft.name} placeholder="e.g. Strength training" autofocus />
                </Field>
                <Field label="Duration" htmlFor="activity-duration" hint="Minutes" required error={entryErrors.durationMinutes}>
                    <Input id="activity-duration" type="number" min="1" step="1" bind:value={entryDraft.durationMinutes} placeholder="e.g. 45" />
                </Field>
            </div>
            <Field label="Intensity" htmlFor="activity-intensity" required error={entryErrors.intensity}>
                <Select id="activity-intensity" value={entryDraft.intensity} options={intensityOptions} onValueChange={(value) => (entryDraft.intensity = value as ActivityIntensity)} />
            </Field>
        {:else}
            <div class="grid gap-3 sm:grid-cols-2">
                <Field label="Activity name" htmlFor="activity-name" required error={entryErrors.name}>
                    <Input id="activity-name" bind:value={entryDraft.name} placeholder="e.g. Yoga" autofocus />
                </Field>
                <Field label="Amount" htmlFor="activity-amount" required error={entryErrors.amount}>
                    <Input id="activity-amount" type="number" min="0.1" step="0.1" bind:value={entryDraft.amount} placeholder="e.g. 1" />
                </Field>
                <Field label="Unit" htmlFor="activity-unit" required error={entryErrors.unit}>
                    <Input id="activity-unit" bind:value={entryDraft.unit} placeholder="e.g. class, km" />
                </Field>
                <Field label="Duration" htmlFor="activity-duration" hint="Optional minutes" error={entryErrors.durationMinutes}>
                    <Input id="activity-duration" type="number" min="0" step="1" bind:value={entryDraft.durationMinutes} placeholder="Optional" />
                </Field>
            </div>
        {/if}

        <section class="rounded-xl bg-[var(--stor-surface-muted)] p-3 text-sm">
            <div class="flex items-center justify-between gap-3">
                <span class="font-medium text-[var(--stor-ink)]">Active calories</span>
                {#if caloriePreview.source !== "none"}
                    <span class="font-semibold tabular-nums text-[var(--stor-ink)]"><DataValue>{formatNumber(caloriePreview.activeCalories)}</DataValue> kcal</span>
                {:else}
                    <span class="text-xs text-[var(--stor-muted-text)]">Optional</span>
                {/if}
            </div>
        </section>

        <Field label="Manual active calories" htmlFor="activity-active-calories" hint="Optional override" error={entryErrors.manualActiveCalories}>
            <Input id="activity-active-calories" type="number" min="0" step="1" bind:value={entryDraft.manualActiveCalories} placeholder="Optional kcal" />
        </Field>
        <Field label="Date and time" htmlFor="activity-logged-at" required error={entryErrors.loggedAt}>
            <DateTimePicker id="activity-logged-at" bind:value={entryDraft.loggedAt} />
        </Field>
        <Field label="Notes" htmlFor="activity-notes">
            <Textarea id="activity-notes" bind:value={entryDraft.notes} placeholder="Optional context" />
        </Field>
    </form>
    {#snippet footer()}
        <Button variant="secondary" onclick={closeEntryDrawer}>Cancel</Button>
        <Button type="submit" form={entryFormId} disabled={savingEntry}>{savingEntry ? "Saving…" : editingEntryId ? "Save changes" : "Save activity"}</Button>
    {/snippet}
</CommandDrawer>

<CommandDrawer show={goalDrawerOpen} title="Activity goals" onClose={() => (goalDrawerOpen = false)}>
    <form id={goalFormId} class="space-y-4" onsubmit={saveGoal}>
        <Field label="Daily steps target" htmlFor="goal-steps" error={goalErrors.stepsTarget}>
            <Input id="goal-steps" type="number" min="0" step="500" bind:value={goalDraft.stepsTarget} placeholder="e.g. 8000" />
        </Field>
        <Field label="Weekly exercise minutes" htmlFor="goal-minutes" error={goalErrors.exerciseMinutesTarget}>
            <Input id="goal-minutes" type="number" min="0" step="15" bind:value={goalDraft.exerciseMinutesTarget} placeholder="e.g. 150" />
        </Field>
    </form>
    {#snippet footer()}
        <Button variant="secondary" onclick={() => (goalDrawerOpen = false)}>Cancel</Button>
        <Button type="submit" form={goalFormId} disabled={savingGoal}>{savingGoal ? "Saving…" : "Save goals"}</Button>
    {/snippet}
</CommandDrawer>

<CommandConfirmDialog
    show={deleteEntry !== null}
    title="Remove activity?"
    message={deleteEntry ? `Remove “${deleteEntry.name}” on ${shortDate(deleteEntry.logged_at.slice(0, 10), today)}?` : ""}
    onConfirm={removeEntry}
    onCancel={() => (deleteEntry = null)}
/>

<style>
    .rows { min-width: 0; padding: 0 8px 24px; }
    .more { padding: 12px; }
    .month { padding-bottom: 12px; }
    .month-head {
        position: sticky;
        top: 0;
        z-index: 2;
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 8px 8px;
        background: var(--stor-surface);
    }
    .month-head h2 { margin: 0; color: var(--stor-ink); }
    .month-meta { font-size: 12.5px; color: var(--stor-muted-text); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .day-group.divider { box-shadow: inset 0 1px 0 color-mix(in srgb, var(--stor-border) 70%, transparent); }
    .entry-row {
        display: grid;
        grid-template-columns: 3rem 2.125rem minmax(0, 1fr) auto 2.25rem;
        align-items: center;
        gap: 10px;
        min-height: 52px;
        padding: 6px 8px;
        border-radius: 12px;
        transition: background-color 120ms ease;
    }
    .entry-row:hover { background: var(--stor-surface-hover); }
    .entry-row.empty-today { grid-template-columns: 3rem minmax(0, 1fr) auto; }
    .cell-date { display: flex; flex-direction: column; line-height: 1.15; font-size: 11.5px; color: var(--stor-muted-text); }
    .cell-date b { font-size: 19px; font-weight: 600; letter-spacing: -0.03em; color: var(--stor-ink); }
    .is-today .cell-date, .is-today .cell-date b { color: var(--stor-accent-text); }
    .tile {
        display: grid;
        place-items: center;
        width: 34px;
        height: 34px;
        border-radius: 34%;
        background: var(--tone);
        color: #fff;
    }
    .tile.workout { background: color-mix(in srgb, var(--tone) 82%, var(--stor-ink)); }
    .tile.open { background: none; box-shadow: inset 0 0 0 1.5px var(--stor-field-line); color: var(--stor-muted-text); }
    .drafted { pointer-events: none; }
    .entry-row .name.blank { font-weight: 500; color: var(--stor-faint-text); }
    .cell-main { display: flex; min-width: 0; flex-direction: column; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; color: var(--stor-ink); }
    .detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--stor-muted-text); }
    .muted { font-size: 13.5px; color: var(--stor-muted-text); }
    .cell-measure { display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .measure b { font-size: 14px; font-weight: 650; color: var(--stor-ink); }
    .measure small { font-size: 12px; color: var(--stor-muted-text); }
    .kcal { font-size: 11.5px; color: var(--stor-health-move); }
    .cell-menu { display: flex; justify-content: flex-end; }
    .menu-trigger { display: grid; width: 34px; height: 34px; place-items: center; border-radius: 9px; color: var(--stor-muted-text); }
    .menu-trigger:hover { background: var(--stor-surface-muted); color: var(--stor-ink); }
    .link-btn { padding: 6px 12px; border-radius: 9px; background: var(--stor-accent-soft); font-size: 13px; font-weight: 600; color: var(--stor-accent-text); }

    .act-glance { font-size: 13.5px; font-variant-numeric: tabular-nums; }
    .act-glance-sum { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; color: var(--stor-muted-text); }
    .act-glance-sum b { font-size: 15px; font-weight: 650; color: var(--stor-ink); }
    .act-glance-bars { margin-top: 12px; }
    .act-glance-stats { display: grid; gap: 6px; margin-top: 14px; padding-top: 12px; box-shadow: inset 0 1px 0 var(--stor-border); }
    .act-glance-stats div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 13px; }
    .act-glance-stats dt { color: var(--stor-muted-text); }
    .act-glance-stats dd { font-weight: 600; color: var(--stor-ink); }

    @media (min-width: 1024px) {
        /* The month's name covers the top of the list. */
        .rows { min-height: 0; flex: 1; scroll-padding-top: 48px; overflow-x: hidden; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--stor-border-strong) transparent; }
    }
    @media (max-width: 767px) {
        .rows { padding: 0 6px 110px; }
        .entry-row { grid-template-columns: 2.5rem 2rem minmax(0, 1fr) auto 2rem; gap: 8px; padding: 6px 4px; }
    }
</style>
