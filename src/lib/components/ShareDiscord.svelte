<!-- src/lib/components/ShareDiscord.svelte
     "Share to Discord" (result, open to everyone) or "Post piece to Discord"
     (signed-in members only): posted once to the site's channel by the server
     (api/share/discord). The page names the game and which round; every word
     of the card is assembled on the server. Drawn only on a Worker that holds
     the channel's webhook. -->
<script>
    import { page } from '$app/state';
    import { t } from '#lib/i18n/index.js';
    import { post } from '#lib/api.js';

    /**
     * `game` is the game as the server names it. `kind` chooses between the
     * score card ('result', everyone) and the writing card ('piece', signed-in
     * members only). `step` picks one cleared step of Vanish; `resetKey` clears
     * the button when the page moves to another round.
     * @type {{ game: string, kind?: 'result' | 'piece', variant?: string, code?: string, step?: number, resetKey?: string | number, small?: boolean }}
     */
    let { game, kind = 'result', variant = '', code = '', step = 0, resetKey = '', small = true } = $props();

    const piece = $derived(kind === 'piece');
    const on = $derived(Boolean(page.data.discordShare) && (!piece || Boolean(page.data.signedIn)));
    const target = $derived(`${game}|${kind}|${variant}|${code}|${step}|${resetKey}`);

    /** '' while nothing is going, 'busy' while the card goes, 'done' once it is in the channel. */
    let stage = $state('');
    /** Key of the line said beside the button; '' when there is none. */
    let notice = $state('');

    $effect(() => {
        void target;
        stage = '';
        notice = '';
    });

    const idleKey = $derived(piece ? 'share.discord_piece' : 'share.discord');
    const doneKey = $derived(piece ? 'share.discord_piece_done' : 'share.discord_done');
    const alreadyKey = $derived(piece ? 'share.discord_piece_already' : 'share.discord_already');
    const quiet = $derived(notice === 'share.discord_already' || notice === 'share.discord_piece_already');

    async function share() {
        if (stage !== '') return;
        // A piece is a person's own text, going where anyone can read it: it is asked for twice.
        if (piece && !window.confirm($t('share.discord_piece_confirm'))) return;
        stage = 'busy';
        notice = '';
        const { ok, payload } = await post('/api/share/discord', {
            game,
            kind: piece ? 'piece' : undefined,
            variant: variant || undefined,
            code: code || undefined,
            step: step || undefined
        });
        if (ok) {
            stage = 'done';
        } else {
            stage = '';
            const reason = payload?.error;
            if (reason === 'shared') notice = alreadyKey;
            else if (reason === 'limit') notice = 'share.discord_limit';
            else if (reason === 'nothing') notice = 'share.discord_nothing';
            else notice = 'share.discord_busy';
        }
    }
</script>

{#if on}
    <div class="share-discord" class:has-notice={Boolean(notice)}>
        <button class="btn-secondary" class:small type="button" onclick={share} disabled={stage !== ''}>
            {stage === 'done' ? $t(doneKey) : stage === 'busy' ? '…' : $t(idleKey)}
        </button>
        <!-- Always there, so that what comes into it is heard; takes no width while empty. -->
        <span class="inline-notice" class:quiet aria-live="polite">{notice ? $t(notice) : ''}</span>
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
