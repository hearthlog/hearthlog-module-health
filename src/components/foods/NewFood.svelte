<script lang="ts">
    import { executeLocalCommand, type AddFoodItemEvent } from "@hearthlog/sdk/data";
    import { notify, refreshPageData } from "@hearthlog/sdk/runtime";
    import { Button, Field, Input } from "@hearthlog/sdk/ui";
    import { validateFoodItemDraft, type FoodItemDraft } from "../../calories/food-logic.js";

    /** A food of your own: a name, what 100 g holds, and the portion it comes in. */
    let { ean = "", name = "", onSaved }: { ean?: string; name?: string; onSaved: (id: string) => void } = $props();

    // svelte-ignore state_referenced_locally
    let draft = $state<FoodItemDraft>({ name, brand: "", caloriesPer100g: null, proteinPer100g: null, carbsPer100g: null, fatPer100g: null, defaultServingG: null, servingLabel: "", favorite: false });
    let errors = $state<Record<string, string>>({});
    let saving = $state(false);
    const id = $props.id();

    async function save(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (saving) return;
        const filled = { ...$state.snapshot(draft), defaultServingG: draft.defaultServingG ?? 100 };
        errors = validateFoodItemDraft(filled);
        if (Object.keys(errors).length > 0) return;
        saving = true;
        const food: AddFoodItemEvent = {
            id: crypto.randomUUID(), type: "FOOD_ITEM_ADDED", timestamp: Date.now(),
            payload: {
                id: crypto.randomUUID(), name: filled.name.trim(), brand: filled.brand.trim(),
                caloriesPer100g: Number(filled.caloriesPer100g), proteinPer100g: Number(filled.proteinPer100g ?? 0), carbsPer100g: Number(filled.carbsPer100g ?? 0), fatPer100g: Number(filled.fatPer100g ?? 0),
                defaultServingG: filled.defaultServingG, servingLabel: filled.servingLabel.trim(), favorite: false,
                sourceProvider: "manual", sourceId: "", sourceSlug: "", sourceDataVersion: "", sourceMissingNutrients: "", sourceEan: ean, sourceEanConfidence: "", sourceServingsJson: "[]",
            },
        };
        try {
            await executeLocalCommand(food);
            await refreshPageData("app:foods");
            onSaved(food.payload.id);
        } catch (error) {
            console.error("Failed to add a food:", error);
            notify.error("The food could not be added. Try again.");
        } finally {
            saving = false;
        }
    }
</script>

<form class="form" onsubmit={(event) => void save(event)} novalidate>
    {#if ean}<p class="soft">Nothing has the barcode {ean} yet. It is saved with this food, so the next scan finds it.</p>{/if}
    <Field label="Name" htmlFor="{id}-name" error={errors.name}><Input id="{id}-name" bind:value={draft.name} autofocus aria-invalid={!!errors.name} /></Field>
    <fieldset>
        <legend>In 100 g</legend>
        <div class="four">
            <label>kcal<Input type="number" inputmode="decimal" min="0" step="0.1" bind:value={draft.caloriesPer100g} aria-invalid={!!errors.caloriesPer100g} /></label>
            <label>Protein g<Input type="number" inputmode="decimal" min="0" step="0.1" bind:value={draft.proteinPer100g} /></label>
            <label>Carbs g<Input type="number" inputmode="decimal" min="0" step="0.1" bind:value={draft.carbsPer100g} /></label>
            <label>Fat g<Input type="number" inputmode="decimal" min="0" step="0.1" bind:value={draft.fatPer100g} /></label>
        </div>
        {#if errors.caloriesPer100g}<p class="bad" role="alert">{draft.caloriesPer100g === null ? "Enter the calories in 100 g." : errors.caloriesPer100g}</p>{:else if errors.proteinPer100g ?? errors.carbsPer100g ?? errors.fatPer100g}<p class="bad" role="alert">{errors.proteinPer100g ?? errors.carbsPer100g ?? errors.fatPer100g}</p>{/if}
    </fieldset>
    <fieldset>
        <legend>Portion, optional</legend>
        <div class="two">
            <label>Called<Input bind:value={draft.servingLabel} placeholder="Slice, cup…" /></label>
            <label>Grams<Input type="number" inputmode="decimal" min="0" step="0.1" bind:value={draft.defaultServingG} placeholder="100" /></label>
        </div>
        {#if errors.defaultServingG}<p class="bad" role="alert">{errors.defaultServingG}</p>{/if}
    </fieldset>
    <Field label="Brand, optional" htmlFor="{id}-brand"><Input id="{id}-brand" bind:value={draft.brand} /></Field>
    <Button type="submit" disabled={saving} class="w-full">{saving ? "Adding…" : "Add food"}</Button>
</form>

<style>
    .form { display: flex; flex-direction: column; gap: 18px; }
    .soft { font-size: 13.5px; line-height: 1.5; color: var(--stor-muted-text); }
    legend { margin-bottom: 6px; font-size: 14px; font-weight: 500; color: var(--stor-ink); }
    label { display: block; font-size: 12.5px; color: var(--stor-muted-text); }
    .four { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .two { display: grid; grid-template-columns: minmax(0, 1fr) 112px; gap: 8px; }
    .bad { margin-top: 6px; font-size: 13.5px; color: var(--stor-negative); }
</style>
