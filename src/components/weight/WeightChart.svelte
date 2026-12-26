<script lang="ts">
    import { formatFixed } from "@hearthlog/sdk/format";
    import { dayNumber, monotonePath, monthStartDays, niceTicks } from "../../health/charts.js";
    import { comingDate, shortDate } from "../../health/format.js";
    import { GUESS_DAYS, type FoodStretch, type WeightAt } from "../../health/weight-chart.js";

    /**
     * Weight over time, with the stretches food was logged in shaded behind it, so
     * the two are read together. A long time without a weigh-in is dashed, and with
     * a goal the line runs on from the latest weigh-in to the day it is reached.
     */
    let { points, stretches, days, from, to, today, goal = null, arrival = null, pace = "", label }: {
        /** Weigh-ins in the range, oldest first. */
        points: readonly WeightAt[];
        stretches: readonly FoodStretch[];
        /** Days with food logged, as marks along the bottom. */
        days: readonly string[];
        from: string;
        to: string;
        today: string;
        goal?: number | null;
        arrival?: string | null;
        /** `at 0,5 kg a week`, for the goal's name. */
        pace?: string;
        /** Spoken form of the whole chart. */
        label: string;
    } = $props();

    let width = $state(0);
    const narrow = $derived(width < 600);
    const height = $derived(narrow ? 300 : 396);
    const pad = $derived({ left: narrow ? 34 : 46, right: narrow ? 12 : 24, top: 56, bottom: 46 });
    const floor = $derived(height - pad.bottom);
    const first = $derived(dayNumber(from));
    const last = $derived(dayNumber(to));
    const x = (date: string) => pad.left + ((dayNumber(date) - first) / Math.max(1, last - first)) * (width - pad.left - pad.right);

    const scale = $derived.by(() => {
        const values = [...points.map((point) => point.weight), ...(goal ? [goal] : [])];
        const [low, high] = [Math.min(...values), Math.max(...values)];
        const air = Math.max(0.4, (high - low) * 0.08);
        return { low: low - air, high: high + air };
    });
    const y = (weight: number) => pad.top + ((scale.high - weight) / (scale.high - scale.low)) * (floor - pad.top - 12);
    const ticks = $derived(niceTicks(scale.low, scale.high, 5).filter((tick) => !goal || Math.abs(y(tick) - y(goal)) > 16));
    const kg = (value: number) => `${formatFixed(value, 1)}\u00a0kg`;
    const change = (value: number) => `${formatFixed(value, 1, { signed: true })}\u00a0kg`;

    const line = $derived.by(() => {
        let solid = "";
        let dashed = "";
        let run: { x: number; y: number }[] = [];
        points.forEach((point, index) => {
            const at = { x: x(point.date), y: y(point.weight) };
            const before = points[index - 1];
            if (before && dayNumber(point.date) - dayNumber(before.date) > GUESS_DAYS) {
                const start = { x: x(before.date), y: y(before.weight) };
                const middle = (start.x + at.x) / 2;
                dashed += `M${start.x} ${start.y}C${middle} ${start.y} ${middle} ${at.y} ${at.x} ${at.y}`;
                if (run.length > 1) solid += monotonePath(run);
                run = [];
            }
            run.push(at);
        });
        if (run.length > 1) solid += monotonePath(run);
        return { solid, dashed };
    });
    const latest = $derived(points.at(-1) ?? null);
    // A crowded range would turn hollow points into noise; the line carries it.
    const dots = $derived(points.length <= (width - pad.left - pad.right) / 14);
    const meets = $derived(goal && arrival && latest ? { x: x(arrival), y: y(goal), inside: arrival <= to } : null);

    // ------------------------------------------------------------------ what each stretch says, where there is room

    const textWidth = (text: string) => text.length * (narrow ? 7.2 : 7);
    function months(stretch: FoodStretch): string {
        const span = dayNumber(stretch.to) - dayNumber(stretch.from);
        return span < 45 ? `${span} days` : `${Math.round(span / 30.4)} months`;
    }
    const shaded = $derived.by(() => {
        const visible = stretches.filter((stretch) => stretch.to >= from);
        return visible.map((stretch, index) => {
            const start = Math.max(pad.left - 8, x(stretch.from) - (stretch.logged ? 4 : 0));
            const end = x(stretch.to) + (stretch.logged ? 4 : 0);
            const moved = stretch.change === null ? "" : change(stretch.change);
            const then = moved ? `, ${moved}` : "";
            const ways = stretch.logged
                ? [`${stretch.days} days of food logged${then}`, `${stretch.days} days logged${then}`, moved]
                : [`${months(stretch)} ${stretch.days === 0 ? "without food" : `with ${stretch.days === 1 ? "1 day" : `${stretch.days} days`}`} logged${then}`, moved];
            if (stretch.change !== null) ways.push(formatFixed(stretch.change, 1, { signed: true }));
            const room = end - start - (stretch.logged ? 18 : 26);
            // The latest stretch is short while it is under way; its words go beside it.
            const beside = index === visible.length - 1 && room < textWidth(moved);
            const space = beside ? width - pad.right - end - 12 : room;
            const text = ways.find((option) => option && textWidth(option) <= space) ?? "";
            return { ...stretch, start, width: end - start, text, at: beside ? end + 12 : start + (stretch.logged ? 12 : 16) };
        });
    });

    // ------------------------------------------------------------------ the axis

    const axis = $derived.by(() => {
        const span = last - first;
        const every = Math.max(1, Math.ceil((narrow ? 46 : 64) / (((width - pad.left - pad.right) / Math.max(1, span)) * 30.4)));
        return monthStartDays(first, last).flatMap((day) => {
            const date = new Date(day * 86_400_000);
            const month = date.getUTCMonth();
            if ((every > 6 ? month !== 0 : month % every !== 0)) return [];
            const at = pad.left + ((day - first) / Math.max(1, span)) * (width - pad.left - pad.right);
            if (at > width - 30) return [];
            const name = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(date);
            return [{ at, text: month === 0 ? (narrow || every > 2 ? String(date.getUTCFullYear()) : `${name} ${date.getUTCFullYear()}`) : name }];
        });
    });

    // Hover names the weigh-in nearest the pointer.
    let picked = $state<number | null>(null);
    function track(event: PointerEvent): void {
        const box = (event.currentTarget as SVGRectElement).getBoundingClientRect();
        const at = event.clientX - box.left + pad.left;
        let best = 0;
        points.forEach((point, index) => { if (Math.abs(x(point.date) - at) < Math.abs(x(points[best].date) - at)) best = index; });
        picked = points.length > 0 ? best : null;
    }
    const tag = $derived.by(() => {
        const point = picked === null ? undefined : points[picked];
        if (!point) return null;
        const text = `${shortDate(point.date, today)} · ${kg(point.weight)}`;
        const wide = textWidth(text) + 18;
        const at = x(point.date);
        const top = y(point.weight);
        return { text, at, top, wide, left: Math.min(Math.max(at - wide / 2, pad.left), width - pad.right - wide), box: top - 38 < 40 ? top + 14 : top - 38 };
    });
    const goalText = $derived.by(() => {
        if (!arrival || !meets) return "";
        const whole = `Goal around ${comingDate(arrival, today)}`;
        const paced = pace ? `${whole}, ${pace}` : whole;
        return Math.min(meets.x + 60, width - pad.right) - textWidth(paced) > x(today) + 8 ? paced : whole;
    });
    const latestText = $derived(latest ? `${kg(latest.weight)} ${latest.date === today ? "today" : `on ${shortDate(latest.date, today)}`}` : "");
    const latestFits = $derived(latest ? x(latest.date) + 14 + textWidth(latestText) < width : false);
