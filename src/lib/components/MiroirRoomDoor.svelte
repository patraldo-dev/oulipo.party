<!-- src/lib/components/MiroirRoomDoor.svelte
     One door to Miroir's rooms, wherever it stands: a room to start — one touch
     and the player is in it — and one to join by a typed code or a pasted link.
     It stands in the header of /miroir (compact) and on /miroir/sala itself
     (notes), where each act says under it what it gives. `rooms` are the rooms
     the player is already in, shown as the way back; `news` is a key of
     something the door itself has to say — a room the player has just left —
     said under it in the page's own colour. Basta's door is its twin. -->
<script>
    import { goto } from '$app/navigation';
    import { fill, t } from '#lib/i18n/index.js';
    import { ROOM } from '#lib/oulipo/miroir-room-rules.js';
    import { SNEAK, isCode, normalizeCode } from '#lib/oulipo/sneak-rules.js';
    import { post } from '#lib/api.js';

    /**
     * @type {{
     *   rooms?: import('#lib/oulipo/types.js').MiroirRoomRow[],
     *   notes?: boolean,
     *   news?: string
     * }}
     */
    let { rooms = [], notes = false, news = '' } = $props();

    /** 'start', 'join', or ''. */
    let busy = $state('');
    let code = $state('');
    /** i18n key of the last message shown. */
    let notice = $state('');

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        too_many_starts: 'sneak.too_many',
        too_many_rooms: 'siege.too_many_rooms',
        room_full: 'siege.room_full',
        no_room: 'sneak.no_room',
        too_many_attempts: 'siege.too_many_attempts'
    };

    /** @param {string} key */
    function noticeText(key) {
        return fill($t(key), { n: key === 'sneak.too_many' ? SNEAK.startsPerDay : ROOM.maxPlayers });
    }

    /** If a player pastes a full /miroir/sala/CODE link into the box, pull out the five-letter code at once. */
    function cleanPastedLink() {
        if (/\/miroir\/sala\//i.test(code)) code = normalizeCode(code);
    }

    async function start() {
        busy = 'start';
        notice = '';
        const { ok, payload } = await post('/api/miroir/room/start', {});
        busy = '';
        if (ok && payload?.code) goto(`/miroir/sala/${payload.code}`);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** @param {SubmitEvent} event */
    async function join(event) {
        event.preventDefault();
        const typed = normalizeCode(code);
        if (!isCode(typed)) {
            notice = 'sneak.no_room';
            return;
        }
        code = typed;
        busy = 'join';
        notice = '';
        const { ok, payload } = await post('/api/miroir/room/join', { code: typed });
        busy = '';
        if (ok && payload?.code) goto(`/miroir/sala/${payload.code}`);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }
</script>

<div class="room-door" class:notes aria-label={$t('miroir.with_friends')}>
    {#if !notes}
        <p class="room-door-label">{$t('miroir.with_friends')}</p>
    {/if}
    <div class="room-door-row">
        <div class="room-door-cell">
            <button class="btn-secondary small" type="button" onclick={start} disabled={busy !== ''}>
                {busy === 'start' ? '…' : $t('siege.start')}
            </button>
            {#if notes}
                <p class="note">{fill($t('miroir.room_start_body'), { n: ROOM.maxPlayers })}</p>
                <p class="note">{$t('sneak.start_language')}</p>
            {/if}
        </div>
        <div class="room-door-cell">
            <form class="room-door-join" onsubmit={join}>
                <input
                    class="code"
                    bind:value={code}
                    oninput={cleanPastedLink}
                    maxlength="160"
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck="false"
                    placeholder="•••••"
                    aria-label={$t('siege.code_label')}
                    disabled={busy !== ''}
                />
                <button class="btn-secondary small" type="submit" disabled={busy !== ''}>
                    {busy === 'join' ? '…' : $t('siege.join')}
                </button>
            </form>
            {#if notes}
                <p class="note">{$t('sneak.join_body')}</p>
            {/if}
        </div>
    </div>
    {#if notice || news}
        <!-- A refusal in the colour of a miss; news of the door itself (a room just left) in the page's own colour. -->
        <p class="room-door-notice" class:good={!notice && Boolean(news)} role={notice ? 'alert' : 'status'}>{notice ? noticeText(notice) : $t(news)}</p>
    {/if}
    {#if rooms.length > 0}
        <p class="room-door-yours">
            <span>{$t('miroir.door_yours')}</span>
            {#each rooms as room (room.code)}
                <a class="room-chip" class:live={room.status !== 'idle'} href="/miroir/sala/{room.code}">
                    <b>{room.code}</b>
                    <span>{$t(`miroir.room_status_${room.status}`)}</span>
                </a>
            {/each}
        </p>
    {/if}
</div>
