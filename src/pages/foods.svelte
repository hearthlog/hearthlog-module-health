<script lang="ts">
    import { tick } from "svelte";
    import { MediaQuery } from "svelte/reactivity";
    import { page } from "$app/state";
    import { goto } from "$app/navigation";
    import { executeLocalCommand, queryDatabase, type FoodItem } from "@hearthlog/sdk/data";
    import { keepPageData, notify, providePageResource, refreshPageData, tenant } from "@hearthlog/sdk/runtime";
    import { Button, CommandDrawer, CommandOnly, DataPlaceholder, MobilePageAction, PageDataStatus, PageHeader } from "@hearthlog/sdk/ui";
    import { formatNumber } from "@hearthlog/sdk/format";
    import IconBarcode from "~icons/mdi/barcode-scan";
    import IconClose from "~icons/mdi/close";
    import IconPlus from "~icons/mdi/plus";
    import IconSearch from "~icons/mdi/magnify";
    import { KAL_SEARCH_DELAY_MS, KAL_SEARCH_MIN_LENGTH, searchKalFoods, type KalEanLookupResponse, type KalFood } from "../api/kal.js";
    import { KAL_SOURCE_PROVIDER, loadMissingImportedServings } from "../calories/external-food.js";
    import FoodBarcodeScanner from "../components/calories/FoodBarcodeScanner.svelte";
    import FoodPanel from "../components/foods/FoodPanel.svelte";
    import FoodRows from "../components/foods/FoodRows.svelte";
    import NewFood from "../components/foods/NewFood.svelte";
    import { LIBRARY_COLUMNS, LIBRARY_GROUPS, type LibraryCounts, type LibraryFood, type LibraryGroup, type LibrarySort } from "../data/log.js";
    import { importFoodEvent } from "../health/entries.js";
    import { prepareCatalogFood } from "../health/catalog.js";
    import { updateFoodEvent } from "../health/food-write.js";
    import type { FoodsPageData } from "./foods.js";

    /** Foods: what you eat, most eaten first, with one food open beside the list. */
    let { data: routeData } = $props();
    const resource = $derived(routeData.pageResource);
    const kept = keepPageData<FoodsPageData>(() => resource);
    providePageResource(() => kept.display);
    const data = $derived(kept.data);
    const phone = new MediaQuery("max-width: 767px");
    /** Room for the open food beside the table; below it, it opens over the list. */
    const beside = new MediaQuery("min-width: 1160px");

    // ------------------------------------------------------------------ what is listed, kept in the address

    const FIRST: LibrarySort = { column: "uses", desc: true };
    const BATCH = 60;
    function fromAddress(params: Pick<URLSearchParams, "get">): { search: string; group: LibraryGroup; sort: LibrarySort; per100: boolean } {
        const [column, way] = (params.get("sort") ?? "").split("-");
        return {
            search: params.get("q") ?? "",
            group: LIBRARY_GROUPS.find((group) => group === params.get("show")) ?? "all",
            sort: { column: LIBRARY_COLUMNS.find((name) => name === column) ?? FIRST.column, desc: way !== "asc" },
            per100: params.get("per") === "100g",
        };
    }
    let view = $state(fromAddress(page.url.searchParams));
    let limit = $state(BATCH);
    function set(changes: Partial<typeof view>, history: "push" | "replace" = "push"): void {
        view = { ...view, ...changes };
        limit = BATCH;
        // Another search or group opens its own first food.
        if (changes.search !== undefined || changes.group) selectedId = null;
        const url = new URL(window.location.href);
        const put = (key: string, value: string | null) => { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); };
        put("q", view.search.trim() || null);
        put("show", view.group === "all" ? null : view.group);
        put("sort", view.sort.column === FIRST.column && view.sort.desc ? null : `${view.sort.column}-${view.sort.desc ? "desc" : "asc"}`);
        put("per", view.per100 ? "100g" : null);
        void goto(url, { shallow: true, replace: history === "replace", state: page.state });
    }

    let foods = $state.raw<LibraryFood[]>([]);
    let counts = $state.raw<LibraryCounts | null>(null);
    let selectedId = $state<string | null>(null);
    /** The open food when the list does not hold it, as after adding one. */
    let other = $state.raw<FoodItem | null>(null);
    $effect(() => {
        void kept.revision;
        if (kept.loading) return;
        const options = { ...$state.snapshot(view), today: data.today, limit };
        const wanted = selectedId;
        let live = true;
        void queryDatabase(async ({ healthLog, calories }) => {
            const [list, totals] = await Promise.all([healthLog.getLibrary(options), healthLog.getLibraryCounts(options.search, options.today)]);
            const outside = wanted && !list.some((food) => food.id === wanted) ? await calories.getFoodItemsByIds([wanted]) : [];
            return { list, totals, outside };
        }).then(({ list, totals, outside }) => {
            if (!live) return;
            foods = list;
            counts = totals;
            other = outside[0] ?? null;
        }).catch(() => { if (live) notify.error("The foods could not be read. Try again."); });
        return () => { live = false; };
    });
    const chosen = $derived(selectedId ? foods.find((food) => food.id === selectedId) ?? (other?.id === selectedId ? other : null) : null);
    const open = $derived(chosen ?? (beside.current ? foods[0] ?? null : null));
    const GROUPS = $derived<{ id: LibraryGroup; label: string }[]>([
        { id: "all", label: "All" }, { id: "month", label: "This month" }, { id: "once", label: "Eaten once" }, { id: "never", label: "Never" },
        ...(counts?.favorite || view.group === "favorite" ? [{ id: "favorite" as const, label: "Favorites" }] : []),
    ]);
    const matching = $derived(counts?.[view.group] ?? 0);
    const empty = $derived(!kept.loading && data.foodItems.length === 0 && counts?.all === 0 && !view.search.trim());

    // Foods taken from the catalogue before it told their portions get them when they are opened.
    $effect(() => {
        const food = open;
        if (!food) return;
        void loadMissingImportedServings(food).then(async (update) => {
            if (!update) return;
            const { id, ...changes } = update;
            await executeLocalCommand(updateFoodEvent(id, changes));
            await refreshPageData("app:foods");
        }).catch((error) => console.error("Failed to load a food's portions:", error));
    });

    // ------------------------------------------------------------------ the catalogue

    let catalogue = $state.raw<KalFood[]>([]);
    let searching = $state(false);
    let failed = $state(false);
    let adding = $state<string | null>(null);
    const asked = $derived(view.search.trim().length >= KAL_SEARCH_MIN_LENGTH ? view.search.trim() : "");
    $effect(() => {
        const query = asked;
        failed = false;
        if (!query) { catalogue = []; searching = false; return; }
        searching = true;
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            void searchKalFoods(query, { signal: controller.signal }).then((result) => {
                catalogue = result.items;
                searching = false;
            }).catch(() => {
                if (controller.signal.aborted) return;
                catalogue = [];
                failed = true;
                searching = false;
            });
        }, KAL_SEARCH_DELAY_MS);
        return () => { window.clearTimeout(timer); controller.abort(); };
    });
    const owned = $derived(new Set(data.foodItems.filter((food) => food.source_provider === KAL_SOURCE_PROVIDER).map((food) => food.source_id)));
    const offered = $derived(asked ? catalogue.filter((food) => !owned.has(food.guid)) : null);

    async function add(food: KalFood, barcode?: Parameters<typeof prepareCatalogFood>[1]): Promise<void> {
        if (adding) return;
        adding = food.guid;
        try {
            const { food: item, imported } = await prepareCatalogFood(food, barcode);
            if (imported) {
                await executeLocalCommand(importFoodEvent(imported));
                await refreshPageData("app:foods");
            }
            selectedId = item.id;
        } catch (error) {
            console.error("Failed to add a catalogue food:", error);
            notify.error("The food could not be added. Try again.");
        } finally {
            adding = null;
        }
    }

    // ------------------------------------------------------------------ scanning and adding

    let scanning = $state(false);
    let creating = $state<{ ean: string; name: string } | null>(null);
    let searchField = $state<HTMLInputElement>();
    async function scanned(result: KalEanLookupResponse): Promise<void> {
        await add(result.food, { ean: result.ean, eanConfidence: result.confidence });
        scanning = false;
    }
    const create = (ean = "") => (creating = { ean, name: ean ? "" : foods.length === 0 ? view.search.trim() : "" });
