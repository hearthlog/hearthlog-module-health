<script lang="ts">
    import { formatNumber } from "@hearthlog/sdk/format";
    import type { KalFood } from "../../api/kal.js";
    import { calculateNutritionForQuantity } from "../../calories/food-logic.js";
    import type { LibraryColumn, LibraryFood, LibrarySort } from "../../data/log.js";
    import { dayWord, weekdayDate, daysBetween, shortDate } from "../../health/format.js";
    import { libraryPortion } from "../../health/food-portion.js";

    /**
     * The library as a table: each food in the portion it is usually eaten in, or
     * in 100 g to compare. A search goes on into the catalogue below it.
     */
    let { foods, selected, per100, sort, today, catalogue, searching, failed, adding, onSelect, onSort, onAdd }: {
        foods: readonly LibraryFood[];
        selected: string | null;
        per100: boolean;
        sort: LibrarySort;
        today: string;
        /** Catalogue foods the search found that are not in the library; null when it is not searched. */
        catalogue: readonly KalFood[] | null;
        searching: boolean;
        failed: boolean;
        /** The catalogue food being added. */
        adding: string | null;
        onSelect: (food: LibraryFood) => void;
        onSort: (sort: LibrarySort) => void;
        onAdd: (food: KalFood) => void;
    } = $props();

    const COLUMNS: { id: LibraryColumn; label: string; number: boolean }[] = [
        { id: "calories", label: "kcal", number: true }, { id: "protein", label: "Protein", number: true }, { id: "carbs", label: "Carbs", number: true },
        { id: "fat", label: "Fat", number: true }, { id: "uses", label: "Eaten", number: true }, { id: "last", label: "Last", number: false },
    ];
    /** A new column starts the way it is asked for: names from A, everything else from the most. */
    const pick = (column: LibraryColumn) => onSort({ column, desc: sort.column === column ? !sort.desc : column !== "name" });
    const order = (column: LibraryColumn) => (sort.column !== column ? undefined : sort.desc ? "descending" : "ascending");
    const grams = (value: number | null) => (value === null ? "–" : formatNumber(Math.round(value)));
    function last(date: string | null): string {
        if (!date) return "";
        if (daysBetween(date, today) < 2) return dayWord(date, today).replace(/^./, (letter) => letter.toUpperCase());
        return daysBetween(date, today) < 300 ? weekdayDate(date) : shortDate(date, today);
    }
    function step(event: KeyboardEvent): void {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const row = (event.currentTarget as HTMLElement).closest("tr");
        const next = (event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling)?.querySelector<HTMLButtonElement>("button.name");
        if (!next) return;
        event.preventDefault();
        next.focus();
        next.click();
    }
</script>

