<script lang="ts">
    import { PageHeader } from "@hearthlog/sdk/ui";
    import type { Snippet } from "svelte";

    type HealthSection = "day" | "body" | "trends" | "nutrition" | "activities" | "foods";

    // PageHeader draws Health's pages from the manifest section (the phone row uses their short names). From 768px a
    // page's period switcher follows them, like Finance's month, and its actions end the row; phones keep both in the page.
    let {
        period,
        action,
    }: {
        active?: HealthSection;
        /** The day or month in view, with its arrows: `HealthPeriod`. */
        period?: Snippet;
        action?: Snippet;
    } = $props();
</script>

<PageHeader title="Health" class="max-md:sr-only" tabs={period}>
    {#if action}{@render action()}{/if}
</PageHeader>
