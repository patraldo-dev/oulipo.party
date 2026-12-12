<!-- src/routes/basta/[[variante]]/+page.svelte
     /basta and /basta/<variant>: one route for the classic and for each
     variant of the second wall. A tile of the wall leads from one to the
     next without loading the page again, and SvelteKit keeps a route's page
     when only its parameter changes: so the round is begun again here, for
     every variant, language and day. (Without the key, the page went on
     showing the classic under /basta/sin-e, its tile still lit.) -->
<script>
    import BastaRound from '#lib/components/BastaRound.svelte';

    let { data } = $props();
</script>

{#key `${data.variant}|${data.locale}|${data.today}`}
    <BastaRound {data} />
{/key}
