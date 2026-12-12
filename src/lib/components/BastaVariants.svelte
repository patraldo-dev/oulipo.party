<!-- src/lib/components/BastaVariants.svelte
     The second wall of Basta: its variants as small tiles under the game's
     name, in one order from the easiest to the hardest — the classic, the
     three lines of Relámpago, Sin E, Literario, Al revés — and, still to
     come, Cadena and De la casa, greyed. No heading stands over the wall.

     The tile of the page's own variant is lit, as the page's own card is in
     the row above. The tile of a variant already played today says its
     points, and the others say what they are. The tiles wrap onto as many
     lines as they need instead of scrolling, so a phone shows every one of
     them; there a tile is its name, and a line only when it has news. -->
<script>
    import { fill, t } from '#lib/i18n/index.js';
    import { VARIANTS, fullSheet } from '#lib/oulipo/basta-rules.js';

    /**
     * `active` is the variant whose page this is. `played` holds, for each
     * variant closed today in this language, its score.
     * @type {{ active: string, played?: { [variant: string]: { score: number } } }}
     */
    let { active, played = {} } = $props();
</script>

<nav class="basta-wall" aria-label={$t('basta.wall_label')}>
    {#each VARIANTS as one (one.id)}
        {@const mine = one.id === active}
        {@const done = played[one.id]}
        {#if one.path}
            <a class="basta-variant" class:active={mine} class:done={Boolean(done)} href={one.path} aria-current={mine ? 'page' : undefined}>
                <strong>{$t(one.name)}</strong>
                <small class:idle={!done}>
                    {#if done}
                        {fill($t('basta.played_today'), { score: done.score, total: fullSheet(one) })}
                    {:else}
                        {$t(one.short ?? '')}
                    {/if}
                </small>
            </a>
        {:else}
            <span class="basta-variant soon">
                <strong>{$t(one.name)}</strong>
                <small>{$t('basta.soon')}</small>
            </span>
        {/if}
    {/each}
</nav>