{#snippet heading(column: LibraryColumn, label: string, number: boolean, wide: string)}
    <th scope="col" class="{number ? 'num' : ''} {wide}" aria-sort={order(column)}><button type="button" class:on={sort.column === column} onclick={() => pick(column)}>{label}{#if sort.column === column}<span aria-hidden="true">{sort.desc ? "↓" : "↑"}</span>{/if}</button></th>
{/snippet}

{#if foods.length > 0}
<table data-testid="food-table">
    <thead><tr>
        {@render heading("name", "Food", false, "food")}
        <th scope="col" class="portion">{per100 ? "Amount" : "Usual portion"}</th>
        {#each COLUMNS as column (column.id)}{@render heading(column.id, column.label, column.number, column.id)}{/each}
    </tr></thead>
    <tbody>
        {#each foods as food (food.id)}
            {@const usual = libraryPortion(food)}
            {@const values = calculateNutritionForQuantity(food, per100 ? 100 : usual.grams)}
            <tr class:selected={food.id === selected} data-panel-origin={food.id} data-motion-trigger onclick={() => onSelect(food)}>
                <th scope="row"><button type="button" class="name" aria-current={food.id === selected ? "true" : undefined} onkeydown={step}>{food.name}{#if food.brand}{" "}<span>{food.brand}</span>{/if}</button><small>{usual.text}{#if food.uses > 0}, eaten {food.uses}×{/if}</small></th>
                <td class="portion">{per100 ? "100 g" : usual.text}</td>
                <td class="num calories">{grams(values.calories)}{" "}<i>kcal</i></td>
                <td class="num protein">{grams(values.proteinG)}</td>
                <td class="num carbs">{grams(values.carbsG)}</td>
                <td class="num fat">{grams(values.fatG)}</td>
                <td class="num uses">{food.uses > 0 ? `${formatNumber(food.uses)}×` : ""}</td>
                <td class="last">{last(food.lastDate)}</td>
            </tr>
        {/each}
    </tbody>
</table>
{/if}
{#if catalogue}
    <h2>In the Kalorické tabulky catalogue, per 100 g</h2>
    {#if searching}<p role="status">Searching…</p>
    {:else if failed}<p>The catalogue cannot be reached right now.</p>
    {:else if catalogue.length === 0}<p>Nothing more there.</p>{/if}
    <table class="catalogue" aria-label="Foods in the catalogue" class:waiting={searching}>
        <tbody>
            {#each catalogue as food (food.guid)}
                <tr>
                    <th scope="row" class="food"><span class="name">{food.name}{#if food.brand}{" "}<span>{food.brand}</span>{/if}</span><small>100 g</small></th>
                    <td class="portion">100 g</td>
                    <td class="num calories">{grams(food.energyKcal)}{" "}<i>kcal</i></td>
                    <td class="num protein">{grams(food.proteinG)}</td>
                    <td class="num carbs">{grams(food.carbsG)}</td>
                    <td class="num fat">{grams(food.fatG)}</td>
                    <td class="add" colspan="2"><button type="button" disabled={adding !== null || food.energyKcal === null} onclick={() => onAdd(food)} aria-label="Add {food.name}">{food.energyKcal === null ? "No energy given" : adding === food.guid ? "Adding…" : "Add"}</button></td>
                </tr>
            {/each}
        </tbody>
    </table>
{/if}

<style>
    table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: 13.5px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    thead th { position: sticky; z-index: 2; top: 0; height: 34px; padding: 0 12px; background: var(--stor-surface); font-size: 12px; font-weight: 450; color: var(--stor-muted-text); text-align: left; }
    thead button { display: inline-flex; min-height: 28px; align-items: center; gap: 4px; border-radius: 6px; }
    thead button:hover, thead .on { color: var(--stor-ink); }
    thead button:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }
    .num { text-align: right; }
    thead .num button { flex-direction: row-reverse; }
    .food { width: 29%; } .portion { width: 15%; } thead .last { width: 14%; } .add { width: 24%; }
    tbody :is(th, td) { height: 42px; overflow: hidden; padding: 0 12px; box-shadow: inset 0 1px 0 var(--stor-hairline); text-overflow: ellipsis; white-space: nowrap; color: var(--stor-muted-text); }
    tbody th { font-weight: 600; text-align: left; }
    tbody :is(.calories, .uses) { color: var(--stor-ink); }
    tbody .calories { font-weight: 650; }
    .name { display: block; max-width: 100%; overflow: hidden; font-weight: 600; text-align: left; text-overflow: ellipsis; color: var(--stor-ink); }
    .name span { font-weight: 400; color: var(--stor-muted-text); }
    button.name:focus-visible { outline: none; text-decoration: underline; text-underline-offset: 3px; }
    small { display: none; }
    i { display: none; font-style: normal; }
    table:not(.catalogue) tbody tr { cursor: default; }
    table:not(.catalogue) tbody tr:hover { background: var(--stor-surface-hover); }
    table tbody tr.selected, table:not(.catalogue) tbody tr.selected:hover { background: var(--health-shade); clip-path: inset(0 round 10px); }
    tr.selected > *, .selected + tr > * { box-shadow: none; }
    h2 { margin: 26px 12px 8px; font-size: 13.5px; font-weight: 600; color: var(--stor-ink); }
    p { padding: 0 12px 10px; font-size: 13.5px; color: var(--stor-muted-text); }
    .waiting { opacity: .5; }
    .add { text-align: right; }
    .add button { height: 32px; padding: 0 12px; border-radius: 9px; font-size: 13px; font-weight: 600; color: var(--stor-accent-text); }
    .add button:hover:not(:disabled) { background: var(--stor-accent-soft); }
    .add button:disabled { font-weight: 400; color: var(--stor-muted-text); }
    .add button:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: -2px; }
    @container (max-width: 660px) { :is(.carbs, .fat) { display: none; } .food { width: 34%; } }
    @media (max-width: 767px) {
        thead, .portion, .protein, .carbs, .fat, .uses, .last { display: none; }
        .food { width: auto; }
        i { display: inline; font-size: 13px; font-weight: 400; color: var(--stor-muted-text); }
        tbody :is(th, td) { height: 58px; padding: 0 8px; }
        tbody .calories { width: 92px; font-size: 15px; }
        .name { font-size: 15px; }
        small { display: block; overflow: hidden; font-size: 13px; font-weight: 400; text-overflow: ellipsis; }
        .add { width: 84px; }
        .add button { height: 44px; }
        h2 { margin-inline: 8px; }
        p { padding-inline: 8px; }
    }
</style>
