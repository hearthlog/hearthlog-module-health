<script lang="ts">
    import { tick, untrack } from "svelte";
    import { MediaQuery } from "svelte/reactivity";
    import { goto } from "$app/navigation";
    import { page } from "$app/state";
    import { Popover } from "bits-ui";
    import { queryDatabase } from "@hearthlog/sdk/data";
    import { appClock, keepPageData, providePageResource, tenant } from "@hearthlog/sdk/runtime";
    import { CommandDrawer, DataPlaceholder, MonthNavigator, PageDataStatus, PageHeader, PhoneGlance } from "@hearthlog/sdk/ui";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconChevronDown from "~icons/mdi/chevron-down";
    import WeighIn from "../components/body/WeighIn.svelte";
    import BudgetPanel from "../components/log/BudgetPanel.svelte";
    import LogLedger from "../components/log/LogLedger.svelte";
    import LogLine from "../components/log/LogLine.svelte";
    import { effectiveMealSlots, shiftLocalDate, toLocalDateString } from "../calories/logic.js";
    import { dayBudget } from "../health/budget.js";
    import { joinRanges, loadLogRange, LOG_BATCH_DAYS } from "../health/log-data.js";
    import { buildLogRows, type LogRange } from "../health/log-rows.js";
    import type { LogPageData } from "./log.js";

    /**
     * The Log: one line to type into and everything eaten and weighed below it.
     * Months join into one list; the arrows and the month name only scroll it.
     */
    let { data: routeData } = $props();
    const resource = $derived(routeData.pageResource);
    const kept = keepPageData<LogPageData>(() => resource);
    providePageResource(() => kept.display);
    const data = $derived(kept.data);

    const phone = new MediaQuery("max-width: 767px");
    // The line names the minute it saves to, so the page keeps its own clock.
    let now = $state(appClock.now());
    $effect(() => {
        const timer = setInterval(() => (now = appClock.now()), 15_000);
        return () => clearInterval(timer);
    });
    const today = $derived(data.range ? data.today : toLocalDateString(now));
    const slots = $derived(effectiveMealSlots(data.mealSlots).filter((slot) => !slot.archived));

    // ------------------------------------------------------------------ the list, further back as it scrolls

    let older = $state.raw<LogRange | null>(null);
    /** The day the older stretch starts on; null while the first one is enough. */
    let olderFrom = $state<string | null>(null);
    let extending = false;

    async function readOlder(from: string, newest: LogRange): Promise<void> {
        older = await queryDatabase((repositories) => loadLogRange(repositories, data.sources, from, shiftLocalDate(newest.from, -1), today));
    }

    // Saving, undoing or syncing changes older days too, so they are read again with the page.
    $effect(() => {
        void kept.revision;
        const newest = data.range;
        const from = untrack(() => olderFrom);
        if (newest && from) void untrack(() => readOlder(from, newest)).catch((error) => console.error("Failed to read older days:", error));
    });

    const range = $derived(data.range ? joinRanges(data.range, older) : null);
    const complete = $derived(!range || !data.first || range.from <= data.first);

    async function extend(to?: string): Promise<void> {
        if (extending || !range || !data.range || (complete && !to)) return;
        extending = true;
        try {
            const from = to ?? (await queryDatabase((repositories) => repositories.healthLog.getLogStart(range.from, LOG_BATCH_DAYS, data.sources.body))).from;
            if (from && from < range.from) {
                await readOlder(from, data.range);
                olderFrom = from;
            }
        } catch (error) {
            console.error("Failed to read older days:", error);
        } finally {
            extending = false;
        }
    }

    let sentinel = $state<HTMLElement>();
    $effect(() => {
        const target = sentinel;
        if (!target || complete) return;
        // Watched afresh after each stretch, so a short one leads straight to the next.
        void range;
        const observer = new IntersectionObserver((seen) => { if (seen.some((entry) => entry.isIntersecting)) void extend(); }, { rootMargin: "600px" });
        observer.observe(target);
        return () => observer.disconnect();
    });

    let open = $state.raw<ReadonlySet<string>>(new Set());
    function toggle(key: string): void {
        const next = new Set(open);
        if (!next.delete(key)) next.add(key);
        open = next;
    }
    const rows = $derived(range ? buildLogRows(range, today, open, complete) : []);

    // ------------------------------------------------------------------ the month in view

    const shiftMonth = (from: string, by: number) => shiftLocalDate(`${from}-15`, by * 30).slice(0, 7);

    let list = $state<HTMLElement>();
    let month = $state("");
    /** A month asked for stays named until the list is scrolled by hand, even where it has no days. */
    let asked = false;
    const shownMonth = $derived(month || today.slice(0, 7));

    /** The list scrolls itself on a wide screen; below that the page does. */
    const scroller = () => (list && list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY !== "visible" ? list : document.querySelector<HTMLElement>("[data-stor-main]"));

    function readMonth(): void {
        if (asked || !list) return;
        const line = document.querySelector("[data-testid='health-line']")?.closest(".entry:not(.docked)")?.getBoundingClientRect().bottom ?? 0;
        const top = Math.max(line, list.getBoundingClientRect().top, 0) + 60;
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

    /** The stretch without food that covers all of a month, and so stands in for its heading. */
    const emptyOver = (wanted: string) => {
        const over = rows.find((row) => row.kind === "gap" && row.from.slice(0, 7) <= wanted && row.to.slice(0, 7) >= wanted);
        return over?.kind === "gap" && !rows.some((row) => row.kind === "month" && row.month === wanted) ? over : null;
    };

    async function goToMonth(year: number, monthNumber: number): Promise<void> {
        const current = today.slice(0, 7);
        const first = (data.first ?? today).slice(0, 7);
        const wanted = `${year}-${String(monthNumber).padStart(2, "0")}`;
        const step = wanted === shiftMonth(shownMonth, -1) ? -1 : wanted === shiftMonth(shownMonth, 1) ? 1 : 0;
        let target = wanted > current ? current : wanted < first ? first : wanted;
        if (range && `${target}-01` < range.from) await extend(`${target}-01`);
        // An arrow steps over months nothing was logged in, rather than stopping at each.
        const over = step ? emptyOver(target) : null;
        if (over) {
            const beyond = shiftLocalDate(step < 0 ? over.from : over.to, step).slice(0, 7);
            if (beyond >= first && beyond <= current) target = beyond;
            if (range && `${target}-01` < range.from) await extend(`${target}-01`);
        }
        asked = true;
        month = target;
        if (target === current) {
            scroller()?.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        await tick();
        const row = list?.querySelector<HTMLElement>(`[data-month="${target}"]`) ?? list?.querySelector<HTMLElement>(`[data-from="${emptyOver(target)?.from}"]`);
        row?.scrollIntoView({ block: "start", behavior: "smooth" });
    }

    async function showDay(date: string): Promise<void> {
        if (date !== today) open = new Set([...open, `day:${date}`]);
        if (range && date < range.from) await extend(`${date.slice(0, 7)}-01`);
        await tick();
        const row = list?.querySelector<HTMLElement>(`[data-day="${date}"]`);
        const box = row?.getBoundingClientRect();
        if (row && box && (box.top < 150 || box.bottom > window.innerHeight - 160)) row.scrollIntoView({ block: "center", behavior: "smooth" });
    }

    // ------------------------------------------------------------------ the line, the scale and the figure

    let line = $state<ReturnType<typeof LogLine>>();
    let weighing = $state(false);
    let panelOpen = $state(false);

    const todayRow = $derived(range?.days.find((day) => day.date === today) ?? null);
    const goalKcal = $derived(Number(data.goal?.calories_target ?? 0));
    const budget = $derived(dayBudget(goalKcal, range?.steps[today] ?? 0, todayRow?.calories ?? 0));
    const figure = $derived(goalKcal > 0
        ? { label: budget.left < 0 ? "Over today" : "Left today", value: formatNumber(Math.abs(budget.left)) }
        : todayRow ? { label: "Eaten today", value: formatNumber(budget.eaten) } : null);

    // A link can name a day, and the "Log food" shortcut puts the cursor in the line, once.
    let followed = "";
    $effect(() => {
        const params = page.url.searchParams;
        const key = page.url.search;
        if (!range || key === followed || (!params.has("log") && !params.has("date"))) return;
        followed = key;
        untrack(() => {
            const date = params.get("date");
            if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today) void showDay(date);
            if (!params.has("log")) return;
            void tick().then(() => line?.focus(date && date < today ? date : undefined));
            const url = new URL(page.url.href);
            url.searchParams.delete("log");
            void goto(`${url.pathname}${url.search}`, { replace: true, reset: false });
        });
    });

    function keydown(event: KeyboardEvent): void {
        const target = event.target as HTMLElement | null;
        if (weighing || event.metaKey || event.ctrlKey || event.altKey || target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) return;
        const key = event.key.toLowerCase();
        if (key === "f") { event.preventDefault(); line?.focus(); }
        else if (key === "w" && data.sources.body) { event.preventDefault(); weighing = true; }
    }
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>Health log | {tenant.title}</title></svelte:head>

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

{#snippet panel()}
    <BudgetPanel {today} {budget} day={todayRow} goal={data.goal} nextGoal={data.nextGoal} weight={data.weight} steps={data.sources.activity} onSaved={() => (panelOpen = false)} />
{/snippet}

<div class="stor-refined health-page">
    <PageHeader title="Health log" class="max-md:sr-only" tabs={phone.current ? undefined : period}>
        {#if !phone.current && !kept.loading}
            <Popover.Root bind:open={panelOpen}>
                <Popover.Trigger class="health-figure" data-testid="health-figure">
                    {#if figure}{figure.label} <b>{figure.value}</b> kcal{:else}Set a goal{/if}<IconChevronDown class="h-[18px] w-[18px]" />
                </Popover.Trigger>
                <Popover.Portal>
                    <Popover.Content side="bottom" align="end" sideOffset={6} collisionPadding={12} class="health-figure-panel" aria-label="Budget and goal">{@render panel()}</Popover.Content>
                </Popover.Portal>
            </Popover.Root>
        {/if}
    </PageHeader>

    <section class="health-sheet" aria-label="Log">
        <LogLine
            bind:this={line}
            {today}
            {now}
            sources={data.sources}
            {slots}
            entries={range?.entries ?? []}
            left={goalKcal > 0 ? budget.left : null}
            weight={data.weight}
            usual={data.usual}
            docked={phone.current}
            onSaved={(date) => void showDay(date)}
        />
        <div class="rows" bind:this={list}>
            {#if range}
                <LogLedger
                    {rows}
                    {today}
                    budget={budget.budget}
                    body={data.sources.body}
                    onToggle={toggle}
                    onAddTo={(date) => line?.focus(date)}
                    onWeigh={() => (weighing = true)}
                    onAgain={(entry) => void line?.addEntries([entry], { date: today, time: appClock.now().toTimeString().slice(0, 5) })}
                />
                {#if range.days.length === 0 && complete}
                    <p class="health-empty">Type what you ate above, as you would say it. Days line up here{data.sources.body ? ", with your weight beside them" : ""}.</p>
                {/if}
                {#if !complete}<div bind:this={sentinel} class="more"><DataPlaceholder rows={3} label="Loading earlier days" /></div>{/if}
            {:else}
                <div class="more"><DataPlaceholder rows={10} label="Loading the log" /></div>
            {/if}
        </div>
    </section>
</div>

{#if phone.current && !kept.loading}
    <PhoneGlance label={figure?.label ?? "Goal"} value={figure?.value ?? "Set"} unit={figure ? "kcal" : ""} title="Budget and goal">{@render panel()}</PhoneGlance>
{/if}

<CommandDrawer show={weighing} title="Weigh in" onClose={() => (weighing = false)}>
    {#if weighing}<WeighIn date={today} onSaved={() => (weighing = false)} />{/if}
</CommandDrawer>

<style>
    .rows { min-width: 0; padding: 0 6px 24px; }
    .rows :global(:is([data-month], [data-from], [data-day])) { scroll-margin-top: 120px; }
    .more { padding: 12px; }
    @media (min-width: 768px) { .rows { padding: 0 8px 24px; } }
    @media (min-width: 1024px) {
        .rows { min-height: 0; flex: 1; overflow-x: hidden; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--stor-border-strong) transparent; }
        .rows :global(:is([data-month], [data-from], [data-day])) { scroll-margin-top: 0; }
    }
    /* Room for the line and its chips, which float over the end of the list. */
    @media (max-width: 767px) { .rows { padding-bottom: 132px; } }
</style>