</script>

<div class="chart" bind:clientWidth={width} style:height="{height}px">
    {#if width > 0 && latest}
        <svg {width} {height} role="img" aria-label={label}>
            {#each shaded as stretch (stretch.from + stretch.logged)}
                {#if stretch.logged}<rect class="logged" x={stretch.start} y="8" width={stretch.width} height={floor + 8} rx="10" />{/if}
            {/each}
            {#each ticks as tick (tick)}
                <line class="grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
                <text class="end" x={pad.left - 12} y={y(tick) + 4}>{formatFixed(tick, Number.isInteger(tick) ? 0 : 1)}</text>
            {/each}
            {#if goal}
                <line class="goal" x1={pad.left} x2={width - pad.right} y1={y(goal)} y2={y(goal)} />
                <text class="end strong" x={pad.left - 12} y={y(goal) + 4}>{formatFixed(goal, Number.isInteger(goal) ? 0 : 1)}</text>
            {/if}
            {#if !narrow && last - first < 800}
                {#each days as day (day)}{#if day >= from}<line class="fed" x1={x(day)} x2={x(day)} y1={floor + 2} y2={floor + 10} />{/if}{/each}
            {/if}
            {#each axis as tick (tick.at)}<text x={tick.at} y={height - 8}>{tick.text}</text>{/each}
            {#each shaded as stretch (stretch.from + stretch.logged)}
                {#if stretch.text}<text class:strong={stretch.logged} x={stretch.at} y="32">{stretch.text}</text>{/if}
            {/each}
            {#if today >= from && today <= to}<line class="today" x1={x(today)} x2={x(today)} y1="44" y2={floor + 14} />{/if}
            <path class="dash" d="{line.dashed}{meets ? `M${x(latest.date)} ${y(latest.weight)}L${meets.x} ${meets.y}` : ''}" />
            <path class="line" d={line.solid} />
            {#if dots}{#each points as point, index (index)}{#if point !== latest}<circle class="dot" cx={x(point.date)} cy={y(point.weight)} r="3.6" />{/if}{/each}{/if}
            <circle class="now" cx={x(latest.date)} cy={y(latest.weight)} r="6" />
            {#if !narrow && latestFits && picked === null}<text class="strong" x={x(latest.date) + 14} y={y(latest.weight) - 6}>{latestText}</text>{/if}
            {#if meets?.inside && arrival}
                <circle class="dot" cx={meets.x} cy={meets.y} r="4" />
                {#if !narrow}<text class="end strong" x={Math.min(meets.x + 60, width - pad.right)} y={meets.y + 24}>{goalText}</text>{/if}
            {/if}
            {#if tag}
                <circle class="now" cx={tag.at} cy={tag.top} r="5" />
                <rect class="tag" x={tag.left} y={tag.box} width={tag.wide} height="24" rx="8" />
                <text class="tag-text" x={tag.left + tag.wide / 2} y={tag.box + 16}>{tag.text}</text>
            {/if}
            <rect class="hit" x={pad.left} y="0" width={Math.max(0, width - pad.left - pad.right)} {height} role="presentation" onpointermove={track} onpointerleave={() => (picked = null)} />
        </svg>
    {/if}
</div>

<style>
    .chart { width: 100%; }
    svg { display: block; overflow: hidden; touch-action: pan-y; }
    text { font-size: 12.5px; fill: var(--stor-muted-text); font-variant-numeric: tabular-nums; }
    .end { text-anchor: end; }
    .strong { font-weight: 600; fill: var(--stor-ink); }
    .logged { fill: var(--health-shade); }
    .grid { stroke: var(--stor-hairline); }
    .goal { stroke: var(--stor-ink); stroke-opacity: .6; stroke-width: 1.4; stroke-dasharray: 2 5; }
    .fed { stroke: color-mix(in srgb, var(--stor-ink) 42%, var(--stor-surface)); stroke-width: 2.6; }
    .today { stroke: var(--stor-now); stroke-width: 1.5; }
    .line { fill: none; stroke: var(--stor-health-body); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    .dash { fill: none; stroke: var(--stor-health-body); stroke-width: 1.5; stroke-dasharray: 2 5; stroke-linecap: round; opacity: .8; }
    .dot { fill: var(--stor-surface); stroke: var(--stor-health-body); stroke-width: 1.8; }
    .now { fill: var(--stor-health-body); stroke: var(--stor-surface); stroke-width: 2.5; }
    .tag { fill: var(--stor-ink); }
    .tag-text { font-weight: 600; text-anchor: middle; fill: var(--stor-surface); }
    .hit { fill: transparent; }
</style>
