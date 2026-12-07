<!-- src/lib/components/SneakPiece.svelte
     A piece after a Sneakle round resolves, with its three highlights:
       - smuggled (green): a dealt word no reader picked
       - caught   (red):   a dealt word at least one reader picked
       - decoy    (amber): a word a reader picked that was never dealt -->
<script>
    import { t } from '#lib/i18n/index.js';

    /** @typedef {import('#lib/oulipo/types.js').SmuggleSegment} SmuggleSegment */

    /** @type {{ segments: SmuggleSegment[] }} */
    let { segments } = $props();

    /** @param {'smuggled' | 'caught' | 'decoy'} kind */
    function labelFor(kind) {
        if (kind === 'smuggled') return $t('sneak.legend_smuggled');
        if (kind === 'caught') return $t('sneak.legend_caught');
        return $t('sneak.legend_decoy');
    }
</script>

<p class="smuggle-prose">
    {#each segments as part, i (i)}{#if part.kind}<mark class="sm-{part.kind}" title={labelFor(part.kind)}>{part.text}</mark>{:else}{part.text}{/if}{/each}
</p>