</script>

<svelte:window onpopstate={() => (view = fromAddress(new URL(window.location.href).searchParams))} />
<svelte:head><title>Foods | {tenant.title}</title></svelte:head>

<PageDataStatus {resource} />

{#snippet detail(food: FoodItem, titled: boolean)}
    <FoodPanel {food} {titled} today={data.today} revision={kept.revision} onGone={() => (selectedId = null)} onSelect={(id) => (selectedId = id)} />
{/snippet}

<div class="stor-refined health-page">
    <PageHeader title="Foods" class="max-md:sr-only">
        {#if !phone.current}
            <CommandOnly>
                <Button variant="secondary" onclick={() => (scanning = true)}><IconBarcode class="h-5 w-5" />Scan</Button>
                <Button variant="secondary" onclick={() => create()}><IconPlus class="h-5 w-5" />Add food</Button>
            </CommandOnly>
        {/if}
    </PageHeader>

    <section class="health-sheet" aria-label="Foods">
        {#if kept.loading || (!counts && !empty)}
            <div class="pad"><DataPlaceholder rows={10} label="Loading foods" /></div>
        {:else}
            <div class="tools">
                <label class="find">
                    <IconSearch class="h-5 w-5" /><span class="sr-only">Search your foods and the catalogue</span>
                    <input bind:this={searchField} type="text" enterkeyhint="search" autocomplete="off" placeholder="Search your foods and the catalogue" value={view.search} oninput={(event) => set({ search: event.currentTarget.value }, "replace")} onkeydown={(event) => { if (event.key === "Escape" && view.search) { event.stopPropagation(); set({ search: "" }, "replace"); } }} />
                    {#if view.search}<button type="button" aria-label="Clear the search" onclick={() => { set({ search: "" }, "replace"); searchField?.focus(); }}><IconClose class="h-[18px] w-[18px]" /></button>{/if}
                </label>
                <div class="seg groups" role="group" aria-label="Which foods">
                    {#each GROUPS as group (group.id)}
                        <button type="button" aria-pressed={view.group === group.id} onclick={() => set({ group: group.id })}>{group.label} <small>{formatNumber(counts?.[group.id] ?? 0)}</small></button>
                    {/each}
                </div>
                <div class="seg values" role="group" aria-label="Values for">
                    <button type="button" aria-pressed={!view.per100} onclick={() => set({ per100: false })}>Usual portion</button>
                    <button type="button" aria-pressed={view.per100} onclick={() => set({ per100: true })}>100 g</button>
                </div>
            </div>
            <div class="body" class:beside={beside.current && open !== null}>
                <div class="list">
                    {#if empty}
                        <p class="health-empty">No foods yet. They gather here as you log them, or you can search the catalogue and add your own.</p>
                    {:else}
                        {#if foods.length === 0}<p class="none">{view.search.trim() ? "None of your foods match." : view.group === "never" ? "Every food here has been eaten." : "Nothing here yet."}</p>{/if}
                        {#if foods.length > 0 || offered}
                            <FoodRows {foods} selected={beside.current ? open?.id ?? null : null} per100={view.per100} sort={view.sort} today={data.today} catalogue={offered} {searching} {failed} {adding}
                                onSelect={(food) => (selectedId = food.id)} onSort={(sort) => set({ sort })} onAdd={(food) => void add(food)} />
                        {/if}
                        {#if matching > foods.length && foods.length > 0}<button type="button" class="more" onclick={() => (limit += BATCH * 2)}>Show {formatNumber(Math.min(BATCH * 2, matching - foods.length))} more</button>{/if}
                    {/if}
                </div>
                {#if beside.current && open}<aside aria-label={open.name}>{@render detail(open, false)}</aside>{/if}
            </div>
        {/if}
    </section>
</div>

<CommandDrawer show={!beside.current && chosen !== null} title={chosen?.name ?? "Food"} onClose={() => (selectedId = null)}>
    {#if chosen}{@render detail(chosen, true)}{/if}
</CommandDrawer>

<CommandDrawer show={creating !== null} title="New food" onClose={() => (creating = null)}>
    {#if creating}<NewFood {...creating} onSaved={(id) => { creating = null; selectedId = id; }} />{/if}
</CommandDrawer>

<CommandDrawer show={scanning} title="Scan a barcode" onClose={() => (scanning = false)}>
    {#if scanning}
        <FoodBarcodeScanner
            purpose="library"
            localFoods={data.foodItems}
            onSelectLocal={(food) => { scanning = false; selectedId = food.id; }}
            onSelectExternal={scanned}
            onSearchByName={() => { scanning = false; void tick().then(() => searchField?.focus()); }}
            onManualFood={(ean) => { scanning = false; create(ean); }}
            onCancel={() => (scanning = false)}
        />
    {/if}
</CommandDrawer>

{#if phone.current}
<MobilePageAction hideWhenModalOpen isModalOpen={scanning || creating !== null || chosen !== null}>
    <div class="actions">
        <button type="button" class="health-action" onclick={() => create()}><IconPlus class="h-5 w-5" />Add food</button>
        <button type="button" class="health-action scan" aria-label="Scan a barcode" onclick={() => (scanning = true)}><IconBarcode class="h-5 w-5" /></button>
    </div>
</MobilePageAction>
{/if}

<style>
    .pad { padding: 16px; }
    .tools { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px; }
    .find { display: flex; height: 44px; min-width: 220px; flex: 1; align-items: center; gap: 10px; padding: 0 8px 0 15px; border-radius: 12px; background: var(--stor-field-fill); box-shadow: var(--stor-field-inset); color: var(--stor-muted-text); }
    .find:focus-within { box-shadow: 0 0 0 2px var(--stor-focus); }
    .find input { min-width: 0; height: 100%; flex: 1; background: none; font-size: 15px; color: var(--stor-ink); outline: none; }
    .find input::placeholder { color: var(--stor-muted-text); }
    .find button { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 8px; }
    .find button:hover { color: var(--stor-ink); }
    .seg { display: flex; gap: 2px; padding: 3px; border-radius: 12px; background: var(--stor-surface-well); }
    .seg button { height: 38px; flex: none; padding: 0 13px; border-radius: 9px; font-size: 13.5px; font-weight: 550; color: var(--stor-muted-text); white-space: nowrap; }
    .seg button:hover { color: var(--stor-ink); }
    .seg button[aria-pressed="true"] { background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); color: var(--stor-ink); }
    .seg button:focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 1px; }
    .seg small { margin-left: 2px; font-size: 12px; font-weight: 450; color: var(--stor-muted-text); font-variant-numeric: tabular-nums; }
    .body { padding: 0 8px 12px; }
    .beside { display: grid; grid-template-columns: minmax(0, 1fr) 348px; gap: 12px; align-items: start; }
    .list { min-width: 0; container-type: inline-size; }
    aside { padding: 16px 20px 18px; border-radius: 14px; background: var(--health-shade); }
    .none { padding: 14px 12px 0; font-size: 14px; color: var(--stor-muted-text); }
    .more { height: 40px; margin: 8px 4px; padding: 0 12px; border-radius: 10px; font-size: 13.5px; font-weight: 600; color: var(--stor-accent-text); }
    .more:hover { background: var(--stor-accent-soft); }
    .actions { display: flex; gap: 8px; }
    .actions .scan { width: 56px; flex: none; justify-content: center; padding: 0; }
    @media (min-width: 1024px) {
        .body { min-height: 0; flex: 1; padding-bottom: 0; }
        .body:not(.beside) { overflow-y: auto; scroll-padding-top: 34px; }
        .beside { grid-template-rows: minmax(0, 1fr); }
        .beside .list { height: 100%; overflow-y: auto; padding-bottom: 12px; scrollbar-width: thin; scrollbar-color: var(--stor-border-strong) transparent; }
        aside { max-height: calc(100% - 12px); overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--stor-border-strong) transparent; }
    }
    @media (max-width: 767px) {
        .tools { gap: 8px; }
        .find { flex-basis: 100%; }
        .find input { font-size: 16px; }
        .values { display: none; }
        .groups { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
        .seg button { height: 40px; }
        .body { padding: 0 6px 96px; }
    }
</style>
