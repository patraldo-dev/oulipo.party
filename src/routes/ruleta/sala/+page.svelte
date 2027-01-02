<!-- src/routes/ruleta/sala/+page.svelte
     The door of Ruleta's rooms, for those who come to it by its address: the
     rooms this player is in (with the code, how the latest round stands,
     Open, Copy code and Leave), the door itself — a room to start, one to
     join by a typed code or a pasted link (RuletaRoomDoor.svelte), each act
     with what it says under it — and how it is played. The same door stands
     in the header of /ruleta, a touch away. The rooms' rounds are their own:
     the day's phrase stays on /ruleta. -->
<script>

    import RoomShare from '#lib/components/RoomShare.svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RuletaRoomDoor from '#lib/components/RuletaRoomDoor.svelte';
    import { ROOM } from '#lib/oulipo/ruleta-room-rules.js';
    import { SNEAK } from '#lib/oulipo/sneak-rules.js';
    import { post } from '#lib/api.js';

    let { data } = $props();

    const HERE = '/ruleta/sala';
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(HERE)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(HERE)}`;

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        too_many_rooms: 'siege.too_many_rooms',
        no_room: 'sneak.no_room',
        too_many_attempts: 'siege.too_many_attempts'
    };

    const NEWS = new Set(['sneak.code_copied', 'siege.left']);

    // Snapshot the initial list, so that leaving a room removes it at once without a whole page loading again.
    // svelte-ignore state_referenced_locally
    let rooms = $state(data.rooms ?? []);

    /** The code of a room being left, or ''. */
    let busy = $state('');
    /** i18n key of the last message shown. */
    let notice = $state('');
    let copiedCode = $state('');

    /** @param {string} key */
    function noticeText(key) {
        return fill($t(key), { n: SNEAK.maxPlayers, code: copiedCode });
    }

    /** @param {string} roomCode */
    async function copyCode(roomCode) {
        copiedCode = roomCode;
        try {
            await navigator.clipboard.writeText(roomCode);
            notice = 'sneak.code_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    /** @param {string} roomCode */
    async function leave(roomCode) {
        if (!window.confirm($t('siege.leave_confirm'))) return;
        busy = roomCode;
        notice = '';
        const { ok, payload } = await post('/api/ruleta/room/leave', { code: roomCode });
        busy = '';
        if (ok) {
            rooms = rooms.filter((room) => room.code !== roomCode);
            notice = 'siege.left';
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }
</script>

<svelte:head>
    <title>{$t('ruleta.room_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page ruleta-page">
    <GameBar game="ruleta" />

    <header class="head ruleta-head">
        <GameIcon icon="ruleta" size={96} />
        <div>
            <h1>{$t('ruleta.room_title')}</h1>
            <p class="tagline">{$t('ruleta.room_tagline')}</p>
        </div>
    </header>

    {#if notice}
        <p class="notice" class:news={NEWS.has(notice)} aria-live="polite">{noticeText(notice)}</p>
    {/if}

    {#if rooms.length > 0}
        <section class="glass-surface card">
            <h2><GameIcon icon="ruleta" size={40} />{$t('ruleta.room_yours')}</h2>
            <ul class="room-list">
                {#each rooms as room (room.code)}
                    <li>
                        <div class="room-info">
                            <a class="room-code" href="/ruleta/sala/{room.code}">{room.code}</a>
                            <span class="room-meta">
                                {$t(`siege.lang.${room.locale}`)}
                                ·
                                {fill($t(room.members === 1 ? 'siege.members_one' : 'siege.members_many'), { n: room.members })}
                                ·
                                {$t(`ruleta.room_status_${room.status}`)}
                            </span>
                        </div>
                        <div class="room-actions">
                            <a class="btn-primary small" href="/ruleta/sala/{room.code}">{$t('siege.open_room')}</a>
                            <button class="btn-secondary small" type="button" onclick={() => copyCode(room.code)} disabled={busy !== ''}>
                                {$t('siege.copy_code')}
                            </button>
                            <RoomShare code={room.code} path={`/ruleta/sala/${room.code}`} game="hub.ruleta_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
                            <button class="btn-secondary small" type="button" onclick={() => leave(room.code)} disabled={busy !== ''}>
                                {busy === room.code ? '…' : $t('siege.leave')}
                            </button>
                        </div>
                    </li>
                {/each}
            </ul>
        </section>
    {/if}

    <section class="glass-surface card">
        <h2><GameIcon icon="send" size={40} />{$t('ruleta.with_friends')}</h2>
        <p class="note">{$t('ruleta.with_friends_body')}</p>
        <RuletaRoomDoor notes />
    </section>

    <section class="glass-surface card rules">
        <details class="howto">
            <summary>{$t('ruleta.room_how_title')}</summary>
            <ol class="steps">
                <li><span class="step s1">1</span><p>{$t('ruleta.room_rule_1')}</p></li>
                <li><span class="step s2">2</span><p>{$t('ruleta.room_rule_2')}</p></li>
                <li><span class="step s3">3</span><p>{fill($t('ruleta.room_rule_3'), { phrase: ROOM.phraseBonus, rule: ROOM.ruleBonus })}</p></li>
            </ol>
            <p class="note">{fill($t('ruleta.room_rule_note'), { limit: ROOM.roundsPerDay, turns: ROOM.turnSeconds })}</p>
        </details>
    </section>

    {#if !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('ruleta.room_guest_nudge')}</p>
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
        color: var(--ruleta, var(--accent));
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
</style>
