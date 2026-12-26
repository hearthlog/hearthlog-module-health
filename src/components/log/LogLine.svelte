<script lang="ts">
    import { tick, untrack } from "svelte";
    import { SvelteMap, SvelteSet } from "svelte/reactivity";
    import { queryDatabase } from "@hearthlog/sdk/data";
    import type { CalorieEntry, FoodItem } from "@hearthlog/sdk/data";
    import { appClock, notify } from "@hearthlog/sdk/runtime";
    import { CommandDrawer, CommandOnly } from "@hearthlog/sdk/ui";
    import { formatFixed, formatNumber } from "@hearthlog/sdk/format";
    import IconBarcode from "~icons/mdi/barcode-scan";
    import IconCheck from "~icons/mdi/check";
    import IconChevronDown from "~icons/mdi/chevron-down";
    import IconPlus from "~icons/mdi/plus";
    import IconSearch from "~icons/mdi/magnify";
    import { KAL_SEARCH_DELAY_MS, KAL_SEARCH_MIN_LENGTH, searchKalFoods, type KalEanLookupResponse, type KalFood } from "../../api/kal.js";
    import { hasKnownCalories, type ExternalFoodImport } from "../../calories/external-food.js";
    import type { MealSlotView } from "../../calories/logic.js";
    import type { LogEntry } from "../../data/log.js";
    import type { HealthSources } from "../../health/day.js";
    import { prepareCatalogFood } from "../../health/catalog.js";
    import { draftFromEntry, type PortionChoice } from "../../health/entries.js";
    import { dayWord, partOfDay } from "../../health/format.js";
    import { foodOptions, lookUpTerm, measureFood, numberDraft, withAmount, type FoodOption, type TermFoods } from "../../health/line-foods.js";
    import { parseLogLine, type LinePart } from "../../health/log-line.js";
    import { dayState, estimateAfter, saveLine, type LineSave } from "../../health/log-write.js";
    import { quickCalories, quickPortion } from "../../health/quick-entry.js";
    import type { UsualFoods } from "../../pages/log.js";
    import FoodBarcodeScanner from "../calories/FoodBarcodeScanner.svelte";
    import AmountPicker from "../health/AmountPicker.svelte";
    import LineWhen from "./LineWhen.svelte";

    /**
     * The one place food and weight are typed. Several foods, a weigh-in and a
     * rough day fit in one line; each shows what it was understood as before
     * Enter saves them together, in an amount that can be changed there. The
     * food being typed shows everything it could be: the library's foods, then
     * the online catalog's. What neither knows stays in the line.
     */
    let {
        today,
        now,
        sources,
        slots,
        entries,
        left,
        weight,
        usual,
        docked = false,
        onSaved,
    }: {
        today: string;
        /** The clock, moved on by the page. */
        now: Date;
        sources: HealthSources;
        slots: MealSlotView[];
        /** The loaded log's entries, for what a day already holds. */
        entries: LogEntry[];
        /** Energy left today; null without a goal. */
        left: number | null;
        weight: { kg: number; date: string; heightCm: number | null } | null;
        /** Foods usual around now. */
        usual: UsualFoods;
        /** On phones the line sits at the thumb and its results grow upwards. */
        docked?: boolean;
        onSaved: (date: string) => void;
    } = $props();

    interface Choice {
        key: string;
        name: string;
        note: string;
        energy: string;
        online: boolean;
    }
    interface Row {
        part: LinePart;
        term: string;
        /** `ask`: new to the library, pick one. `lost`: nothing to save. `height`: a first weigh-in needs one. */
        state: "ready" | "looking" | "ask" | "lost" | "height";
        name: string;
        note: string;
        energy: string;
        protein: string;
        option: FoodOption | null;
        /** Picked for you from the catalogue, not by you. */
        guess: boolean;
        /** Everything the word could be: the library's foods first, then the catalogue's. */
        list: Choice[];
    }

    let text = $state("");
    let picked = $state.raw<{ date: string; time: string | null } | null>(null);
    let field = $state<HTMLInputElement>();
    let saving = $state(false);
    let heightCm = $state<number | null>(null);
    /** The term opened by hand, "" when closed by hand; null follows the typing. */
    let shown = $state<string | null>(null);
    const uid = $props.id();

    // Everything looked up stays for the line's life, so correcting a word costs no second search.
    const found = new SvelteMap<string, TermFoods>();
    const online = new SvelteMap<string, KalFood[] | "searching" | "offline">();
    const imports = new SvelteMap<string, { food: FoodItem; imported: ExternalFoodImport | null }>();
    /** The reading chosen for a term: an option's key, or `kal:<guid>`. */
    const choices = new SvelteMap<string, string>();
    /** Terms whose reading was picked for the user. */
    const guesses = new SvelteSet<string>();
    /** Amounts set by hand. They hold for the reading and the typed amount they were set on. */
    const amounts = new SvelteMap<string, { on: string; amount: number; choice: PortionChoice }>();

    const clockOf = (at: Date) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    const keyOf = (term: string) => term.trim().toLocaleLowerCase();
    const line = $derived(parseLogLine(text, today));
    const own = $derived(line.date === null ? picked : null);
    const date = $derived(line.date ?? own?.date ?? today);
    const time = $derived(own?.time ?? (date === today ? clockOf(now) : "12:00"));
    const typing = $derived(line.parts.length > 0);
    const terms = $derived([...new Set(line.parts.flatMap((part) => (part.kind === "food" && part.entry.term ? [keyOf(part.entry.term)] : [])))]);

    // ------------------------------------------------------------------ the day it goes to

    let otherDay = $state.raw<{ date: string; entries: CalorieEntry[] } | null>(null);
    const dayEntries = $derived(otherDay?.date === date ? otherDay.entries : entries.filter((entry) => String(entry.logged_at).startsWith(date)));
    const day = $derived(dayState(dayEntries));

    // The log on screen may not reach a day typed or picked here.
    $effect(() => {
        const wanted = date;
        void entries;
        if (wanted === today) return;
        let current = true;
        void queryDatabase((repositories) => repositories.calories.getCalorieEntriesForDate(wanted))
            .then((rows) => { if (current) otherDay = { date: wanted, entries: rows }; })
            .catch(() => {});
        return () => { current = false; };
    });

    // ------------------------------------------------------------------ looking foods up

    const running = new Map<string, Promise<void>>();

    function lookUp(term: string): Promise<void> {
        if (found.has(term)) return Promise.resolve();
        const search = running.get(term) ?? lookUpTerm(term)
            .then((result) => { found.set(term, result); })
            .catch((error) => { console.error("Food lookup failed:", error); found.set(term, { foods: [], named: [], lasts: [] }); })
            .finally(() => running.delete(term));
        running.set(term, search);
        return search;
    }

    $effect(() => {
        const missing = terms.filter((term) => !found.has(term));
        if (missing.length === 0) return;
        const timer = setTimeout(() => missing.forEach((term) => void lookUp(term)), 80);
        return () => clearTimeout(timer);
    });

    async function searchOnline(term: string): Promise<void> {
        online.set(term, "searching");
        try {
            const items = (await searchKalFoods(term, { limit: 8 })).items.filter(hasKnownCalories).slice(0, 5);
            online.set(term, items);
            // The best match is chosen to begin with, unless the library has an answer.
            const known = rows.find((row) => row.term === term);
            if (items.length > 0 && !choices.has(term) && known && !known.option) {
                guesses.add(term);
                await choose(term, `kal:${items[0].guid}`);
            }
        } catch {
            online.set(term, "offline");
        }
    }

    /** The user's own pick, unlike the first guess. */
    function pick(term: string, key: string): void {
        guesses.delete(term);
        shown = term;
        void choose(term, key);
    }

    const preparing = new Map<string, ReturnType<typeof prepareCatalogFood>>();
    async function choose(term: string, key: string): Promise<void> {
        choices.set(term, key);
        if (!key.startsWith("kal:")) return;
        const guid = key.slice(4);
        const results = online.get(term);
        const item = Array.isArray(results) ? results.find((food) => food.guid === guid) : undefined;
        if (!item || imports.has(guid)) return;
        const loading = preparing.get(guid) ?? prepareCatalogFood(item).finally(() => preparing.delete(guid));
        preparing.set(guid, loading);
        try {
            imports.set(guid, await loading);
        } catch {
            if (choices.get(term) === key) choices.delete(term);
            notify.error("The food could not be loaded. Try again.");
        }
    }

    // ------------------------------------------------------------------ what was understood

    const energyOf = (value: number) => formatNumber(Math.round(value));
    const grams = (value: number) => (value > 0 ? `${formatNumber(Math.round(value))} g` : "–");

    function readFood(part: LinePart & { kind: "food" }): Row {
        const { entry } = part;
        const term = keyOf(entry.term);
        const base: Row = { part, term, state: "looking", name: entry.term || part.text, note: "", energy: "", protein: "", option: null, guess: false, list: [] };
        if (!term) {
            const plain = quickCalories(entry);
            return plain
                ? { ...base, state: "ready", name: "Something", note: "Only the energy. Type a name with it to find it again", energy: energyOf(plain.calories), protein: "–", option: { key: "number", draft: numberDraft(plain.name, plain.calories), imported: null, sure: true, measured: null } }
                : { ...base, state: "lost", note: "Of what? Type the food with it." };
        }
        const matches = found.get(term);
        if (!matches) return base;
        const typedOn = `${entry.amount ?? ""} ${entry.unit ?? ""}`;
        const byHand = (option: FoodOption): FoodOption => {
            const set = amounts.get(term);
            return set?.on === `${option.key} ${typedOn}` ? withAmount(option, set.amount, set.choice) : option;
        };
        const options = foodOptions(entry, matches).map(byHand);
        const results = online.get(term);
        const items = Array.isArray(results) ? results : [];
        const choice = choices.get(term) ?? "";
        const portion = quickPortion(entry);

        const drafts = new Map(options.map((option) => [option.key, option]));
        for (const item of items) {
            const key = `kal:${item.guid}`;
            const ready = imports.get(item.guid);
            if (ready) drafts.set(key, byHand({ key, ...measureFood(ready.food, entry, undefined), imported: ready.imported, sure: true }));
        }
        const option = drafts.get(choice) ?? (choice.startsWith("kal:") ? null : options.find((candidate) => candidate.sure)) ?? null;
        const uses = new Map(matches.foods.map((food) => [`food:${food.id}`, food.uses]));
        const eaten = (key: string) => (uses.get(key) ? `eaten ${formatNumber(uses.get(key) ?? 0)}×` : "");
        const list: Choice[] = [
            ...options.map((candidate): Choice => ({
                key: candidate.key,
                name: candidate.draft.name,
                note: candidate.key === "number" ? "as typed, only the energy" : [candidate.draft.portionLabel || "only the energy", eaten(candidate.key)].filter(Boolean).join(", "),
                energy: `${energyOf(candidate.draft.calories)} kcal`,
                online: false,
            })),
            ...items.map((item): Choice => {
                const ready = drafts.get(`kal:${item.guid}`);
                const weighed = portion.kind === "grams" ? portion.grams : null;
                return {
                    key: `kal:${item.guid}`,
                    name: item.name,
                    note: [item.brand, ready?.draft.portionLabel ?? `${formatNumber(weighed ?? 100)} g`].filter(Boolean).join(", "),
                    energy: `${energyOf(ready ? ready.draft.calories : ((item.energyKcal ?? 0) * (weighed ?? 100)) / 100)} kcal`,
                    online: true,
                };
            }),
        ];
        if (option) {
            const { draft } = option;
            const guess = guesses.has(term) && option.key === choice;
            const brand = option.measured?.food.brand ?? "";
            return {
                ...base, state: "ready", name: draft.name, option, list, guess,
                note: guess ? ["Best guess", brand].filter(Boolean).join(", ") : option.measured ? brand : draft.portionLabel || "Only the energy",
                energy: energyOf(draft.calories), protein: option.measured || draft.proteinG > 0 ? grams(draft.proteinG) : "–",
            };
        }
        if (choice.startsWith("kal:")) return { ...base, list, name: items.find((item) => `kal:${item.guid}` === choice)?.name ?? base.name, note: "Loading its portions" };
        if (list.length > 0) return { ...base, state: "ask", list, note: "Which one is it?" };
        const example = `“${entry.term} 400”`;
        if (results === "offline") return { ...base, state: "lost", note: `The food catalogue can’t be reached. Add a number, like ${example}, and it is logged.` };
        if (Array.isArray(results)) return { ...base, state: "lost", note: `No match. Add a number, like ${example}, and it is logged.` };
        if (term.length < KAL_SEARCH_MIN_LENGTH) return { ...base, state: "lost", note: "Keep typing" };
        return { ...base, note: "Looking in the food catalogue" };
    }

    function readPart(part: LinePart): Row {
        const base: Row = { part, term: "", state: "lost", name: part.text, note: "", energy: "", protein: "", option: null, guess: false, list: [] };
        if (part.kind === "food") return readFood(part);
        if (part.kind === "unclear") return { ...base, note: `Weight or energy? Type “${part.text} kg” or “${part.text} kcal”.` };
        if (part.kind === "rough") return { ...base, state: "ready", name: `${sentence(dayWord(date, today))} was about ${formatNumber(part.calories)}` };
        if (!sources.body) return { ...base, note: "Weight isn’t switched on in this log." };
        const change = weight && weight.date < date ? part.kg - weight.kg : null;
        return {
            ...base,
            state: weight?.heightCm || heightCm ? "ready" : "height",
            name: `Weight ${formatFixed(part.kg, 1)} kg`,
            note: change === null || !weight ? (weight ? `${formatFixed(weight.kg, 1)} kg ${onDay(weight.date)}` : "Your first weigh-in")
                : Math.abs(change) < 0.05 ? `Same as ${onDay(weight.date)}`
                : `${formatFixed(change, 1, { signed: true })} kg since ${dayWord(weight.date, today)}${Math.abs(change) >= 5 ? ". Is that right?" : ""}`,
        };
    }

    const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
    const onDay = (value: string) => {
        const word = dayWord(value, today);
        return word === "today" || word === "yesterday" ? word : `on ${word}`;
    };

    const rows: Row[] = $derived(line.parts.map(readPart));

    /** The food whose readings are listed: the last one typed, until another is opened. */
    const openTerm = $derived(shown ?? rows.at(-1)?.term ?? "");
    const listed = (row: Row) => row.term !== "" && (row.state === "ask" || (row.term === openTerm && (row.list.length > 0 || row.option !== null)));
    const searchable = (row: Row) => row.term.length >= KAL_SEARCH_MIN_LENGTH && !online.has(row.term);
    function setAmount(row: Row, amount: number, choice: PortionChoice): void {
        if (!row.option || row.part.kind !== "food") return;
        const { entry } = row.part;
        amounts.set(row.term, { on: `${row.option.key} ${entry.amount ?? ""} ${entry.unit ?? ""}`, amount, choice });
    }

    // Words the library cannot place are searched for online by themselves, once typing pauses.
    // A known food asks first: every search costs the catalogue's daily reads.
    const wanted = $derived(rows.filter((row) => searchable(row) && found.has(row.term) && !row.option).map((row) => row.term).join("\n"));
    $effect(() => {
        const list = wanted ? wanted.split("\n") : [];
        if (list.length === 0) return;
        const timer = setTimeout(() => untrack(() => list.forEach((term) => void searchOnline(term))), KAL_SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    });
    const foods = $derived(rows.flatMap((row) => (row.option ? [row.option] : [])));
    const energy = $derived(foods.reduce((total, option) => total + option.draft.calories, 0));
    const rough = $derived(line.parts.findLast((part) => part.kind === "rough")?.calories ?? null);
    /** What the estimate entry would come to; zero says the list already explains the day. */
    const rest = $derived(estimateAfter(day, energy, rough));
    const roughWorks = $derived(rough !== null && rest > 0);
    const kg = $derived(sources.body ? line.parts.findLast((part) => part.kind === "weight")?.kg ?? null : null);
    const height = $derived(weight?.heightCm ?? heightCm);
    const weighs = $derived(kg !== null && height !== null && height > 0);
    const canAdd = $derived(foods.length > 0 || roughWorks || weighs);

    const summary = $derived.by(() => {
        if (foods.length > 0) return `${formatNumber(energy)} kcal`;
        if (roughWorks && rough !== null) return `~${formatNumber(rough)} kcal`;
        return kg !== null ? `${formatFixed(kg, 1)} kg` : "Nothing to add yet";
    });
    const outcome = $derived.by(() => {
        const word = dayWord(date, today);
        if (rough !== null && !roughWorks) return `${formatNumber(day.listed + energy)} is already listed for ${word}`;
        if (rough !== null) return foods.length > 0 ? `and ${formatNumber(rest)} not listed, for ${word}` : `for ${word}, ${day.listed > 0 ? `${formatNumber(day.listed)} of it listed` : "none of it listed"}`;
        if (foods.length === 0) return "";
        if (day.estimate && rest > 0) return `inside the ~${formatNumber(day.listed + Math.round(Number(day.estimate.calories)))} you gave ${word}`;
        if (date === today && left !== null) return left - energy >= 0 ? `leaves ${formatNumber(left - energy)} for today` : `${formatNumber(energy - left)} over today’s budget`;
        return `makes ${word} ${formatNumber(day.listed + energy)}`;
    });
    const button = $derived(foods.length > 1 ? `Add ${foods.length}` : foods.length === 0 && weighs && !roughWorks ? "Save weight" : "Add");

    // ------------------------------------------------------------------ saving

    async function save(what: Omit<LineSave, "date" | "time">, at: { date: string; time: string }): Promise<void> {
        const state = dayState(await queryDatabase((repositories) => repositories.calories.getCalorieEntriesForDate(at.date)));
        await saveLine({ ...what, ...at }, state, slots);
        found.clear();
        choices.clear();
        guesses.clear();
        amounts.clear();
        shown = null;
        onSaved(at.date);
    }

    /** Now by the clock, not by the page's last tick. */
    const whenNow = () => ({ date, time: own?.time ?? (date === today ? clockOf(appClock.now()) : "12:00") });

    async function submit(): Promise<void> {
        if (saving || !typing) return;
        saving = true;
        try {
            // Enter can come before the last word was looked up.
            await Promise.all(terms.map(lookUp));
            await Promise.allSettled(preparing.values());
            await tick();
            if (!canAdd) return;
            const waiting = rows.filter((row) => (row.part.kind === "food" ? !row.option : row.part.kind === "rough" ? !roughWorks : row.part.kind === "weight" ? !weighs : true)).map((row) => row.part.text);
            const dayTyped = line.date ? `${text.trim().split(/\s+/)[0]} ` : "";
            await save({
                foods: foods.map((option) => ({ draft: option.draft, imported: option.imported })),
                rough: roughWorks ? rough : null,
                weight: kg !== null && height ? { kg, heightCm: height } : null,
            }, whenNow());
            // What could not be read stays, so nothing typed is lost.
            text = waiting.length > 0 ? `${dayTyped}${waiting.join(", ")}` : "";
        } catch (error) {
            console.error("Failed to save the line:", error);
            notify.error("Nothing was saved. What you typed is still here.");
        } finally {
            saving = false;
        }
    }

    /** Logs earlier entries again, on the line's day or a given one. */
    export async function addEntries(earlier: CalorieEntry[], at = whenNow()): Promise<void> {
        if (saving) return;
        saving = true;
        try {
            await save({ foods: earlier.map((entry) => ({ draft: draftFromEntry(entry), imported: null })), rough: null, weight: null }, at);
        } catch (error) {
            console.error("Failed to log again:", error);
            notify.error("Nothing was saved. Try again.");
        } finally {
            saving = false;
        }
    }

    /** Puts the cursor in the line, for a day when one is given. */
    export function focus(day?: string): void {
        if (day !== undefined) picked = day === today ? null : { date: day, time: null };
        field?.focus();
    }

    /** The arrows move through the open list; past its end they go on into the catalogue. */
    function cycle(step: 1 | -1): boolean {
        const row = rows.findLast((candidate) => candidate.term === openTerm && listed(candidate)) ?? rows.findLast(listed);
        if (!row) return false;
        const at = row.list.findIndex((choice) => choice.key === (choices.get(row.term) ?? row.option?.key));
        if (step === 1 && at === row.list.length - 1 && searchable(row)) {
            shown = row.term;
            void searchOnline(row.term);
        } else if (row.list.length > 1) pick(row.term, row.list[at === -1 && step === -1 ? row.list.length - 1 : (at + step + row.list.length) % row.list.length].key);
        return true;
    }

    function keydown(event: KeyboardEvent): void {
        if (event.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); void submit(); }
        else if (event.key === "Escape") {
            event.stopPropagation();
            if (shown) shown = null;
            else if (text) text = "";
            else if (picked) picked = null;
            else field?.blur();
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && cycle(event.key === "ArrowDown" ? 1 : -1)) event.preventDefault();
    }

    // ------------------------------------------------------------------ usual foods

    const minute = $derived(Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)));
    let elsewhere = $state.raw<UsualFoods | null>(null);
    $effect(() => {
        if (!own) { elsewhere = null; return; }
        const at = { date: own.date, minute };
        void entries;
        let current = true;
        void queryDatabase(async ({ healthLog }) => {
            const [usualFoods, like] = await Promise.all([healthLog.getUsualAt(at.date, at.minute), healthLog.getSittingLike(at.date, at.minute)]);
            return { foods: usualFoods, like };
        }).then((result) => { if (current) elsewhere = result; }).catch(() => {});
        return () => { current = false; };
    });
    const offered = $derived(elsewhere ?? usual);
    const likeDay = $derived(offered.like[0] ? String(offered.like[0].logged_at).slice(0, 10) : "");
    const short = (name: string) => name.split(/[,(]/)[0].trim();

    // ------------------------------------------------------------------ barcode

    let scanning = $state(false);
    let scanFoods = $state.raw<FoodItem[]>([]);

    async function openScanner(): Promise<void> {
        scanning = true;
        scanFoods = await queryDatabase((repositories) => repositories.calories.getFoodItems()).catch(() => []);
    }

    /** A scanned food goes into the line by name, where an amount can follow it. */
    async function useScanned(food: FoodItem, imported: ExternalFoodImport | null): Promise<void> {
        const words = food.name.replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim() || "food";
        const term = keyOf(words);
        const lasts = imported ? [] : await queryDatabase((repositories) => repositories.calories.getLastEntriesForFoods([food.id])).catch(() => []);
        if (imported) {
            // An import is saved with its first entry, so it is not a library food yet.
            const guid = imported.sourceId;
            imports.set(guid, { food, imported });
            online.set(term, [{ slug: imported.sourceSlug, guid, name: imported.name, brand: imported.brand, energyKcal: imported.caloriesPer100g, proteinG: imported.proteinPer100g, carbsG: imported.carbsPer100g, fatG: imported.fatPer100g, fiberG: null }]);
            found.set(term, { foods: [], named: [], lasts: [] });
            choices.set(term, `kal:${guid}`);
        } else {
            found.set(term, { foods: [{ ...food, uses: 1, closeness: 0 }], named: [], lasts });
            choices.set(term, `food:${food.id}`);
        }
        text = text.trim() ? `${text.trim().replace(/[,;]$/, "")}, ${words}` : words;
        scanning = false;
        await tick();
        field?.focus();
    }

    async function scannedOnline(result: KalEanLookupResponse): Promise<void> {
        try {
            const { food, imported } = await prepareCatalogFood(result.food, { ean: result.ean, eanConfidence: result.confidence });
            await useScanned(food, imported);
        } catch {
            notify.error("The food could not be loaded. Try again.");
        }
    }

    // ------------------------------------------------------------------ phones

    /** How much of the window the on-screen keyboard covers. */
    let keyboard = $state(0);
    $effect(() => {
        const viewport = window.visualViewport;
        if (!docked || !viewport) return;
        const measure = () => (keyboard = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
        measure();
        viewport.addEventListener("resize", measure);
        viewport.addEventListener("scroll", measure);
        return () => {
            viewport.removeEventListener("resize", measure);
            viewport.removeEventListener("scroll", measure);
            keyboard = 0;
        };
    });
</script>

{#snippet results()}
    <div class="under" id="{uid}-results">
        <div class="found">
            {#each rows as row, index (index)}
                {@const isRough = row.part.kind === "rough"}
                {@const done = row.state === "ready" && !row.guess && (!isRough || roughWorks)}
                {@const open = listed(row)}
                <div class="ur" class:open>
                    <span class="mark" class:ok={done} aria-hidden="true">{#if done}<IconCheck class="h-5 w-5" />{:else}<IconSearch class="h-5 w-5" />{/if}</span>
                    <span class="name" class:wide={!row.option?.measured}><b>{row.name}</b>
                        <span class="note">{#if isRough}{day.listed + energy > 0 ? `${formatNumber(day.listed + energy)} listed, the rest as an estimate` : "An estimate for the whole day"}{:else}{row.note}{/if}</span>
                    </span>
                    {#if row.option?.measured}
                        <span class="much"><AmountPicker {...row.option.measured} onChange={(amount, choice) => setAmount(row, amount, choice)} onDone={() => field?.focus()} /></span>
                    {/if}
                    {#if row.state === "height"}
                        <label class="height">Your height, once <input class="stor-field-control" type="number" inputmode="numeric" min="100" max="250" placeholder="cm" onchange={(event) => (heightCm = Number(event.currentTarget.value) || null)} /> cm</label>
                    {:else}
                        <span class="n quiet p">{isRough ? "–" : row.protein}</span>
                        <span class="n k"><b>{isRough ? formatNumber(rest) : row.energy}</b></span>
                    {/if}
                    {#if row.option && row.term}
                        <button type="button" class="turn" class:up={open} aria-expanded={open} aria-label="Other matches for {row.term}" title="Other matches" onclick={() => { shown = open ? "" : row.term; }}><IconChevronDown class="h-5 w-5" /></button>
                    {/if}
                    {#if open}
                        {@const from = online.get(row.term)}
                        {@const catalogued = row.list.some((choice) => choice.online)}
                        <div class="opts" role="radiogroup" aria-label="Which {row.term}">
                            {#each row.list as choice, at (choice.key)}
                                {@const on = choice.key === (choices.get(row.term) ?? row.option?.key)}
                                {#if catalogued && (at === 0 || choice.online !== row.list[at - 1].online)}<p class="from">{choice.online ? "In the food catalogue" : "Yours"}</p>{/if}
                                <button type="button" class="opt" class:on role="radio" aria-checked={on} onclick={() => { pick(row.term, choice.key); if (!docked) field?.focus(); }}>
                                    <i></i><span class="on-name">{choice.name}{" "}<small>{choice.note}</small></span><span class="quiet">{choice.energy}</span>
                                </button>
                            {/each}
                            {#if from === "searching"}<p class="from" role="status">Looking in the food catalogue</p>
                            {:else if from === "offline"}<p class="from">The food catalogue can’t be reached. <button type="button" class="link" onclick={() => void searchOnline(row.term)}>Try again</button></p>
                            {:else if from && !catalogued}<p class="from">Nothing more in the food catalogue.</p>
                            {:else if searchable(row) && row.option}<button type="button" class="opt more" onclick={() => { shown = row.term; void searchOnline(row.term); if (!docked) field?.focus(); }}><IconSearch class="h-[18px] w-[18px]" /><span>Look in the food catalogue too</span></button>{/if}
                        </div>
                    {/if}
                </div>
            {/each}
        </div>
        <div class="uf">
            <p role="status"><b>{summary}</b> <span>{outcome}</span></p>
            <button type="button" class="cta" disabled={!canAdd || saving} onclick={() => void submit()}>{button}<kbd aria-hidden="true">⏎</kbd></button>
        </div>
    </div>
{/snippet}

{#snippet chips()}
    <div class="usuals">
        <span class="lead">Usual {partOfDay(minute)}</span>
        {#if offered.like.length > 1}
            <button type="button" class="chip" disabled={saving} onclick={() => void addEntries(offered.like)}>
                Like {dayWord(likeDay, date)} <small>{docked ? energyOf(offered.like.reduce((sum, entry) => sum + Number(entry.calories), 0)) : offered.like.map((entry) => short(entry.name).toLocaleLowerCase()).join(", ")}</small>
            </button>
        {/if}
        {#each offered.foods as entry (entry.id)}
            <button type="button" class="chip" disabled={saving} title="{energyOf(Number(entry.calories))} kcal" onclick={() => void addEntries([entry])}>
                {short(entry.name)} <small>{docked ? energyOf(Number(entry.calories)) : entry.portion_label || `${energyOf(Number(entry.calories))} kcal`}</small>
            </button>
        {/each}
    </div>
{/snippet}

<CommandOnly>
    <div class={["entry", docked && "docked health-dock"]} style:--keyboard="{keyboard}px">
        <div class="line" class:on={typing}>
            <IconPlus class="plus h-5 w-5" />
            <label class="sr-only" for="{uid}-line">Log food or weight</label>
            <input
                bind:this={field}
                bind:value={text}
                oninput={() => (shown = null)}
                id="{uid}-line"
                data-testid="health-line"
                type="text"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint="done"
                aria-describedby={typing ? `${uid}-results` : undefined}
                placeholder={docked ? (sources.body ? "Food, kcal or weight" : "Food or kcal") : `What did you eat? “2 rohlíky, šunka 30”, “canteen 650”${sources.body ? ", or “82,1” for weight" : ""}`}
                onkeydown={keydown}
            />
            {#if !docked || date !== today || typing}
                <LineWhen {date} {time} {today} typed={line.date !== null} onPick={(day, at) => (picked = { date: day, time: at })} onNow={() => (picked = null)} />
            {/if}
            <button type="button" class="ic" aria-label="Scan a barcode" onclick={() => void openScanner()}><IconBarcode class="h-5 w-5" /></button>
            {#if !docked}<kbd class="key" aria-hidden="true">F</kbd>{/if}
        </div>
        {#if !typing || !docked}{@render chips()}{/if}
        {#if typing}{@render results()}{/if}
    </div>
</CommandOnly>

<CommandDrawer show={scanning} title="Scan a barcode" onClose={() => (scanning = false)}>
    {#if scanning}
        <FoodBarcodeScanner
            purpose="log"
            localFoods={scanFoods}
            onSelectLocal={(food) => useScanned(food, null)}
            onSelectExternal={scannedOnline}
            onSearchByName={() => { scanning = false; void tick().then(() => field?.focus()); }}
            onManualFood={() => { scanning = false; void tick().then(() => field?.focus()); }}
            onCancel={() => (scanning = false)}
        />
    {/if}
</CommandDrawer>

<style>
    .entry { position: relative; z-index: 5; display: flex; flex-direction: column; padding: 8px 8px 0; }
    .line { display: flex; align-items: center; gap: 10px; height: 48px; padding: 0 8px 0 14px; border-radius: 12px; background: var(--stor-field-fill); box-shadow: var(--stor-field-inset), inset 0 -1.5px 0 var(--stor-field-line); }
    .line :global(.plus) { flex: none; color: var(--stor-muted-text); }
    .line input { flex: 1; min-width: 0; height: 48px; border: 0; background: transparent; font-size: 15.5px; color: var(--stor-ink); outline: none; }
    .line input::placeholder { color: var(--stor-muted-text); opacity: 1; text-overflow: ellipsis; }
    .line.on, .line:has(input:focus) { background: var(--stor-surface); box-shadow: inset 0 -2px 0 var(--stor-action), 0 0 0 3px var(--stor-accent-soft); }
    .ic { display: grid; width: 36px; height: 36px; flex: none; place-items: center; border-radius: 9px; color: var(--stor-muted-text); }
    .ic:hover { background: color-mix(in srgb, var(--stor-ink) 6%, transparent); color: var(--stor-ink); }
    .key { display: inline-flex; height: 20px; align-items: center; margin-right: 4px; padding: 0 6px; border-radius: 5px; background: color-mix(in srgb, var(--stor-ink) 6%, transparent); font-family: inherit; font-size: 11px; font-weight: 600; color: var(--stor-muted-text); }
    :is(.ic, .chip, .opt, .link, .cta, .turn):focus-visible { outline: 2px solid var(--stor-focus); outline-offset: 2px; }

    .usuals { display: flex; align-items: center; gap: 6px; height: 48px; padding: 0 6px; overflow: hidden; mask-image: linear-gradient(90deg, #000 calc(100% - 40px), transparent); }
    .lead { flex: none; margin-right: 6px; font-size: 12.5px; color: var(--stor-muted-text); }
    .chip { display: inline-flex; height: 32px; flex: none; align-items: center; gap: 6px; padding: 0 11px; border-radius: 9px; background: var(--stor-surface-muted); font-size: 13px; font-weight: 550; color: var(--stor-ink); white-space: nowrap; }
    .chip:hover { background: var(--stor-surface-well); }
    .chip small { font-size: 12px; font-weight: 450; color: var(--stor-muted-text); font-variant-numeric: tabular-nums; }

    .under { position: absolute; left: 8px; right: 8px; top: 62px; z-index: 20; padding: 6px; border-radius: 16px; background: var(--stor-surface-overlay); box-shadow: var(--stor-elevation-3); font-size: 14px; color: var(--stor-ink); font-variant-numeric: tabular-nums; }
    .found { max-height: min(56vh, 560px); overflow-y: auto; }
    .ur { display: grid; grid-template-columns: 24px minmax(0, 1fr) 236px 64px 64px 32px; align-items: center; gap: 0 12px; min-height: 44px; padding: 0 12px; border-radius: 10px; }
    .ur + .ur.open, .ur.open + .ur { margin-top: 4px; }
    .ur.open { padding-block: 6px 8px; background: var(--stor-surface-muted); }
    .mark { color: var(--stor-accent-text); }
    .mark.ok { color: var(--stor-positive); }
    .name { display: flex; min-width: 0; align-items: baseline; gap: 10px; }
    .name.wide { grid-column: 2 / 4; }
    .name .note { min-width: 0; flex: 0 1 auto; }
    .much { min-width: 0; }
    .turn { display: grid; width: 32px; height: 32px; place-items: center; border-radius: 8px; color: var(--stor-muted-text); }
    .turn:hover { background: color-mix(in srgb, var(--stor-ink) 6%, transparent); color: var(--stor-ink); }
    .turn :global(svg) { transition: transform .15s; }
    .turn.up :global(svg) { transform: rotate(180deg); }
    .name b { overflow: hidden; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .note, .quiet { color: var(--stor-muted-text); }
    .n { text-align: right; }
    .n b { font-weight: 600; }
    .link { margin: -4px 0 -4px 8px; padding: 4px 6px; border-radius: 6px; font-size: 13px; font-weight: 550; color: var(--stor-accent-text); }
    .link:hover { background: var(--stor-accent-soft); }
    .height { display: flex; grid-column: 4 / 7; align-items: center; justify-content: end; gap: 8px; font-size: 13px; white-space: nowrap; }
    .height input { width: 76px; height: 34px; padding: 0 10px; font-size: 14px; }
    .opts { display: flex; grid-column: 2 / 7; flex-direction: column; gap: 2px; margin: 6px 0 0 -8px; }
    .opt { display: grid; min-height: 34px; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 0 10px 0 8px; border-radius: 8px; font-size: 13.5px; text-align: left; }
    .opt:hover { background: var(--stor-surface-well); }
    .opt.on { background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); font-weight: 600; }
    .opt .quiet { font-weight: 450; }
    .opt i { width: 14px; height: 14px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--stor-field-line); }
    .opt.on i { box-shadow: inset 0 0 0 4.5px var(--stor-action); }
    .on-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .on-name small { margin-left: 8px; font-size: 12.5px; font-weight: 450; color: var(--stor-muted-text); }
    .from { padding: 6px 10px 2px 8px; font-size: 12.5px; color: var(--stor-muted-text); }
    .more { grid-template-columns: 18px 1fr; font-weight: 550; color: var(--stor-accent-text); }
    .uf { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 8px 4px 12px; font-size: 13.5px; }
    .uf b { font-weight: 650; }
    .uf p span { margin-left: 8px; color: var(--stor-muted-text); }
    .cta { display: inline-flex; height: 36px; flex: none; align-items: center; gap: 8px; padding: 0 14px; border-radius: 10px; background: var(--stor-action); font-size: 14px; font-weight: 600; color: var(--stor-action-text, #fff); white-space: nowrap; }
    .cta:hover { background: var(--stor-action-hover); }
    .cta:disabled { opacity: .5; }
    .cta kbd { padding: 2px 6px; border-radius: 5px; background: color-mix(in srgb, currentColor 18%, transparent); font-family: inherit; font-size: 11px; }

    @media (max-width: 1023px) {
        /* The page scrolls here, not the list, so the line stays in reach. */
        .entry:not(.docked) { position: sticky; top: 0; z-index: 12; border-radius: inherit; background: var(--stor-surface); }
        .name { flex-direction: column; align-items: stretch; gap: 0; padding-block: 6px; }
        .note { font-size: 13px; }
        .chip { height: 40px; }
        .usuals { height: 56px; overflow-x: auto; scrollbar-width: none; }
    }

    .docked {
        position: fixed; z-index: 45; right: 0; left: 0; flex-direction: column-reverse; gap: 8px; padding: 24px 12px 0; pointer-events: none;
        bottom: max(calc(var(--stor-mobile-bottom-inset) + var(--stor-mobile-nav-height) + 8px), calc(var(--keyboard) + 8px));
        background: linear-gradient(180deg, transparent, var(--stor-surface) 28px);
    }
    /* The fade reaches down behind the module bar, so no row shows between the two. */
    .docked::after { position: absolute; top: 100%; right: 0; left: 0; height: 120px; background: var(--stor-surface); content: ""; z-index: -1; }
    .docked > :global(*) { pointer-events: auto; }
    .docked .line { height: 52px; padding: 0 6px 0 16px; border-radius: 18px; background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-3); }
    .docked .line:is(.on, :has(input:focus)) { box-shadow: var(--stor-elevation-3), 0 0 0 2px var(--stor-action); }
    .docked .line :global(.plus) { color: var(--stor-accent-text); }
    .docked .line input { height: 52px; font-size: 16px; }
    .docked .ic { width: 44px; height: 44px; border-radius: 14px; }
    .docked .usuals { height: 44px; margin: 0 -12px; padding: 0 12px; }
    .docked .lead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .docked .chip { height: 44px; padding: 0 14px; border-radius: 14px; background: var(--stor-surface-raised); box-shadow: var(--stor-elevation-2); }
    .docked .under { position: static; border-radius: 18px; }
    .docked .found { max-height: 42dvh; }
    .docked .ur { grid-template-columns: 20px minmax(0, 1fr) auto 40px; gap: 0 8px; min-height: 48px; padding-inline: 8px; }
    .docked .p, .docked .cta kbd { display: none; }
    .docked .name.wide { grid-column: 2; }
    .docked .much { grid-column: 2 / 5; grid-row: 2; justify-self: start; margin: 2px 0 6px; }
    .docked .k { grid-column: 3; }
    .docked .turn { width: 44px; height: 44px; grid-column: 4; }
    .docked .height { grid-column: 2 / 5; justify-content: start; padding-bottom: 8px; }
    .docked .height input { height: 44px; font-size: 16px; }
    .docked .opts { grid-column: 1 / 5; margin-left: 0; }
    .docked .opt { min-height: 44px; }
    .docked .cta { height: 44px; padding: 0 18px; border-radius: 13px; }
    .docked .uf p { min-width: 0; }
    .docked .uf p span { display: block; margin-left: 0; font-size: 13px; }
</style>
