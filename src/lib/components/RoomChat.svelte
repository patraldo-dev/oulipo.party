<!-- src/lib/components/RoomChat.svelte
     The chat of a room, at the foot of every page of the room: a tab with how
     much is unread, a panel that comes out above it, and a line to write in —
     Enter sends. It asks after the room every few seconds while the page is
     shown, draws what was said as text and nothing more, and remembers in the
     browser whether it was left open. It steps aside by itself when the player
     is no longer in the room. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import { post } from '#lib/api.js';
    import { reportMessage, reportable } from '#lib/report.svelte.js';
    import { CHAT } from '#lib/oulipo/chat-rules.js';
    import { ring } from '#lib/sound.js';
    import GameIcon from './GameIcon.svelte';

    /** One message as the server gives it. @typedef {{ id: number, name: string, mine: boolean, text: string, at: string }} ChatLine */

    let { code, locale = 'en' } = $props();

    /** What the room has said, oldest first. @type {ChatLine[]} */
    let messages = $state([]);
    /** True while the panel is out. */
    let open = $state(false);
    /** Messages of others not yet read. */
    let unread = $state(0);
    let draft = $state('');
    /** An i18n key: why the last message did not go. */
    let notice = $state('');
    /** True once the room has said this player is not in it. */
    let gone = $state(false);
    /** False once the chat is off the page: what an asking brings back after that is not news. */
    let alive = true;
    /** Whether a line of somebody else may be reported: only on a Worker that holds the address reports go to. */
    const tell = $derived(reportable());
    /** The panel's lines, to keep the newest in view. @type {HTMLElement | null} */
    let lines = $state(null);

    // The newest message this page has, and the newest read: kept plain, for no effect is to read them.
    let last = 0;
    let seen = 0;
    /** Nothing that was said before the page came is news. */
    let arriving = true;
    let asking = false;
    /** @type {number | undefined} */
    let timer;

    const kept = () => `oulipo.party:chat:${code}`;

    /** Remember, in this browser, whether the panel was left open and what was read. */
    function remember() {
        try {
            window.localStorage.setItem(kept(), JSON.stringify({ open, seen }));
        } catch {
            // A browser that refuses storage keeps it for this visit only.
        }
    }

    /** Keep the newest line in view. */
    async function toTheEnd() {
        await tick();
        if (lines) lines.scrollTop = lines.scrollHeight;
    }

    /**
     * Take what the room has said since this page last asked.
     * @param {any} payload
     */
    function take(payload) {
        // A page that came before anything was said counts nothing as news; what comes after it does count.
        const was = arriving ? Number.MAX_SAFE_INTEGER : seen;
        arriving = false;
        const fresh = /** @type {ChatLine[]} */ (payload?.messages ?? []);
        if (!fresh.length) return;
        messages = [...messages, ...fresh].slice(-CHAT.kept);
        last = Number(fresh.at(-1)?.id ?? last);
        if (open || was === Number.MAX_SAFE_INTEGER) {
            seen = last;
            remember();
        }
        unread = messages.filter((one) => one.id > seen && !one.mine).length;
        // A message of somebody else, come while the page was here, is heard once an asking.
        if (fresh.some((one) => !one.mine && one.id > was)) ring('pop');
        if (open) void toTheEnd();
    }

    /** Ask after the chat of the room. */
    async function ask() {
        if (asking || gone) return;
        asking = true;
        const { ok, payload } = await post('/api/room/chat/since', { code, after: last });
        asking = false;
        if (!alive) return;
        if (!ok) {
            // No longer in the room, or no room: the chat has nothing for this page.
            if (payload?.error === 'not_a_member' || payload?.error === 'no_room') gone = true;
            return;
        }
        take(payload);
    }

    /** Open or close the panel. @param {boolean} to */
    function toggle(to) {
        open = to;
        notice = '';
        document.documentElement.classList.toggle('chat-open', open);
        if (open) {
            seen = last;
            unread = 0;
            void toTheEnd();
        }
        remember();
    }

    /** Send what is written; Enter does it. @param {SubmitEvent & { currentTarget: EventTarget & HTMLFormElement }} event */
    async function send(event) {
        event.preventDefault();
        const text = draft.trim();
        if (!text) return;
        draft = '';
        notice = '';
        const { ok, payload } = await post('/api/room/chat', { code, text, after: last });
        if (ok && payload?.messages) {
            take(payload);
            seen = last;
            unread = 0;
            remember();
            return;
        }
        // What did not go is given back, to be sent again in a moment.
        if (!draft) draft = text;
        if (payload?.error === 'not_a_member' || payload?.error === 'no_room') gone = true;
        else notice = payload?.error === 'chat_fast' ? 'chat.too_fast' : payload?.error === 'chat_empty' ? 'chat.empty_text' : 'duel.error';
    }

    /** A message's hour, in the player's language. @param {string} at */
    const clock = (at) => {
        const date = new Date(at);
        return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    };

    onMount(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem(kept()) ?? '{}');
            open = saved.open === true;
            seen = Number(saved.seen) || 0;
        } catch {
            // A browser that refuses storage: the chat starts closed.
        }
        document.documentElement.classList.toggle('chat-open', open);
        void ask();
        timer = window.setInterval(() => {
            if (!document.hidden) void ask();
        }, CHAT.pollMs);
        const shown = () => {
            if (!document.hidden) void ask();
        };
        document.addEventListener('visibilitychange', shown);
        return () => {
            alive = false;
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', shown);
            document.documentElement.classList.remove('chat-open');
        };
    });
