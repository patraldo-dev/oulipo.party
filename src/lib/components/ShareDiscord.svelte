<!-- src/lib/components/ShareDiscord.svelte
     "Share to Discord": the player's own result of today, posted once to the
     site's channel by the server (api/share/discord). The page names the game
     and which result; every word of the card is the server's. Drawn only on a
     Worker that holds the channel's webhook: a site with no channel never
     shows a button that cannot work. -->
<script>
    import { page } from '$app/state';
    import { t } from '#lib/i18n/index.js';
    import { post } from '#lib/api.js';

    /**
     * `game` is the game as the server names it. What tells which result: the
     * variant for Basta, the room's code for the rooms. `small` matches the
     * size of the buttons beside it (full-size in Vanish and Basta's reveal).
     * @type {{ game: string, variant?: string, code?: string, small?: boolean }}
     */
    let { game, variant = '', code = '', small = true } = $props();

    const on = $derived(Boolean(page.data.discordShare));

    /** '' while nothing is going, 'busy' while the card goes, 'done' once it is in the channel. */
    let stage = $state('');
    /** Key of the line said beside the button; '' when there is none. */
    let notice = $state('');

    /** What the server's refusals are called here; anything else is Discord not answering. @type {Record<string, string>} */
    const SAID = { shared: 'share.discord_already', limit: 'share.discord_limit', nothing: 'share.discord_nothing' };

    async function share() {
        if (stage !== '') return;
        stage = 'busy';
        notice = '';
        const { ok, payload } = await post('/api/share/discord', { game, variant: variant || undefined, code: code || undefined });
        if (ok) {
            stage = 'done';
        } else {
            stage = '';
            notice = SAID[payload?.error] ?? 'share.discord_busy';
        }
    }
</script>

{#if on}
    <div class="share-discord" class:has-notice={Boolean(notice)}>
        <button class="btn-secondary" class:small type="button" onclick={share} disabled={stage !== ''}>
            {stage === 'done' ? $t('share.discord_done') : stage === 'busy' ? '…' : $t('share.discord')}
        </button>
        <!-- Always there, so that what comes into it is heard; takes no width while empty. -->
        <span class="inline-notice" class:quiet={notice === 'share.discord_already'} aria-live="polite">{notice ? $t(notice) : ''}</span>
    </div>
{/if}

<style>
    .share-discord {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.45rem 0;
    }
    .share-discord.has-notice {
        gap: 0.45rem 0.65rem;
    }
    .share-discord .inline-notice.quiet {
        color: var(--text-dim);
    }
</style>
