<script lang="ts">
    import type { CalorieEntry } from "@hearthlog/sdk/data";
    import { formatFixed, formatNumber } from "@hearthlog/sdk/format";
    import IconChevronDown from "~icons/mdi/chevron-down";
    import { ROW_HEIGHTS, rowHeight, weightThread, type LogRow } from "../../health/log-rows.js";
    import { dayWord, monthTitle, shortDate, weekdayDate, weekdayName } from "../../health/format.js";
    import EntryRow from "./EntryRow.svelte";

    /**
     * Everything eaten and weighed, newest first. Today is listed, a past day is
     * one line until opened, and days without food fold into one row. The weight
     * runs down the right edge, which is why every row's height is known.
     */
    let { rows, today, budget, body, onToggle, onAddTo, onWeigh, onAgain }: {
        rows: LogRow[];
        today: string;
        /** Today's budget; zero without a goal. */
        budget: number;
        body: boolean;
        onToggle: (key: string) => void;
        onAddTo: (date: string) => void;
        onWeigh: () => void;
        onAgain: (entry: CalorieEntry) => void;
    } = $props();

    let width = $state(0);
    const layout = $derived(width === 0 ? (window.innerWidth < 768 ? "phone" : "wide") : width < 600 ? "phone" : width < 900 ? "mid" : "wide");
    const phone = $derived(layout === "phone");
    const heights = $derived(phone ? ROW_HEIGHTS.phone : ROW_HEIGHTS.wide);
    const threadWidth = $derived(phone ? 44 : layout === "mid" ? 88 : 128);
    const thread = $derived(weightThread(rows, heights, threadWidth, phone ? 7 : 14));
    const ring = (x: number, y: number, r: number) => `M${(x - r).toFixed(1)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    const current = $derived(thread.points.find((point) => point.now));

    const kcal = (value: number) => formatNumber(Math.round(value));
    const kg = (value: number) => formatFixed(value, 1);
    /** The budget is a fixed mark at 93 px, so a day over it simply runs past. */
    const barWidth = (eaten: number, of: number) => (of > 0 ? Math.min(140, (eaten / of) * 93) : 0);

    type DayRow = LogRow & { kind: "today" | "day" };
    const about = (row: DayRow) => (row.day && row.day.estimate > 0 ? "~" : "");
    function protein(row: DayRow): string {
        if (!row.day) return "";
        const grams = Math.round(row.day.proteinG);
        if (row.day.energyOnly > 0) return grams > 0 ? `${formatNumber(grams)}+ g` : "–";
        return `${formatNumber(grams)} g`;
    }
    function monthText(row: LogRow & { kind: "month" }): string {
        const parts: string[] = [];
        if (row.days > 0) {
            if (!phone) parts.push(row.days === 1 ? "1 day logged" : `${row.days} days logged`);
            parts.push(`${kcal(row.averageCalories)}${phone ? "" : " kcal"}${row.days > 1 || phone ? " a day" : ""}`);
        }
        if (row.weightFrom !== null && row.weightTo !== null) parts.push(`${kg(row.weightFrom)} → ${kg(row.weightTo)} kg`);
        return parts.join(" · ");
    }
    function gapText(row: LogRow & { kind: "gap" }): string {
        const weighed = row.weighIns.length === 0 ? "" : row.weighIns.length === 1 ? ", weighed once" : `, weighed ${row.weighIns.length} times`;
        if (row.short) return `Nothing eaten logged${weighed}`;
        return phone ? `${row.days} days without food${weighed}` : `Nothing eaten logged for ${row.days} days${weighed}`;
    }
</script>

<div class={["ledger", layout]} bind:clientWidth={width} style:min-height="{thread.height}px">
    {#each rows as row, index (row.key)}
        {#if row.kind === "month"}
            <div class="g m" data-month={row.month}>
                <div class="mt"><h2>{phone && row.month.slice(0, 4) === today.slice(0, 4) ? monthTitle(row.month).split(" ")[0] : row.title}</h2><span>{monthText(row)}</span></div>
                {#if index === 0 && !phone}
                    <span class="n">kcal</span><span class="n">protein</span>
                    <span class="l">{budget > 0 ? `of ${formatNumber(budget)}` : ""}</span><span></span>
                    <span class="n">{body && thread.points.length > 0 ? "kg" : ""}</span>
                {/if}
            </div>
        {:else if row.kind === "today"}
            {#if phone}
                <div class="pband" data-day={row.date}>
                    <span class="bl"><b>Today</b>{#if row.weight !== null}<span>weighed {kg(row.weight)}</span>{:else if body}<button type="button" class="weigh" onclick={onWeigh}>Weigh in</button>{/if}</span>
                    <span class="n k">{row.day ? about(row) + kcal(row.day.calories) : ""}</span>
                </div>
            {:else}
                <div class="g band" data-day={row.date} data-panel-origin="today">
                    <div class="bl"><b>Today</b><span>{weekdayDate(row.date)}</span></div>
                    {#if row.day}
                        <span class="n k">{about(row)}{kcal(row.day.calories)}</span>
                        <span class="n">{protein(row)}</span>
                    {:else}<span class="nothing">Nothing yet</span>{/if}
                    <span class="bar" class:none={budget === 0}><i style:width="{barWidth(row.day?.calories ?? 0, budget)}px"></i></span>
                    {#if row.weight !== null}<span class="w">{kg(row.weight)}</span>
                    {:else if body}<button type="button" class="weigh wide" aria-keyshortcuts="W" onclick={onWeigh}>Weigh in</button>{/if}
                </div>
            {/if}
        {:else if row.kind === "entry"}
            <EntryRow entry={row.entry} time={row.time} date={row.date} {today} {phone} {onAgain} />
        {:else if row.kind === "day"}
            {@const rough = !!row.day && row.day.estimate > 0}
            <div class={phone ? "pd" : "g d"} class:open={row.open} class:rough data-day={row.date}>
                <button type="button" class="toggle" aria-expanded={row.open} aria-label="{weekdayDate(row.date)}, {about(row)}{kcal(row.day?.calories ?? 0)} kcal{row.weight !== null ? `, ${kg(row.weight)} kg` : ""}" onclick={() => onToggle(row.key)}></button>
                <span class="date"><b>{Number(row.date.slice(8))}</b><span>{weekdayName(row.date)}</span></span>
                {#if phone}
                    <span class="two">
                        <span class="su">{#if row.open}<button type="button" class="add" onclick={() => onAddTo(row.date)}>Add to {dayWord(row.date, today)}</button>{:else}{row.summary}{/if}</span>
                        <span class="s2">{about(row)}{kcal(row.day?.calories ?? 0)} kcal{row.weight !== null ? ` · ${kg(row.weight)} kg` : ""}</span>
                    </span>
                {:else}
                    <span class="su">{#if row.open}<button type="button" class="add" onclick={() => onAddTo(row.date)}>Add to {dayWord(row.date, today)}</button>{:else}{row.summary}{/if}</span>
                    <span class="n k">{about(row)}{kcal(row.day?.calories ?? 0)}</span>
                    <span class="n">{protein(row)}</span>
                    <span class="bar" class:none={row.budget === 0} title={row.budget > 0 ? `of ${formatNumber(row.budget)} kcal` : undefined}><i style:width="{barWidth(row.day?.calories ?? 0, row.budget)}px"></i></span>
                    <span class="w">{row.weight !== null ? kg(row.weight) : ""}</span>
                    <span class="chev"><IconChevronDown class="h-[18px] w-[18px]" /></span>
                {/if}
            </div>
        {:else if row.kind === "gap"}
            {@const foldable = row.weighIns.length > 1}
            <div class={["gap", phone ? "pgap" : "g", row.short && "short"]} data-from={row.from} data-to={row.to} style:height="{rowHeight(row, heights) - (row.short ? 0 : 8)}px">
                {#if foldable}<button type="button" class="toggle" aria-expanded={row.open} aria-label="{row.label}, show the weigh-ins" onclick={() => onToggle(row.key)}></button>{/if}
                <div class="gl"><b>{row.label}</b><span>{gapText(row)}</span></div>
                {#if !phone}
                    <span class="w">{row.weight !== null ? kg(row.weight) : ""}</span>
                    <span class="chev" class:up={row.open}>{#if foldable}<IconChevronDown class="h-[18px] w-[18px]" />{/if}</span>
                {/if}
            </div>
        {:else if row.kind === "weighIn"}
            <div class={phone ? "pw" : "g wi"} style:height="{heights.weighIn}px">
                <span class="when">{shortDate(row.date, today)}</span><span class="w">{kg(row.weight)}</span>
            </div>
        {/if}
    {/each}
    {#if body && thread.points.length > 0}
        <svg class="thread" width={threadWidth} height={thread.height} aria-hidden="true">
            <path class="dash" d={thread.dashed} /><path class="ln" d={thread.solid} />
            <path class="dots" d={thread.points.filter((point) => !point.now).map((point) => ring(point.x, point.y, 3.2)).join("")} />
            {#if current}<circle class="now" cx={current.x} cy={current.y} r="4.6" />{/if}
        </svg>
    {/if}
</div>

<style>
    .ledger {
        --log-columns: 92px 58px minmax(0, 1fr) 128px 72px 70px 172px 128px 52px 40px;
        --eaten: color-mix(in srgb, var(--stor-ink) 46%, var(--stor-surface));
        position: relative; font-size: 13.5px; color: var(--stor-ink); font-variant-numeric: tabular-nums;
    }
    .ledger.mid { --log-columns: 80px 52px minmax(0, 1fr) 104px 60px 60px 0 88px 48px 36px; }
    .mid .bar, .mid .l { visibility: hidden; overflow: hidden; }
    .g { display: grid; grid-template-columns: var(--log-columns); align-items: center; padding: 0 12px; }
    .n { text-align: right; }

    .m { height: 46px; padding-top: 6px; }
    .mt { display: flex; min-width: 0; grid-column: 1 / 5; align-items: baseline; gap: 14px; white-space: nowrap; }
    .m h2 { font-family: var(--stor-font-serif); font-size: 21px; font-weight: 500; letter-spacing: -.01em; }
    .mt span { overflow: hidden; font-size: 13px; color: var(--stor-muted-text); text-overflow: ellipsis; }
    .m .n, .m .l { font-size: 12px; color: var(--stor-muted-text); }
    .l { padding-left: 32px; }

    .band, .pband { border-radius: 10px; background: linear-gradient(90deg, color-mix(in srgb, var(--stor-now) 20%, var(--stor-surface)), color-mix(in srgb, var(--stor-now) 7%, var(--stor-surface))); color: color-mix(in srgb, var(--stor-now) 62%, var(--stor-ink)); }
    .band { height: 38px; }
    .bl { display: flex; grid-column: 1 / 5; align-items: center; gap: 10px; }
    .bl b { font-weight: 650; }
    .band :is(.n, .w) { color: var(--stor-ink); }
    .nothing { grid-column: 5 / 7; text-align: right; white-space: nowrap; }
    .weigh { position: relative; height: 28px; padding: 0 10px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--stor-health-body); }
    .weigh:hover { background: color-mix(in srgb, var(--stor-health-body) 12%, transparent); }
    .weigh.wide { grid-column: 8 / 10; justify-self: end; margin-right: -10px; }

    /* With the weigh-in panel open beside it, the band keeps the day, its food and nothing that lines up with rows below. */
    .band:global([data-stor-joined]) { --log-columns: 92px 58px minmax(0, 1fr) 0 72px 70px 0 0 0 0; }
    .band:global([data-stor-joined]) :is(.bar, .weigh) { display: none; }

    .toggle { position: absolute; inset: 0; border-radius: inherit; }
    :is(.toggle, .add, .weigh):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: -2px; }
    .d { position: relative; height: 42px; border-radius: 9px; }
    .d:hover { background: var(--stor-surface-hover); }
    .d::before, .pd::before { position: absolute; top: 0; right: 12px; left: 12px; height: 1px; background: var(--stor-hairline); content: ""; }
    :is(.m, .gap:not(.short), .band) + :is(.d, .pd)::before { display: none; }
    .date { display: flex; align-items: baseline; gap: 7px; pointer-events: none; }
    .date b { width: 22px; font-size: 17px; font-weight: 650; letter-spacing: -.01em; text-align: right; }
    .date span { font-size: 12.5px; color: var(--stor-muted-text); }
    .su { overflow: hidden; padding-right: 16px; pointer-events: none; text-overflow: ellipsis; white-space: nowrap; }
    .d .su { grid-column: 2 / 5; }
    .add { position: relative; margin-left: -9px; padding: 5px 9px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--stor-accent-text); pointer-events: auto; }
    .add:hover { background: var(--stor-accent-soft); }
    .d .n { color: var(--stor-muted-text); }
    :is(.d, .band, .pband) .k { font-weight: 650; color: var(--stor-ink); }
    .w { grid-column: 9; font-weight: 600; text-align: right; }
    .chev { display: grid; width: 32px; height: 32px; grid-column: 10; place-items: center; justify-self: end; color: var(--stor-muted-text); pointer-events: none; }
    .chev :global(svg) { transition: transform 160ms ease; }
    :is(.open .chev, .chev.up) :global(svg) { transform: rotate(180deg); }

    .bar { position: relative; display: block; width: 140px; height: 6px; margin-left: 32px; pointer-events: none; }
    .bar.none { visibility: hidden; }
    .bar::before { position: absolute; top: 0; left: 0; width: 93px; height: 6px; border-radius: 3px; background: var(--stor-surface-well); content: ""; }
    .bar::after { position: absolute; top: -3px; left: 93px; width: 1.5px; height: 12px; border-radius: 1px; background: var(--stor-field-line); content: ""; }
    .bar i { position: absolute; top: 0; left: 0; height: 6px; border-radius: 3px; background: var(--eaten); }
    .band .bar::before { background: color-mix(in srgb, var(--stor-now) 22%, var(--stor-surface)); }
    .band .bar i { background: var(--stor-now); }
    .rough .bar i { background: repeating-linear-gradient(115deg, var(--eaten) 0 2px, transparent 2px 5px); box-shadow: inset 0 0 0 1px var(--eaten); }

    .gap { position: relative; margin: 4px 0; border-radius: 9px; background: var(--health-shade); font-size: 13px; color: var(--stor-muted-text); }
    .gap.short { margin: 0; background: none; font-size: 12.5px; }
    .gl { display: flex; min-width: 0; grid-column: 1 / 8; align-items: baseline; gap: 14px; pointer-events: none; white-space: nowrap; }
    .gl b { font-weight: 600; color: var(--stor-ink); }
    .short .gl b { font-weight: 500; color: var(--stor-muted-text); }
    .gap .w, .wi .w { color: var(--stor-ink); }
    .wi { font-size: 13px; color: var(--stor-muted-text); }
    .wi .when { grid-column: 1 / 4; }

    .thread { position: absolute; top: 0; right: 104px; overflow: visible; pointer-events: none; }
    .mid .thread { right: 96px; }
    .phone .thread { right: 6px; }
    .ln { fill: none; stroke: var(--stor-health-body); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    .dash { fill: none; stroke: var(--stor-health-body); stroke-width: 1.5; stroke-dasharray: 2 5; stroke-linecap: round; opacity: .75; }
    .dots { fill: var(--stor-surface); stroke: var(--stor-health-body); stroke-width: 1.7; }
    .now { fill: var(--stor-health-body); stroke: var(--stor-surface); stroke-width: 2; }

    .phone .m { display: flex; padding: 10px 8px 0; }
    .phone .m h2 { font-size: 20px; }
    .phone .mt { gap: 10px; }
    .phone .mt span { font-size: 12.5px; }
    .pband { display: grid; height: 36px; margin: 2px 0; grid-template-columns: minmax(0, 1fr) auto 52px; align-items: center; padding: 0 8px; }
    .pband .bl { grid-column: 1; }
    .pband .weigh { height: 36px; margin-left: -4px; }
    .pd { position: relative; display: grid; height: 58px; grid-template-columns: 48px minmax(0, 1fr) 44px; align-items: center; padding: 0 8px; border-radius: 10px; }
    .pd::before { right: 8px; left: 8px; }
    .pd .date { flex-direction: column; gap: 0; line-height: 1.15; }
    .pd .date b { width: auto; text-align: left; }
    .two { display: flex; min-width: 0; flex-direction: column; pointer-events: none; }
    .two .su { padding-right: 8px; font-size: 14px; }
    .s2 { font-size: 12.5px; color: var(--stor-muted-text); }
    .pd .add { margin-block: -4px; padding-block: 6px; font-size: 14px; }
    .pgap { display: flex; align-items: center; padding: 0 52px 0 8px; }
    .pgap .gl { flex-direction: column; gap: 0; line-height: 1.35; }
    .pgap.short .gl { flex-direction: row; gap: 8px; overflow: hidden; }
    .pw { display: flex; align-items: center; gap: 12px; padding: 0 52px 0 56px; font-size: 13px; color: var(--stor-muted-text); }
    .pw .w { color: var(--stor-ink); }
</style>
