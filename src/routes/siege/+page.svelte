<!-- src/routes/siege/+page.svelte
     Siege's door: shows any active rooms the member already belongs to
     (with code, status, one-tap Open, Copy code, and Leave), lets them start
     a new room, or enter one by typing a code or pasting a Siege link. -->
<script>

    import RoomShare from '#lib/components/RoomShare.svelte';
    import { goto } from '$app/navigation';
    import { page } from '$app/state';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import { SIEGE, isCode, normalizeCode } from '#lib/oulipo/siege-rules.js';
    import { post } from '#lib/api.js';

    let { data } = $props();

    const HERE = '/siege';
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(HERE)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(HERE)}`;

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        too_many_starts: 'siege.too_many',
        too_many_rooms: 'siege.too_many_rooms',
        room_full: 'siege.room_full',
        no_room: 'siege.no_room',
        too_many_attempts: 'siege.too_many_attempts',
        already_locked: 'siege.already_locked'
    };

    const NEWS = new Set(['siege.code_copied', 'siege.left']);

    // Snapshot initial list so leaving a room removes it immediately without a full reload.
    // svelte-ignore state_referenced_locally
    let rooms = $state(data.rooms ?? []);

    /** 'start', 'join', or a room code currently being left. */
    let busy = $state('');
    let code = $state('');
    /** i18n key of the last message shown. */
    let notice = $state('');
    let copiedCode = $state('');

    /** The door is reached from a room the member has just left. */
    const justLeft = $derived(page.state?.left === true);

    /** @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            n: key === 'siege.too_many_rooms' ? SIEGE.roomsPerMember : SIEGE.maxPlayers,
            code: copiedCode
        });
    }

    /** If a player pastes a full /siege/CODE link into the box, pull out the 5-letter code right away. */
    function cleanPastedLink() {
        if (/\/siege\//i.test(code)) {
            code = normalizeCode(code);
        }
    }

    async function start() {
        busy = 'start';
        notice = '';
        const { ok, payload } = await post('/api/siege/create', {});
        busy = '';
        if (ok && payload?.code) goto(`/siege/${payload.code}`);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** @param {SubmitEvent} event */
    async function join(event) {
        event.preventDefault();
        const typed = normalizeCode(code);
        if (!isCode(typed)) {
            notice = 'siege.no_room';
            return;
        }
        code = typed;
        busy = 'join';
        notice = '';
        const { ok, payload } = await post('/api/siege/join', { code: typed });
        busy = '';
        if (ok && payload?.code) goto(`/siege/${payload.code}`);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** @param {string} roomCode */
    async function copyCode(roomCode) {
        copiedCode = roomCode;
        try {
            await navigator.clipboard.writeText(roomCode);
            notice = 'siege.code_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    /** @param {string} roomCode */
    async function leave(roomCode) {
        if (!window.confirm($t('siege.leave_confirm'))) return;
        busy = roomCode;
        notice = '';
        const { ok, payload } = await post('/api/siege/leave', { code: roomCode });
        busy = '';
        if (ok) {
            rooms = rooms.filter((r) => r.code !== roomCode);
            notice = 'siege.left';
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }
</script>

<svelte:head>
    <title>{$t('hub.siege_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page">
    <GameBar game="siege" />

    <header class="head">
        <GameIcon icon="siege" size={96} />
        <div>
            <h1>{$t('hub.siege_title')}</h1>
            <p class="tagline">{$t('siege.tagline')}</p>
        </div>
    </header>

    {#if notice || justLeft}
        <p class="notice" class:news={NEWS.has(notice) || (justLeft && !notice)} aria-live="polite">
            {notice ? noticeText(notice) : $t('siege.left')}
        </p>
    {/if}

    {#if rooms.length > 0}
        <section class="glass-surface card">
            <h2><GameIcon icon="siege" />{$t('siege.your_rooms')}</h2>
            <ul class="room-list">
                {#each rooms as room (room.code)}
                    <li>
                        <div class="room-info">
                            <a class="room-code" href="/siege/{room.code}">{room.code}</a>
                            <span class="room-meta">
                                {$t(`siege.lang.${room.locale}`)}
                                ·
                                {fill($t(room.members === 1 ? 'siege.members_one' : 'siege.members_many'), {
                                    n: room.members
                                })}
                                ·
                                {$t(`siege.status_${room.status}`)}
                            </span>
                        </div>
                        <div class="room-actions">
                            <a class="btn-primary small" href="/siege/{room.code}">{$t('siege.open_room')}</a>
                            <button
                                class="btn-secondary small"
                                type="button"
                                onclick={() => copyCode(room.code)}
                                disabled={busy !== ''}
                            >
                                {$t('siege.copy_code')}
                            </button>
                            <RoomShare code={room.code} path={`/siege/${room.code}`} game="hub.siege_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
                            {#if room.canLeave}
                                <button
                                    class="btn-secondary small"
                                    type="button"
                                    onclick={() => leave(room.code)}
                                    disabled={busy !== ''}
                                >
                                    {busy === room.code ? '…' : $t('siege.leave')}
                                </button>
                            {/if}
                        </div>
                    </li>
                {/each}
            </ul>
        </section>
    {/if}

    <section class="glass-surface card">
        <h2><GameIcon icon="siege" />{$t('siege.start_title')}</h2>
        <p class="note">{fill($t('siege.start_body'), { n: SIEGE.maxPlayers })}</p>
        <div class="row">
            <button class="btn-primary big" type="button" onclick={start} disabled={busy !== ''}>
                {busy === 'start' ? '…' : $t('siege.start')}
            </button>
        </div>
    </section>

    <section class="glass-surface card">
        <h2><GameIcon icon="send" />{$t('siege.join_title')}</h2>
        <p class="note">{$t('siege.join_body')}</p>
        <form class="join" onsubmit={join}>
            <input
                class="code"
                bind:value={code}
                oninput={cleanPastedLink}
                maxlength={160}
                autocomplete="off"
                autocapitalize="characters"
                spellcheck="false"
                placeholder="•••••"
                aria-label={$t('siege.code_label')}
            />
            <button class="btn-primary big" type="submit" disabled={busy !== ''}>
                {busy === 'join' ? '…' : $t('siege.join')}
            </button>
        </form>
    </section>

    <section class="glass-surface card rules">
        <details class="howto">
            <summary>{$t('siege.how_title')}</summary>
            <ol class="steps">
                <li><span class="step s1">1</span><p>{$t('siege.rule_1')}</p></li>
                <li><span class="step s2">2</span><p>{$t('siege.rule_2')}</p></li>
                <li><span class="step s3">3</span><p>{$t('siege.rule_3')}</p></li>
            </ol>
            <p class="note">{$t('duel.note')}</p>
        </details>
    </section>

    {#if !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('siege.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}
</div>

<style>
    /* The rules open from the top of their card, so the how-to's own top edge would only leave a blank band. */
    .rules .howto {
        margin-top: 0;
        border-top: none;
        padding-top: 0;
    }
    .room-list {
        list-style: none;
        padding: 0;
        margin: 0.9rem 0 0;
        display: grid;
        gap: 0.75rem;
    }
    .room-list li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 0.65rem 1rem;
        padding: 0.85rem 1rem;
        border-radius: 12px;
        border: 1px solid var(--border);
        background: var(--surface-raised);
    }
    .room-info {
        display: grid;
        gap: 0.15rem;
    }
    .room-code {
        font-family: var(--font-display);
        font-size: 1.35rem;
        font-weight: 900;
        letter-spacing: 0.2em;
        color: var(--text);
        text-decoration: none;
    }
    .room-code:hover {
        color: var(--siege);
    }
    .room-meta {
        font-size: 0.84rem;
        color: var(--text-muted);
        font-weight: 600;
    }
    .room-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.45rem;
    }
    .join {
        display: flex;
        flex-wrap: wrap;
        gap: 0.6rem;
        margin-top: 1rem;
    }
    /* The code is short and read out loud, but the field accepts a full pasted
       /siege/CODE URL too — cleanPastedLink snaps it right down to the 5 chars. */
    .code {
        flex: 1 1 10rem;
        min-width: 0;
        font-family: var(--font-display);
        font-size: 1.6rem;
        font-weight: 800;
        letter-spacing: 0.35em;
        text-transform: uppercase;
        text-align: center;
        padding: 0.6rem 0.4rem 0.6rem 0.75rem;
        color: var(--text);
        background: var(--surface);
        border: 1.5px solid var(--border);
        border-radius: 12px;
    }
    .code::placeholder {
        color: var(--border);
        letter-spacing: 0.2em;
    }
    .code:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 1px;
        border-color: var(--accent);
    }
</style>
