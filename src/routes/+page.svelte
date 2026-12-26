<!-- src/routes/+page.svelte
     The page of games (since 2026-12-23): a greeting by the hour on a first
     look at the day, and as one coming back on the next ones (the load reads
     the cookie of the day), and the nine games as cards, each in its colour with its name whole, what it is and —
     in bold — what is going on in it today for whoever reads, or the date when
     nothing is (GameList.svelte). A game's own page is one touch away, and
     leads back here by the line at its top (GameBar.svelte).

     Before this the front door was Smuggle's own page, with a row of small
     cards across the top of every page; the titles in the three languages did
     not fit the row. Nothing is asked of a model here: the page only reads. -->
<script>
    import { onMount } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameList from '#lib/components/GameList.svelte';
    import { dayLine, partOfDay } from '#lib/games.js';

    let { data } = $props();

    /** What is going on in each game today; empty where nothing is. */
    const lines = $derived({
        smuggle: data.smuggleDone ? $t('hub.smuggle_done') : '',
        duel: data.duel?.decided
            ? fill($t(data.duel.winner === 'you' ? 'hub.duel_verdict_you' : 'hub.duel_verdict_him'), {
                  mine: data.duel.mine,
                  his: data.duel.his
              })
            : data.duel
              ? fill($t('hub.duel_ongoing'), { mine: data.duel.mine, his: data.duel.his })
              : '',
        siege: data.siege && data.siege.open > 0 ? fill($t('hub.siege_open'), { n: data.siege.open }) : '',
        sneak:
            data.sneak && data.sneak.waiting > 0
                ? fill($t('hub.sneak_waiting'), { n: data.sneak.waiting })
                : data.sneak && data.sneak.open > 0
                  ? fill($t('hub.sneak_open'), { n: data.sneak.open })
                  : '',
        vanish:
            data.vanish && data.vanish.cleared >= data.vanish.total
                ? $t('hub.vanish_done')
                : data.vanish && data.vanish.cleared > 0
                  ? fill($t('hub.vanish_progress'), { n: data.vanish.cleared, total: data.vanish.total })
                  : '',
        basta: data.basta ? fill($t('hub.basta_done'), { played: data.basta.played, total: data.basta.total }) : '',
        snowball:
            data.snowball && data.snowball.medals >= data.snowball.total
                ? $t('hub.snowball_done')
                : data.snowball && data.snowball.medals > 0
                  ? fill($t('hub.snowball_progress'), { n: data.snowball.medals, total: data.snowball.total })
                  : '',
        miroir:
            data.miroir && data.miroir.played >= data.miroir.total
                ? $t('hub.miroir_done')
                : data.miroir && data.miroir.played > 0
                  ? fill($t('hub.miroir_progress'), { n: data.miroir.played, total: data.miroir.total })
                  : '',
        ruleta:
            data.ruleta && data.ruleta.medal >= 3
                ? $t('hub.ruleta_gold')
                : data.ruleta && data.ruleta.medal === 2
                  ? $t('hub.ruleta_silver')
                  : data.ruleta && data.ruleta.medal === 1
                    ? $t('hub.ruleta_bronze')
                    : data.ruleta
                      ? $t('hub.ruleta_none')
                      : '',
        customs: data.customs ? fill($t('hub.customs_found'), { n: data.customs.found }) : ''
    });

    /** The part of the day the greeting of a first look names: the site's own, as the server wrote it; the browser's once the page is its. */
    // svelte-ignore state_referenced_locally
    let part = $state(data.part);
    onMount(() => {
        part = partOfDay(new Date());
    });
</script>

<svelte:head>
    <title>oulipo.party — {$t('hub.title')}</title>
</svelte:head>

<div class="hub">
    <header class="hub-head">
        {#if data.back}
            <h1>{$t('hub.greeting_back')}</h1>
            <p>{$t('hub.lede_back')}</p>
        {:else}
            <h1>{$t(`hub.greeting_${part}`)}</h1>
            <p>{$t('hub.lede')}</p>
        {/if}
    </header>

    <GameList status={lines} date={dayLine(data.today, data.locale)} />
</div>

<style>
    /* Wider than a game's column: three cards across on a desk, so that the nine stand in one look. */
    .hub {
        max-width: 1064px;
        margin: 0 auto;
        padding: 2rem 1.25rem 3rem;
    }
    .hub-head {
        margin: 0 0 1.9rem;
        text-align: center;
    }
    /* The greeting in the heading's hand, and what follows in the reading serif: as a paper says good day. */
    .hub-head h1 {
        margin: 0 0 0.3rem;
        font-family: var(--font-heading);
        font-weight: 800;
        font-size: 1.8rem;
        line-height: 1.15;
        letter-spacing: -0.02em;
        color: var(--text);
    }
    .hub-head p {
        margin: 0;
        font-family: var(--font-reading);
        font-size: 1.22rem;
        line-height: 1.35;
        color: var(--text-dim);
    }
    /* On this page the site's head and foot stand as wide as the cards, so that everything shares one left edge. */
    :global(html:has(.hub) .site-head-in),
    :global(html:has(.hub) .site-foot) {
        max-width: 1064px;
    }
    @media (max-width: 560px) {
        .hub {
            padding-top: 1.4rem;
        }
        .hub-head {
            margin-bottom: 1.3rem;
        }
        .hub-head h1 {
            font-size: 1.5rem;
        }
        .hub-head p {
            font-size: 1.08rem;
        }
    }
</style>
