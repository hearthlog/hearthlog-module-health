<script lang="ts">
    import { queryDatabase, type CalorieEntry, type FoodItem } from "@hearthlog/sdk/data";
    import { appClock, contextualHref, notify } from "@hearthlog/sdk/runtime";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconClose from "~icons/mdi/close";
    import IconStar from "~icons/mdi/star";
    import IconStarOutline from "~icons/mdi/star-outline";
    import IconTrash from "~icons/mdi/trash-can-outline";
    import { effectiveMealSlots, toLocalDateString } from "../../calories/logic.js";
    import type { FoodMatch } from "../../data/log.js";
    import { draftFromFood, entryTime, foodPortions, lastPortion, portionText, type PortionChoice } from "../../health/entries.js";
    import { readAmount } from "../../health/entry-edit.js";
    import AmountPicker from "../health/AmountPicker.svelte";
    import { changeFood, mergeFood, removeFood, withPortion, withoutPortion, type FoodChanges } from "../../health/food-write.js";
    import { clockTime, daysBetween, dayWord, shortDate, weekdayDate } from "../../health/format.js";
    import { dayState, saveLine } from "../../health/log-write.js";

    /**
     * One food: log it the usual way, correct its values and portions in place,
     * see when it was eaten, and fold a duplicate into the food it duplicates.
     */
    let { food, today, revision, titled = false, onGone, onSelect }: {
        food: FoodItem;
        today: string;
        /** Changes when anything was written, so the history reads again. */
        revision: unknown;
        /** The name stands above already, so the fields for it come last. */
        titled?: boolean;
        /** The food left the library. */
        onGone: () => void;
        onSelect: (id: string) => void;
    } = $props();

    const SHOWN = 5;
    const id = $props.id();
    let entries = $state.raw<CalorieEntry[]>([]);
    let read = $state("");
    let whole = $state(false);
    let busy = $state(false);

    $effect(() => {
        const wanted = food.id;
        void revision;
        let live = true;
        void queryDatabase(({ healthLog }) => healthLog.getFoodEntries(wanted, 100_000)).then((rows) => {
            if (!live) return;
            entries = rows;
            read = wanted;
        }).catch(() => {});
        return () => { live = false; };
    });

    // Another food starts closed.
    let openFor = $state("");
    let open = $state<"merge" | "portion" | "remove" | null>(null);
    const opened = $derived(openFor === food.id ? open : null);
    function show(what: typeof open): void {
        openFor = food.id;
        open = opened === what ? null : what;
        target = null;
        term = "";
    }

    const known = $derived(read === food.id);
    const usual = $derived(lastPortion(food, known ? entries[0] : undefined));
    /** An amount set here, for this food until it is logged. */
    let set = $state.raw<{ id: string; amount: number; choice: PortionChoice } | null>(null);
    const portion = $derived(set?.id === food.id ? set : usual);
    const amountText = $derived(portionText(portion.amount, portion.choice));
    const draft = $derived(draftFromFood(food, portion.amount, portion.choice));
    const portions = $derived(foodPortions(food).filter((choice) => choice.label !== "g"));

    async function run(work: () => Promise<void>, failure: string): Promise<void> {
        if (busy) return;
        busy = true;
        try {
            await work();
        } catch (error) {
            console.error(failure, error);
            notify.error(`${failure}. Try again.`);
        } finally {
            busy = false;
        }
    }

    const logIt = () => run(async () => {
        const now = appClock.now();
        const day = toLocalDateString(now);
        const stored = await queryDatabase(async ({ healthLog, calories }) => {
            const [logged, slots] = await Promise.all([healthLog.getLogEntries(day, day), calories.getMealSlots()]);
            return { logged, slots };
        });
        await saveLine({ date: day, time: entryTime(day, day, now).slice(11, 16), foods: [{ draft, imported: null }], rough: null, weight: null }, dayState(stored.logged), effectiveMealSlots(stored.slots).filter((slot) => !slot.archived));
        set = null;
    }, "The food could not be logged");

    const change = (changes: FoodChanges, message: string) => run(() => changeFood(food, changes, message), "The food could not be changed");

    // ------------------------------------------------------------------ values and names

    const VALUES = $derived([
        { name: "caloriesPer100g", label: "kcal", value: Number(food.calories_per_100g) },
        { name: "proteinPer100g", label: "Protein", value: Number(food.protein_per_100g) },
        { name: "carbsPer100g", label: "Carbs", value: Number(food.carbs_per_100g) },
        { name: "fatPer100g", label: "Fat", value: Number(food.fat_per_100g) },
    ] as const);
    function commitValue(name: (typeof VALUES)[number]["name"], label: string, before: number, input: HTMLInputElement): void {
        const value = input.value.trim() === "0" ? 0 : readAmount(input.value);
        if (value === null || value < 0 || value > 950) { input.value = formatNumber(before, 1); return; }
        if (value !== before) void change({ [name]: value }, `${food.name}, ${formatNumber(value, 1)} ${name === "caloriesPer100g" ? "kcal" : `g ${label.toLowerCase()}`} in 100 g`);
    }
    function commitText(key: "name" | "brand", input: HTMLInputElement): void {
        const text = input.value.trim();
        const before = (key === "name" ? food.name : food.brand) ?? "";
        if (text === before || (key === "name" && !text)) { input.value = before; return; }
        void change({ [key]: text }, key === "name" ? `Renamed to ${text}` : text ? `${food.name} by ${text}` : `Removed the brand of ${food.name}`);
    }
    function keys(event: KeyboardEvent): void {
        const input = event.currentTarget as HTMLInputElement;
        if (event.key === "Enter") input.blur();
        if (event.key === "Escape") { input.value = input.defaultValue; event.stopPropagation(); input.blur(); }
    }

    // ------------------------------------------------------------------ portions

    /** `1 slice`, or a name that starts with its own number as it is. */
    const one = (label: string) => (/^\d/.test(label) ? label : `1 ${label}`);
    let portionName = $state("");
    let portionGrams = $state("");
    async function addPortion(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        const grams = readAmount(portionGrams);
        const label = portionName.trim();
        if (!label || label === "g" || grams === null || !(grams > 0)) return;
        await change(withPortion(food, label, grams), `${food.name}, 1 ${label} is ${formatNumber(grams)} g`);
        portionName = portionGrams = "";
        open = null;
    }

    // ------------------------------------------------------------------ merging

    let term = $state("");
    let found = $state.raw<FoodMatch[]>([]);
    let target = $state.raw<FoodMatch | null>(null);
    $effect(() => {
        if (opened !== "merge") return;
        const current = food;
        // Before anything is typed, the food's own first word finds the likely duplicates.
        const wanted = term.trim() || current.name.trim().split(/[\s,(]+/)[0];
        let live = true;
        void queryDatabase(({ healthLog }) => healthLog.matchFoods(wanted, 7)).then(({ foods }) => {
            if (live) found = foods.filter((match) => match.id !== current.id).slice(0, 6);
        }).catch(() => {});
        return () => { live = false; };
    });
    const merge = (into: FoodMatch) => run(async () => {
        await mergeFood(food, entries, into);
        onSelect(into.id);
    }, "The foods could not be merged");
    const remove = () => run(async () => {
        await removeFood(food, entries);
        onGone();
    }, "The food could not be removed");
    const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${formatNumber(count)} times`);

    function when(entry: CalorieEntry): string {
        const date = String(entry.logged_at).slice(0, 10);
        const age = daysBetween(date, today);
        const day = age < 2 && age >= 0 ? dayWord(date, today).replace(/^./, (letter) => letter.toUpperCase()) : age < 300 ? weekdayDate(date) : shortDate(date, today);
        return `${day}, ${clockTime(String(entry.logged_at))}`;
    }
</script>

{#snippet names()}
    <header>
        <input class="title" value={food.name} aria-label="Name" onkeydown={keys} onblur={(event) => commitText("name", event.currentTarget)} />
        <button type="button" class="icon star" aria-pressed={Boolean(food.favorite)} aria-label="Favorite" onclick={() => void change({ favorite: !food.favorite }, food.favorite ? `${food.name} is no longer a favorite` : `${food.name} is a favorite`)}>{#if food.favorite}<IconStar class="h-5 w-5" />{:else}<IconStarOutline class="h-5 w-5" />{/if}</button>
    </header>
    <input class="brand" value={food.brand ?? ""} placeholder="Add a brand" aria-label="Brand" onkeydown={keys} onblur={(event) => commitText("brand", event.currentTarget)} />
{/snippet}

<div class="panel" class:titled data-testid="food-panel">
    {#key food.id}
        {#if !titled}{@render names()}{/if}
        <div class="much">
            <AmountPicker {food} amount={portion.amount} choice={portion.choice} onChange={(amount, choice) => (set = { id: food.id, amount, choice })} />
            <span class="soft">{portion.choice.label === "g" ? "" : `${formatNumber(Math.round(portion.amount * portion.choice.grams))} g, `}{formatNumber(draft.calories)} kcal</span>
        </div>
        <button type="button" class="cta" disabled={busy || !known} onclick={() => void logIt()}>Log {amountText} now</button>

        <h3>In 100 g</h3>
        <div class="values">
            {#each VALUES as field (field.name)}
                <label>{field.label}<input class="stor-field-control" type="text" inputmode="decimal" value={formatNumber(field.value, 1)} onkeydown={keys} onfocus={(event) => event.currentTarget.select()} onblur={(event) => commitValue(field.name, field.label, field.value, event.currentTarget)} /></label>
            {/each}
        </div>

        <h3>Portions</h3>
        <ul>
            {#each portions as choice (choice.label)}
                <li><span>{one(choice.label)}</span><span class="soft">{formatNumber(choice.grams, 1)} g</span><button type="button" class="icon small" aria-label="Remove the portion {choice.label}" onclick={() => void change(withoutPortion(food, choice.label), `${food.name} without the portion ${choice.label}`)}><IconClose class="h-4 w-4" /></button></li>
            {/each}
        </ul>
        {#if opened === "portion"}
            <form class="portion" onsubmit={(event) => void addPortion(event)}>
                <label><span class="sr-only">Portion name</span><!-- svelte-ignore a11y_autofocus --><input class="stor-field-control" type="text" placeholder="Slice, cup…" bind:value={portionName} autofocus /></label>
                <label class="unit"><span class="sr-only">Grams</span><input class="stor-field-control" type="text" inputmode="decimal" placeholder="0" bind:value={portionGrams} />g</label>
                <button type="submit" class="plain" disabled={busy}>Add</button>
            </form>
        {:else}<button type="button" class="link" onclick={() => show("portion")}>Add a portion</button>{/if}

        <h3>{!known ? "Eaten" : entries.length === 0 ? "Not eaten yet" : `Eaten ${times(entries.length)}`}</h3>
        {#if known && entries.length > 0}
            <ul class="history">
                {#each entries.slice(0, whole ? 200 : SHOWN) as entry (entry.id)}
                    <li><a href={contextualHref(`/health?date=${String(entry.logged_at).slice(0, 10)}`)}>{when(entry)}</a><span class="soft">{entry.portion_label || (Number(entry.quantity_g) > 0 ? `${formatNumber(Number(entry.quantity_g))} g` : `${formatNumber(Number(entry.calories))} kcal`)}</span></li>
                {/each}
            </ul>
            {#if entries.length > SHOWN && !whole}<button type="button" class="link" onclick={() => (whole = true)}>Show earlier</button>{/if}
        {/if}

        {#if titled}<h3>Name and brand</h3>{@render names()}{/if}

        {#if opened === "merge"}
            <div class="ask" role="group" aria-labelledby="{id}-merge">
                <h3 id="{id}-merge">Which food is it the same as?</h3>
                <label><span class="sr-only">Find a food</span><!-- svelte-ignore a11y_autofocus --><input class="stor-field-control" type="text" placeholder="Find a food" autofocus bind:value={term} oninput={() => (target = null)} /></label>
                <div class="options">
                    {#each found as match (match.id)}
                        <button type="button" aria-pressed={target?.id === match.id} onclick={() => (target = match)}><span>{match.name}{#if match.brand}{" "}<i>{match.brand}</i>{/if}</span><span class="soft">{formatNumber(Math.round(match.calories_per_100g))} kcal</span></button>
                    {:else}<p class="soft">{term.trim() ? "No other food like that." : "Nothing has a name like it. Find the food above."}</p>{/each}
                </div>
                {#if target}<p class="soft">{entries.length === 0 ? `${food.name} leaves the library.` : `What was eaten as ${food.name} counts as ${target.name} and keeps its numbers.`}</p>{/if}
                <div class="pair"><button type="button" class="cta" disabled={!target || busy || !known} onclick={() => target && void merge(target)}>Merge</button><button type="button" class="plain" onclick={() => show(null)}>Cancel</button></div>
            </div>
        {:else if opened === "remove"}
            <div class="ask">
                <p class="soft">{entries.length === 0 ? "It leaves the library." : "It leaves the library. What you logged stays in the log."}</p>
                <div class="pair"><button type="button" class="plain bad" disabled={busy || !known} onclick={() => void remove()}>Remove {food.name}</button><button type="button" class="plain" onclick={() => show(null)}>Cancel</button></div>
            </div>
        {:else}
            <div class="pair end"><button type="button" class="plain grow" onclick={() => show("merge")}>Merge into…</button><button type="button" class="plain" aria-label="Remove {food.name}" onclick={() => show("remove")}><IconTrash class="h-5 w-5" /></button></div>
        {/if}
    {/key}
</div>

<style>
    .panel { display: flex; flex-direction: column; font-size: 13.5px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    header { display: flex; align-items: flex-start; gap: 6px; }
    .title, .brand { min-width: 0; margin: 0 -8px; padding: 0 8px; border-radius: 8px; background: none; outline: none; text-overflow: ellipsis; }
    .title { height: 34px; flex: 1; font-family: var(--stor-font-serif); font-size: 22px; font-weight: 500; }
    .brand { height: 26px; font-size: 13px; color: var(--stor-muted-text); }
    :is(.title, .brand):hover { background: var(--stor-surface-hover); }
    :is(.title, .brand):focus { background: var(--stor-surface-raised); box-shadow: 0 0 0 2px var(--stor-focus); }
    .titled .title { height: 40px; margin: 0; padding: 0; font-family: inherit; font-size: 16px; }
    .titled .brand { margin: 0; padding: 0; }
    .titled .much { margin-top: 0; }
    .icon { display: grid; width: 34px; height: 34px; flex: none; place-items: center; border-radius: 9px; color: var(--stor-muted-text); }
    .icon:hover { background: var(--stor-surface-hover); color: var(--stor-ink); }
    .star[aria-pressed="true"] { color: var(--stor-accent-text); }
    .small { width: 28px; height: 28px; margin-right: -6px; }
    .much { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 12px; }
    h3 { margin-top: 20px; font-size: 13px; font-weight: 600; }
    .cta { height: 40px; margin-top: 14px; padding: 0 16px; border-radius: 12px; background: var(--stor-action); font-size: 14px; font-weight: 600; color: var(--stor-action-text); }
    .cta:hover:not(:disabled) { background: var(--stor-action-hover); }
    .plain { display: inline-flex; height: 38px; align-items: center; justify-content: center; padding: 0 12px; border-radius: 11px; background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); font-weight: 600; }
    .plain:hover { background: var(--stor-surface-hover); }
    .bad { color: var(--stor-negative); }
    :is(.cta, .plain):disabled { opacity: .55; }
    :is(.cta, .plain, .icon, .link, .options button, a):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }
    .values { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
    .values label { font-size: 12px; color: var(--stor-muted-text); }
    .values input { width: 100%; height: 38px; margin-top: 5px; padding: 0 10px; font-size: 14px; }
    ul { margin-top: 4px; }
    li { display: flex; min-height: 30px; align-items: center; gap: 8px; }
    li > :first-child { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .soft { color: var(--stor-muted-text); }
    a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .link { align-self: flex-start; min-height: 30px; font-weight: 600; color: var(--stor-accent-text); }
    .link:hover { text-decoration: underline; text-underline-offset: 3px; }
    .portion { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
    .portion label { min-width: 0; flex: 1; }
    .portion .unit { display: flex; flex: 0 0 82px; align-items: center; gap: 6px; }
    .portion input, .ask input { width: 100%; height: 38px; padding: 0 10px; font-size: 14px; }
    .ask { display: flex; flex-direction: column; gap: 8px; margin-top: 18px; }
    .ask h3 { margin: 0; }
    .options { display: flex; flex-direction: column; gap: 2px; margin: 0 -8px; }
    .options button { display: flex; min-height: 36px; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 8px; border-radius: 9px; text-align: left; }
    .options button:hover { background: var(--stor-surface-hover); }
    .options button[aria-pressed="true"] { background: var(--stor-accent-soft); font-weight: 600; }
    .options span:last-child { flex: none; }
    .options i { font-style: normal; color: var(--stor-muted-text); }
    .options p { padding: 6px 8px; }
    .pair { display: flex; gap: 8px; }
    .pair .cta { height: 38px; margin: 0; }
    .end { margin-top: 18px; }
    .grow, .pair .cta, .bad { flex: 1; }
    @media (max-width: 767px) {
        .panel { font-size: 15px; }
        .title { height: 44px; font-size: 24px; }
        .brand { height: 34px; font-size: 16px; }
        .icon { width: 44px; height: 44px; }
        .small { margin-right: -12px; }
        .cta, .plain, .pair .cta { height: 48px; font-size: 16px; }
        .values input, .portion input, .ask input { height: 46px; font-size: 16px; }
        li, .link, .options button { min-height: 44px; }
    }
</style>
