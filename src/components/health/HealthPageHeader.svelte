<script lang="ts">
    import { PageHeader } from "@hearthlog/sdk/ui";
    import type { Snippet } from "svelte";

    type HealthSection = "day" | "body" | "trends" | "nutrition" | "activities" | "foods";

    // PageHeader draws Health's pages from the manifest section; the phone row uses their short names.
    let {
        action,
    }: {
        active?: HealthSection;
        action?: Snippet;
    } = $props();
</script>

<PageHeader title="Health" class="stor-module-header max-md:sr-only" sticky>
    {#if action}<div class="hidden shrink-0 lg:block">{@render action()}</div>{/if}
</PageHeader>