</script>

{#if !gone}
    <div class="room-chat">
        {#if open}
            <section class="chat-panel" aria-label={$t('chat.title')}>
                <header>
                    <p class="chat-title"><GameIcon icon="chat" size={28} />{$t('chat.title')}</p>
                    <button class="chat-close" type="button" onclick={() => toggle(false)} aria-label={$t('chat.close')}>×</button>
                </header>
                <p class="chat-note">{$t('chat.note')}</p>
                <div class="chat-lines" bind:this={lines} role="log" aria-live="polite" aria-relevant="additions" tabindex="-1">
                    {#if messages.length === 0}
                        <p class="chat-empty">{$t('chat.empty')}</p>
                    {/if}
                    {#each messages as one (one.id)}
                        <p class="chat-line" class:mine={one.mine}>
                            <span class="who">
                                <span>{one.name}{#if one.mine}<small> · {$t('duel.you')}</small>{/if}</span>
                                <span class="when">
                                    <time datetime={one.at}>{clock(one.at)}</time>
                                    {#if tell && !one.mine}
                                        <button class="text-link report-touch" type="button" onclick={() => reportMessage(code, one)} aria-label={fill($t('report.message_named'), { name: one.name })}>{$t('report.touch')}</button>
                                    {/if}
                                </span>
                            </span>
                            {one.text}
                        </p>
                    {/each}
                </div>
                {#if notice}<p class="chat-notice" role="status">{$t(notice)}</p>{/if}
                <form onsubmit={send}>
                    <input type="text" maxlength={CHAT.maxChars} bind:value={draft} placeholder={$t('chat.placeholder')} aria-label={$t('chat.placeholder')} autocomplete="off" enterkeyhint="send" />
                    <button class="btn-primary" type="submit">{$t('chat.send')}</button>
                </form>
            </section>
        {/if}
        <button class="chat-tab" type="button" onclick={() => toggle(!open)} aria-expanded={open} aria-label={$t(open ? 'chat.close' : 'chat.open')}>
            <GameIcon icon="chat" size={34} />
            {#if unread > 0}<span class="chat-unread">{unread > 99 ? '99+' : unread}</span>{/if}
        </button>
    </div>
{/if}

<style>
    /* At the foot of the page, over the clock's veil and under the toasts; the panel stands above its tab. */
    .room-chat {
        position: fixed;
        right: calc(1rem + env(safe-area-inset-right, 0px));
        bottom: calc(1rem + env(safe-area-inset-bottom, 0px));
        z-index: 50;
        color: var(--text);
    }
    .chat-tab {
        position: relative;
        display: grid;
        place-items: center;
        width: 3.4rem;
        height: 3.4rem;
        padding: 0;
        border: 2px solid #121212;
        border-radius: 1.1rem;
        background: #9ec2ff;
        color: #121212;
        cursor: pointer;
        box-shadow: 0 0.3rem 0.9rem rgba(18, 18, 18, 0.18);
        transition: transform 0.16s ease;
    }
    .chat-tab:hover {
        transform: translateY(-2px);
    }
    .chat-tab:focus-visible {
        outline: 3px solid #4c7dd6;
        outline-offset: 2px;
    }
    /* What is unread, on the tab's corner. */
    .chat-unread {
        position: absolute;
        top: -0.45rem;
        left: -0.45rem;
        min-width: 1.45rem;
        height: 1.45rem;
        padding: 0 0.35rem;
        border-radius: 999px;
        background: #f0a198;
        color: #121212;
        font-size: 0.82rem;
        font-weight: 800;
        line-height: 1.45rem;
        text-align: center;
    }
    /* A panel of one height, so that a toast can stand above it (Toaster.svelte). */
    .chat-panel {
        position: absolute;
        right: 0;
        bottom: calc(100% + 0.6rem);
        display: flex;
        flex-direction: column;
        width: min(22rem, calc(100vw - 2rem));
        height: min(58vh, 30rem);
        border: 1.5px solid var(--border);
        border-radius: 18px;
        background: var(--surface-raised);
        box-shadow: 0 0.9rem 2.2rem rgba(18, 18, 18, 0.2);
        overflow: hidden;
        animation: chat-out 0.22s ease-out both;
    }
    header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0.75rem 0.7rem 0.2rem 0.9rem;
    }
    .chat-title {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        margin: 0;
        font-size: 1.02rem;
        font-weight: 800;
    }
    .chat-close {
        padding: 0.05rem 0.55rem 0.3rem;
        border: none;
        border-radius: 8px;
        background: none;
        color: var(--text-dim);
        font-size: 1.7rem;
        line-height: 1.1;
        cursor: pointer;
    }
    .chat-close:focus-visible {
        outline: 3px solid #4c7dd6;
        outline-offset: 2px;
    }
    .chat-note {
        margin: 0;
        padding: 0 0.9rem 0.5rem;
        color: var(--text-dim);
        font-size: 0.8rem;
    }
    .chat-lines {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
        padding: 0.55rem 0.7rem;
        border-top: 1px solid var(--border);
        overflow-y: auto;
        overscroll-behavior: contain;
    }
    .chat-empty {
        margin: auto;
        padding: 1rem;
        color: var(--text-dim);
        font-size: 0.92rem;
        text-align: center;
    }
    .chat-line {
        margin: 0;
        padding: 0.38rem 0.68rem 0.45rem;
        border-radius: 13px;
        background: var(--surface);
        max-width: 94%;
        font-size: 0.95rem;
        line-height: 1.4;
        overflow-wrap: anywhere;
    }
    .chat-line.mine {
        align-self: flex-end;
        background: #b5e0d5;
        color: #16302a;
    }
    .who {
        display: flex;
        justify-content: space-between;
        gap: 0.75rem;
        margin-bottom: 0.05rem;
        font-size: 0.76rem;
        font-weight: 700;
        opacity: 0.8;
    }
    .when {
        display: flex;
        align-items: baseline;
        gap: 0.5rem;
        white-space: nowrap;
    }
    /* The touch that reports a line stands by its hour: it shows under the pointer, or to whoever reaches it by keyboard, and always where nothing hovers. */
    .report-touch {
        padding: 0;
        font-size: inherit;
        font-weight: inherit;
        opacity: 0;
        transition:
            opacity 0.16s ease,
            color 0.15s,
            text-decoration-color 0.15s;
    }
    .chat-line:hover .report-touch,
    .report-touch:focus-visible {
        opacity: 1;
    }
    @media (hover: none) {
        .report-touch {
            opacity: 1;
        }
    }
    .chat-notice {
        margin: 0.35rem 0.9rem 0;
        color: var(--miss);
        font-size: 0.85rem;
    }
    form {
        display: flex;
        gap: 0.45rem;
        padding: 0.6rem 0.7rem 0.7rem;
    }
    input {
        flex: 1;
        min-width: 0;
        padding: 0.6rem 0.8rem;
        border: 1.5px solid var(--border);
        border-radius: 12px;
        background: var(--surface);
        color: var(--text);
        font: inherit;
        font-size: 0.95rem;
    }
    input:focus-visible {
        outline: 3px solid #4c7dd6;
        outline-offset: 1px;
    }
    @keyframes chat-out {
        from {
            opacity: 0;
            transform: translateY(0.5rem);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }
    /* A phone: the panel rises from the foot, as wide as the page. */
    @media (max-width: 600px) {
        .room-chat {
            right: calc(0.75rem + env(safe-area-inset-right, 0px));
            bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px));
        }
        .chat-panel {
            position: fixed;
            right: 0.5rem;
            left: 0.5rem;
            bottom: calc(5.2rem + env(safe-area-inset-bottom, 0px));
            width: auto;
            height: min(58vh, 30rem);
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .chat-panel,
        .chat-tab {
            animation: none;
            transition: none;
        }
    }
</style>
