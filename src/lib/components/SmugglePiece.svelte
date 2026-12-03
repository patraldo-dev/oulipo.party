<!-- src/lib/components/SmugglePiece.svelte
     A prose piece annotated with Smuggle's three highlight classes:
       - smuggled (green): target word that slipped past Gulliver
       - caught   (red):   target word Gulliver spotted
       - decoy    (amber): non-target word Gulliver bit on -->
<script>
    import { t } from '#lib/i18n/index.js';

    /** @typedef {import('#lib/oulipo/types.js').SmuggleSegment} SmuggleSegment */

    /** @type {{ segments: SmuggleSegment[] }} */
    let { segments } = $props();

    /** @param {'smuggled' | 'caught' | 'decoy'} kind */
    function labelFor(kind) {
        if (kind === 'smuggled') return $t('smuggle.legend_smuggled');
        if (kind === 'caught') return $t('smuggle.legend_caught');
        return $t('smuggle.legend_decoy');
    }
</script>

<p class="smuggle-prose">
    {#each segments as part, i (i)}{#if part.kind}<mark class="sm-{part.kind}" title={labelFor(part.kind)}>{part.text}</mark>{:else}{part.text}{/if}{/each}
</p>
