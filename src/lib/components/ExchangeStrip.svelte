<!-- src/lib/components/ExchangeStrip.svelte
     The day's duel at a glance: the running score and one slot per exchange —
     three at most — marked for who took it. An exchange not yet played is
     empty. -->
<script>
    import { fill, t } from '#lib/i18n/index.js';

    /** @type {{ duel: import('#lib/oulipo/types.js').DayDuel }} */
    let { duel } = $props();
</script>

<p class="running">{fill($t('duel.exchange_line'), { mine: duel.mine, his: duel.his })}</p>
<ol class="exchanges">
    {#each [0, 1, 2] as i (i)}
        {@const taken = duel.exchanges[i]?.outcome ?? null}
        <li class:yours={taken === 'you'} class:his={taken === 'him'} class:empty={!taken}>
            <span class="n">{i + 1}</span>
            {#if taken === 'you'}
                <span class="who">{$t('duel.you')}</span>
            {:else if taken === 'him'}
                <span class="who">{$t('duel.him')}</span>
            {/if}
        </li>
    {/each}
</ol>
