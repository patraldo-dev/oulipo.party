<!-- src/routes/basta/sala/[code]/+page.svelte
     A room of Basta: the paper game as a table plays it. Whoever is in the
     room opens a round from the wall of variants; after a countdown one letter
     appears for everybody at the same moment, and one clock — the server's —
     runs for the whole table. Whoever had the room open when the round opened
     writes on a sheet and closes it with the button that stops the clock,
     in each language's own words, or when the clock stops;
     nobody's sheet is closed for them. Then Gulliver reads every sheet, and
     each is scored against the others at the table and his own.

     The room itself — its code, who is in it, who runs it — is as Sneakle's.
     The page asks after the room while another has it open; while its own
     player writes, the clock alone decides, and the page asks only now and
     then, to learn of being taken out.

     Leaving the room takes the player back to /basta, where the door to the
     rooms stands in the header and the room they left is no longer a chip —
     as Sneakle's and Siege's rooms take theirs back to their own pages. The
     door's own page (/basta/sala) is for those who come to it by a link. -->
<script>
    import { onMount, tick } from 'svelte';
    import { goto } from '$app/navigation';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import RoomChat from '#lib/components/RoomChat.svelte';
    import RoomVoice from '#lib/components/RoomVoice.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RoomMembers from '#lib/components/RoomMembers.svelte';
    import RoomShare from '#lib/components/RoomShare.svelte';
    import BastaSheet from '#lib/components/BastaSheet.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { BASTA, BASTA_ROOM, LIVE_VARIANTS, keyOf, linesOf, namedVariant } from '#lib/oulipo/basta-rules.js';
    import { SNEAK } from '#lib/oulipo/sneak-rules.js';
    import { post } from '#lib/api.js';
    import { ring } from '#lib/sound.js';
    import { newlyLocked, nothingLocked, sheetOpened } from '#lib/announce.js';
    import { toast } from '#lib/toasts.js';

    /** @typedef {import('#lib/oulipo/types.js').BastaRoomView} BastaRoomView */
    /** @typedef {import('#lib/oulipo/types.js').BastaRoomLine} BastaRoomLine */
    /** @typedef {'noRoom' | 'error' | 'removed' | 'join' | 'room'} Stage */
    /** @typedef {'idle' | 'countdown' | 'write' | 'watch' | 'judging' | 'scored'} Phase */
    /** @typedef {'' | 'join' | 'open' | 'close' | 'act'} Busy */
    /** @typedef {{ locale: import('#lib/oulipo/types.js').Lang, members: number, full: boolean, status: BastaRoomView['status'] }} Preview */

    let { data } = $props();

    // svelte-ignore state_referenced_locally
    const CODE = data.code;
    const HERE = '/basta/sala';
    const ROOM = `${HERE}/${CODE}`;
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(ROOM)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(ROOM)}`;

    /** The loader's answer, read once. */
    // svelte-ignore state_referenced_locally
    const start = {
        locale: data.locale,
        view: /** @type {BastaRoomView | null} */ (data.view ?? null),
        preview: /** @type {Preview | null} */ (data.preview ?? null),
        error: String(data.error ?? '')
    };

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        too_many_attempts: 'siege.too_many_attempts',
        too_many_rooms: 'siege.too_many_rooms',
        room_full: 'siege.room_full',
        no_room: 'sneak.no_room',
        no_round: 'duel.error',
        not_a_member: 'siege.not_a_member',
        not_host: 'sneak.not_host',
        no_member: 'sneak.no_member',
        host_here: 'sneak.host_here',
        already_host: 'sneak.you_run',
        round_open: 'sneak.next_open',
        nobody_here: 'sneak.next_alone',
        too_many_rounds: 'sneak.next_limit',
        bad_variant: 'basta.bad_variant',
        round_closed: 'basta.room_too_late',
        round_not_started: 'basta.room_too_early',
        not_in_round: 'basta.room_not_in'
    };

    const NEWS = new Set(['sneak.code_copied', 'sneak.link_copied']);

    /** Where the sheet of a round is kept in the player's own browser, one round apart from the next. @param {string} roundId */
    const sheetKey = (roundId) => `oulipo.party:sheet:basta:${CODE}:${roundId}`;
    /** What was kept of a sheet before this page was loaded, if anything. @param {string} roundId */
    function savedSheet(roundId) {
        try {
            const kept = JSON.parse(localStorage.getItem(sheetKey(roundId)) ?? 'null');
            return kept && typeof kept === 'object' ? /** @type {Record<string, string>} */ (kept) : {};
        } catch {
            return {};
        }
    }

    /** True once the room has said this player is no longer in it: they left it elsewhere, or were taken out. */
    let apart = $state(false);
    let view = $state(/** @type {BastaRoomView | null} */ (start.view));
    let failure = $state(start.error);
    /** The round the page shows. */
    let roundShown = $state(start.view?.round?.id ?? '');
    /** The sheet: in the browser it starts as whatever was kept, for this round. It starts so once. */
    // svelte-ignore state_referenced_locally
    let draft = $state(savedSheet(roundShown));
    let busy = $state(/** @type {Busy} */ (''));
    /** i18n key of the last message shown, and the player it names, if any. */
    let notice = $state('');
    let who = $state('');
    let pollTimer = $state(/** @type {number | undefined} */ (undefined));
    /** True while the room is being asked about, so that asks do not pile up. */
    let asking = false;
    /** True once the clock has sent the sheet, so that it is not sent again with every tick. */
    let sentByClock = false;
    /** How far the server's clock is from this page's, in milliseconds. */
    let offset = $state(start.view ? start.view.now - Date.now() : 0);
    /** This page's reading of the time, moved while the page must act at an instant. */
    let clock = $state(Date.now());
    /** The sheet and its letter, to bring to the top of the screen when the clock starts. @type {HTMLElement | undefined} */
    let stageEl = $state();
    /** The sheet on the page, to put the cursor on its first line when the clock starts. @type {BastaSheet | undefined} */
    let sheet = $state();

    const stage = $derived.by(() => {
        if (apart) return /** @type {Stage} */ ('removed');
        if (failure) return /** @type {Stage} */ ('error');
        if (!view) return start.preview ? /** @type {Stage} */ ('join') : /** @type {Stage} */ ('noRoom');
        return /** @type {Stage} */ ('room');
    });

    const round = $derived(view?.round ?? null);
    /** The variant of the round shown. */
    const variant = $derived.by(() => (round ? namedVariant(round.variant) : null));
    /** The lines of that variant's sheet, for the name of each line of a table. */
    const lines = $derived(variant ? linesOf(variant) : []);
    /** Whether the round's clock has begun, by the server's clock as this page reads it. */
    const begun = $derived(round ? clock + offset >= round.startsAt : false);
    /** Whole seconds before the letter appears. */
    const toStart = $derived(round ? Math.max(0, Math.ceil((round.startsAt - (clock + offset)) / 1000)) : 0);
    /** Whole seconds left on the clock, for the eye. */
    const left = $derived(round ? Math.max(0, Math.ceil((round.endsAt - (clock + offset)) / 1000)) : 0);
    /** The round's letter: told by the server from just before the start, and shown at it. */
    const letter = $derived(round && round.letter && begun ? round.letter : '');
    const forbidden = $derived(round && round.letter && begun ? round.forbidden : '');
    /** The clock counts: from the opening of the round to its end. */
    const counting = $derived(view?.status === 'countdown' || view?.status === 'playing');

    /** Where the round stands for this page. */
    const phase = $derived.by(() => {
        if (!view?.round) return /** @type {Phase} */ ('idle');
        if (view.status === 'countdown' || view.status === 'playing') {
            if (!begun || !letter) return /** @type {Phase} */ ('countdown');
            return view.round.inRound && !view.round.mine?.closed ? /** @type {Phase} */ ('write') : /** @type {Phase} */ ('watch');
        }
        return /** @type {Phase} */ (view.status);
    });

    /** What the variant asks of every answer, with the round's letter in it. The classic says it in its lines and in its help. */
    const ruleLine = $derived(variant && variant.id !== 'classico' ? fill($t(`basta.rule_${keyOf(variant.id)}`), { letter, forbidden: forbidden.toUpperCase() }) : '');

    /** The room's list, as RoomMembers shows it: each with what they are doing in the round. */
    const roster = $derived(
        (view?.members ?? []).map((member) => {
            const closed = Boolean(view?.round?.players.find((one) => one.userId === member.userId)?.closed);
            const playing = phase === 'countdown' || phase === 'write' || phase === 'watch';
            return {
                userId: member.userId,
                name: member.name,
                host: member.host,
                mine: member.mine,
                here: member.here,
                locked: playing && member.playing && closed,
                state: !member.here
                    ? $t('sneak.away')
                    : !playing
                      ? ''
                      : member.playing
                        ? $t(closed ? 'basta.room_sheet_closed' : 'basta.room_writing')
                        : $t('sneak.not_playing')
            };
        })
    );

    /** Whoever would run the room if this player left it. */
    const afterMe = $derived(view?.members.find((one) => !one.mine) ?? null);

    /** A number with its sign, the way the games show one. @param {number} n */
    const signed = (n) => (n > 0 ? `+${n}` : String(n));

    /** Several names as one line says them: this one, that one and the other. @param {string[]} names */
    const together = (names) => new Intl.ListFormat(start.locale, { style: 'long', type: 'conjunction' }).format(names);
    /** The key of the text that names a line of the sheet. @param {string} id */
    const labelOf = (id) => lines.find((line) => line.id === id)?.label ?? '';

    /** The words of a message, with its numbers and names filled in. @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            n: key === 'siege.too_many_rooms' ? SNEAK.roomsPerMember : SNEAK.maxPlayers,
            code: CODE,
            name: who,
            limit: BASTA_ROOM.roundsPerDay
        });
    }

    /** Call one of the room's endpoints. @param {string} path @param {unknown} [body] */
    const call = (path, body) => post(`/api/basta/room/${path}`, body);

    /** Who has closed a sheet, as this page has seen it: a sheet closed while the page is open is said at the foot of the page. */
    const lockedSeen = nothingLocked();

    /**
     * Take the room as the server now gives it, and give it back as what it
     * is. A round of another number starts from nothing but what was kept of
     * its own sheet.
     * @param {any} payload */
    function take(payload) {
        const id = String(payload?.round?.id ?? '');
        if (id !== roundShown) {
            roundShown = id;
            sentByClock = false;
            draft = savedSheet(id);
            notice = '';
        }
        view = payload;
        // A sheet closed by another while this page is open is said at the foot of the page.
        /** @type {{ userId: string, name: string, mine?: boolean }[]} */
        const others = payload?.members ?? [];
        /** @type {{ userId: string, closed?: boolean }[]} */
        const played = payload?.round?.players ?? [];
        const sheets = played.map((one) => {
            const who = others.find((member) => member.userId === one.userId);
            return { userId: String(one.userId), name: String(who?.name ?? ''), locked: Boolean(one.closed), mine: Boolean(who?.mine) };
        });
        for (const name of newlyLocked(sheets, lockedSeen, id)) toast(fill($t('toast.closed'), { name }));
        offset = Number(payload?.now ?? Date.now()) - Date.now();
        clock = Date.now();
        return /** @type {BastaRoomView} */ (payload);
    }

    /** The room has said this player is no longer in it. */
    function setApart() {
        stopPolling();
        apart = true;
    }

    const stopPolling = () => {
        window.clearTimeout(pollTimer);
        pollTimer = undefined;
    };

    /** Ask again when it is time: at the start of the round, soon while it is under way or being read, and now and then once it is over. */
    function askAgain() {
        stopPolling();
        if (!view || apart || failure) return;
        let wait = -1;
        if (phase === 'countdown') {
            // The letter is asked for just before the start, so that every page can show it at the start.
            wait = Math.max(0, (view.round?.startsAt ?? 0) - BASTA_ROOM.leadMs / 2 - (clock + offset));
        } else if (phase === 'write') {
            // Nothing of the round can change for whoever is still writing, but they may be taken out of the room.
            wait = BASTA_ROOM.writingPollMs;
        } else if (phase === 'watch' || phase === 'judging') {
            wait = 2000;
        } else {
            // With another player's page open, soon: a round may be opened at any moment. Alone, seldom.
            wait = view.members.some((one) => !one.mine && one.here) ? SNEAK.pollMs : SNEAK.idlePollMs;
        }
        if (wait >= 0) pollTimer = window.setTimeout(ask, wait);
    }

    /**
     * Ask how the room stands, and go on asking while the page is open: to
     * learn of a round opened, of a sheet closed, of who runs the room, and of
     * having been taken out. A hidden tab does not ask; it starts again when
     * it is shown.
     */
    async function ask() {
        pollTimer = undefined;
        // Another ask is on its way, the tab is hidden, or an action is speaking for the page: each of them asks again when it is done.
        if (apart || failure || asking || document.hidden || busy !== '') return;
        asking = true;
        try {
            const { ok, payload } = await call('state', { code: CODE });
            if (ok && payload?.code) take(payload);
            else failed(String(payload?.error ?? ''));
        } finally {
            asking = false;
        }
        askAgain();
    }

    /** The room refused, or failed: said in words. Only a room that is no longer there, or that one is no longer in, stops the asking. @param {string} error */
    function failed(error) {
        if (error === 'not_a_member') return setApart();
        if (error === 'no_room') {
            stopPolling();
            failure = 'sneak.no_room';
            return;
        }
        notice = ERROR_KEYS[error] ?? 'duel.error';
    }

    /** The page's first ask: it carries the round as far as it will go. */
    async function refresh() {
        const { ok, payload } = await call('state', { code: CODE });
        if (ok && payload?.code) {
            take(payload);
            askAgain();
        } else {
            failed(String(payload?.error ?? ''));
        }
    }

    /** Enter the room. Whoever comes in while a round is under way plays the next one. */
    async function enter() {
        busy = 'join';
        notice = '';
        const { ok, payload } = await call('join', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            askAgain();
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    /** Open the room's next round in a variant: anybody in the room may. @param {import('#lib/oulipo/basta-rules.js').Variant} one */
    async function openRound(one) {
        if (busy !== '') return;
        busy = 'open';
        notice = '';
        const { ok, payload } = await call('open', { code: CODE, variant: one.id });
        busy = '';
        if (ok && payload?.code) take(payload);
        else failed(String(payload?.error ?? ''));
        askAgain();
    }

    /** True while a sheet is on its way to the room, so that a second asking — the clock under a button — waits for it and is not lost. */
    let sending = false;
    /** A sheet that waits to be sent: asked for while a sending or another act was on its way. @type {Record<string, string> | null} */
    let waiting = null;

    /**
     * An answer that does not come in time is no answer: the page lets go of
     * a call that says nothing, and will try again. `post` never throws, so
     * the promise left behind is only ever late.
     * @param {Promise<{ ok: boolean, payload: any }>} call
     * @param {number} ms
     */
    const within = (call, ms) =>
        new Promise((resolve) => {
            const timer = window.setTimeout(() => resolve({ ok: false, payload: { error: 'slow' } }), ms);
            call.then(
                (answer) => {
                    window.clearTimeout(timer);
                    resolve(answer);
                },
                () => {
                    window.clearTimeout(timer);
                    resolve({ ok: false, payload: { error: 'slow' } });
                }
            );
        });

    /** Whether the round shown still takes this player's sheet: the grace after its clock is not spent. @param {{ id: string, endsAt: number }} shown */
    const takesSheets = (shown) => clock + offset < shown.endsAt + BASTA_ROOM.graceSeconds * 1000;

    /**
     * Close this player's sheet with what is on it: by «¡Basta!» before the
     * clock, or by the clock itself. Only their own: the others keep their
     * whole minute. A sending that does not take — a road that says nothing,
     * an answer that did not come, another act on its way — is tried again
     * while the round still takes sheets, and said in words meanwhile: a
     * sheet is never dropped in silence, for on a telephone it is a minute of
     * typing (on 2027-01-01 one was, and its writer was told nothing).
     * @param {Record<string, string>} sent
     */
    async function close(sent) {
        const shown = view?.round;
        if (!shown || shown.mine?.closed) return;
        // Something else is on its way for this page: the sheet waits for it.
        if (sending || busy !== '') {
            waiting = sent;
            window.setTimeout(() => {
                if (!waiting) return;
                const next = waiting;
                waiting = null;
                const now = view?.round;
                if (!now || now.id !== shown.id || now.mine?.closed) return;
                if (!takesSheets(now)) {
                    notice = 'basta.room_too_late';
                    return;
                }
                void close(next);
            }, BASTA_ROOM.retryMs);
            return;
        }
        sending = true;
        busy = 'close';
        const used = Math.max(1, Math.min(shown.seconds, Math.round((clock + offset - shown.startsAt) / 1000)));
        const { ok, payload } = await within(call('close', { code: CODE, roundId: shown.id, answers: sent, seconds: used }), BASTA_ROOM.callMs);
        sending = false;
        busy = '';
        let again = false;
        if (ok && payload?.code) {
            take(payload);
            draft = {};
            notice = '';
        } else if (payload?.error === 'not_a_member') {
            setApart();
        } else {
            // A sheet that came too late, or a round that is not this player's, is read off the room as it now stands; anything else is worth trying again.
            const settled = ['round_closed', 'round_not_started', 'not_in_round', 'no_round'].includes(String(payload?.error));
            again = !settled;
            notice = again ? 'basta.room_sending' : (ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error');
            await ask();
        }
        askAgain();
        // The sheet is sent again while the round still takes it: the one that waited, or this one.
        if (waiting || again) {
            const next = waiting ?? sent;
            waiting = null;
            window.setTimeout(() => {
                const now = view?.round;
                if (!now || now.id !== shown.id || now.mine?.closed) return;
                if (!takesSheets(now)) {
                    notice = 'basta.room_too_late';
                    return;
                }
                void close(next);
            }, BASTA_ROOM.retryMs);
        }
    }

    async function leave() {
        // Whoever runs the room says who will run it after them.
        const ask = view?.host && afterMe ? fill($t('sneak.leave_run'), { name: afterMe.name }) : $t('siege.leave_confirm');
        if (!window.confirm(ask)) return;
        busy = 'act';
        const { ok, payload } = await call('leave', { code: CODE });
        busy = '';
        if (ok) goto('/basta', { state: { left: true } });
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Take a player out of the room, as whoever runs it may: a sheet of theirs not closed goes with them. @param {{ userId: string, name: string }} member */
    async function kickOne(member) {
        if (!window.confirm(fill($t('sneak.kick_confirm'), { name: member.name }))) return;
        busy = 'act';
        const { ok, payload } = await call('kick', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    /** Hand the room to another of its players. @param {{ userId: string, name: string }} member */
    async function handTo(member) {
        if (!window.confirm(fill($t('sneak.hand_confirm'), { name: member.name }))) return;
        busy = 'act';
        const { ok, payload } = await call('host', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            who = member.name;
            notice = 'sneak.handed';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    /** Take the room from whoever ran it and has not been seen for a while. */
    async function takeOver() {
        if (!window.confirm($t('sneak.take_confirm'))) return;
        busy = 'act';
        const { ok, payload } = await call('host', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            notice = 'sneak.taken';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    async function copyCode() {
        try {
            await navigator.clipboard.writeText(CODE);
            notice = 'sneak.code_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(`${location.origin}${ROOM}`);
            notice = 'sneak.link_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    // Kept as it is written, under its round; nothing leaves the browser for it until the sheet is closed.
    $effect(() => {
        if (!roundShown) return;
        const key = sheetKey(roundShown);
        const written = draft;
        try {
            if (Object.values(written).some((word) => word.trim())) localStorage.setItem(key, JSON.stringify(written));
            else localStorage.removeItem(key);
        } catch {
            // A browser that refuses storage keeps nothing; the rest works.
        }
    });

    // The page's clock moves while a round counts, so that the letter appears, and the sheet closes, at the server's instant.
    $effect(() => {
        if (!counting) return;
        const ticker = window.setInterval(() => {
            clock = Date.now();
            if (phase === 'write' && left <= 0 && !sentByClock) {
                sentByClock = true;
                ring('end');
                void close(draft);
            }
        }, 100);
        clock = Date.now();
        return () => window.clearInterval(ticker);
    });

    // When the clock begins for this page, it says so aloud, the cursor is on the first line, and the sheet is at the top of the screen where it does not fit whole.
    $effect(() => {
        if (phase !== 'write') return;
        ring('open');
        sheetOpened();
        void sheet?.begin();
        tick().then(() => {
            const box = stageEl?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > window.innerHeight)) stageEl?.scrollIntoView({ block: 'start' });
        });
    });

    const onVisibility = () => {
        if (document.hidden) return;
        // A page that comes back after its clock was spent sends its sheet at once: a page in the background does not tick.
        if (phase === 'write' && left <= 0 && !sentByClock) {
            sentByClock = true;
            void close(draft);
        }
        void ask();
    };

    onMount(() => {
        // Asking counts the player's page as open, so the page asks only once it is: a page merely drawn never did.
        if (stage === 'room') void refresh();
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            stopPolling();
            document.removeEventListener('visibilitychange', onVisibility);
        };
    });
</script>

<svelte:head>
    <title>{$t('hub.basta_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page basta-page">
    <GameBar game="basta" />

    <!-- Whoever is in the room has its chat at hand. -->
    {#if view}
        <RoomChat code={CODE} locale={view.locale ?? start.locale} />
    {/if}

    <header class="head basta-head">
        <GameIcon icon="basta" size={96} />
        <div>
            <h1>{$t('hub.basta_title')}</h1>
            {#if view}
                <p class="tagline">{fill($t('sneak.code'), { code: view.code })}</p>
            {:else}
                <p class="tagline">{$t('basta.room_tagline')}</p>
            {/if}
        </div>
    </header>

    {#if stage === 'join' && notice}
        <p class="notice" aria-live="polite">{noticeText(notice)}</p>
    {/if}

    <!-- Whoever is in the room may speak and hear the others (RoomVoice.svelte), through every stage of a round. -->
    {#if view && !apart && !failure}
        <RoomVoice code={CODE} />
    {/if}

    {#if stage === 'noRoom' || stage === 'error' || stage === 'removed'}
        <section class="glass-surface card center">
            <p class="lead">{$t(stage === 'error' ? failure : stage === 'removed' ? 'sneak.removed' : 'sneak.no_room')}</p>
            <div class="row">
                <a class="btn-secondary" href="/basta">{$t('basta.back_to_game')}</a>
            </div>
        </section>
    {:else if stage === 'join'}
        <section class="glass-surface card center">
            <h2><GameIcon icon="basta" />{$t('sneak.join_room_title')}</h2>
            <p class="lead">
                {fill($t('sneak.join_room_body'), {
                    n: start.preview?.members ?? 0,
                    max: SNEAK.maxPlayers,
                    lang: $t(`siege.lang.${start.preview?.locale ?? 'en'}`)
                })}
            </p>
            {#if start.preview?.status && start.preview.status !== 'idle' && start.preview.status !== 'scored'}
                <p class="note">{$t('basta.room_join_late')}</p>
            {/if}
            <details class="howto left">
                <summary>{$t('basta.room_how_title')}</summary>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('basta.room_rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('basta.room_rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('basta.room_rule_3')}</p></li>
                </ol>
                <p class="note">{fill($t('basta.room_rule_note'), { limit: BASTA_ROOM.roundsPerDay })}</p>
            </details>
            <div class="row">
                <button class="btn-primary big" type="button" onclick={enter} disabled={busy !== '' || start.preview?.full === true}>
                    {busy === 'join' ? '…' : $t('siege.join')}
                </button>
            </div>
            {#if start.preview?.full}<p class="note">{$t('siege.room_full')}</p>{/if}
        </section>
    {:else if view}
        <!-- The room: its code, and who is in. -->
        <section class="glass-surface card">
            <div class="room-head">
                <div>
                    {#if view.round}
                        <p class="eyebrow">
                            {fill($t('sneak.round'), { no: view.round.no })}{' '}{#if variant}· {$t(variant.name)}{/if}
                        </p>
                    {/if}
                    <p class="code">{view.code}</p>
                </div>
                <div class="row actions">
                    <button class="btn-secondary small" type="button" onclick={copyCode} disabled={busy !== ''}>
                        {$t('siege.copy_code')}
                    </button>
                    <button class="btn-secondary small" type="button" onclick={copyLink} disabled={busy !== ''}>
                        {$t('siege.copy_link')}
                    </button>
                    <!-- The code, shared from here (RoomShare.svelte): the phone's own sheet of sharing with the game, the code and the address. -->
                    <RoomShare code={CODE} path={ROOM} game="hub.basta_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
                    {#if view.canTakeHost}
                        <button class="btn-secondary small" type="button" onclick={takeOver} disabled={busy !== ''}>
                            {$t('sneak.take')}
                        </button>
                    {/if}
                    <button class="btn-secondary small" type="button" onclick={leave} disabled={busy !== ''}>
                        {$t('siege.leave')}
                    </button>
                </div>
            </div>
            {#if phase !== 'write' && notice}
                <p class="notice" class:news={NEWS.has(notice)} aria-live="polite">{noticeText(notice)}</p>
            {/if}
            {#if view.locale !== start.locale}
                <p class="note">{fill($t('sneak.room_language'), { lang: $t(`siege.lang.${view.locale}`) })}</p>
            {/if}
            {#if view.host}
                <p class="note">{$t('sneak.you_run')}</p>
            {/if}
            <!-- Everyone in the room, in the order they entered it; whoever runs it may act on any other (RoomMembers.svelte). -->
            <RoomMembers members={roster} runs={view.host} {busy} onhand={handTo} onkick={kickOne} />
        </section>

        {#if phase === 'countdown' || phase === 'write' || phase === 'watch'}
            {#if variant && round}
                <!-- ── The round: its letter on its tile, the one clock of the table, and the sheet ── -->
                <section class="paper-stage basta-stage" class:live={phase === 'write'} bind:this={stageEl} aria-label={$t('basta.room_letter_label')}>
                    <div class="basta-banner">
                        <span class="basta-tile" aria-hidden="true"><span>{letter || '·'}</span></span>
                        <div class="basta-banner-text">
                            {#if phase === 'countdown'}
                                <h2>{$t(variant.name)}</h2>
                                <p class="basta-clock" role="timer" aria-live="off">{fill($t(toStart === 1 ? 'basta.room_starts_one' : 'basta.room_starts_in'), { n: toStart })}</p>
                            {:else if ruleLine}
                                <!-- While the clock runs, the rule stands where the letter's name was: the tile says the letter. -->
                                <h2 class="basta-rule-title">{ruleLine}</h2>
                                <p class="basta-clock" class:low={left <= 10} role="timer" aria-live="off">
                                    {fill($t(left === 1 ? 'basta.clock_label_one' : 'basta.clock_label'), { n: left })}
                                </p>
                            {:else}
                                <h2>{$t('basta.room_letter_label')}</h2>
                                <p class="basta-clock" class:low={left <= 10} role="timer" aria-live="off">
                                    {fill($t(left === 1 ? 'basta.clock_label_one' : 'basta.clock_label'), { n: left })}
                                </p>
                            {/if}
                        </div>
                    </div>

                    {#if phase === 'write'}
                        <BastaSheet {variant} {letter} {forbidden} kept={draft} onchange={(written) => (draft = written)} onclose={close} />
                        {#if notice}<p class="notice" aria-live="assertive">{noticeText(notice)}</p>{/if}
                    {:else if round.mine?.closed}
                        <!-- Closed already: what was written stays on the page, and waits with its writer. -->
                        <BastaSheet {variant} {letter} {forbidden} kept={round.mine.answers} disabled onclose={close} />
                        <p class="basta-waiting" aria-live="polite">{$t('basta.room_closed')}</p>
                    {:else}
                        <BastaSheet {variant} {letter} {forbidden} disabled onclose={close} />
                        {#if phase === 'watch'}
                            <p class="basta-waiting" aria-live="polite">{$t('basta.room_not_in')}</p>
                        {/if}
                    {/if}
                </section>
            {/if}
        {:else if phase === 'judging'}
            <section class="glass-surface card center">
                <p class="waiting"><span class="dot" aria-hidden="true"></span>{$t('basta.room_judging')}</p>
            </section>
        {/if}

        {#if phase === 'scored' && round?.table}
            {@const table = round.table}
            <!-- ── The table: who took what from the round ── -->
            <section class="glass-surface card basta-result" aria-label={$t('basta.room_standings')}>
                <div class="basta-result-head">
                    <span class="basta-tile" aria-hidden="true"><span>{round.letter}</span></span>
                    <div>
                        {#if variant}<p class="basta-variant-name">{$t(variant.name)}</p>{/if}
                        <p class="basta-score">{$t('basta.room_standings')}</p>
                    </div>
                </div>
                <ol class="board by-room" data-win={table.standings.length > 1 && table.standings[0]?.mine ? 'true' : 'false'}>
                    {#each table.standings as one, i (one.userId)}
                        <li class:mine={one.mine} data-rank={i + 1}>
                            <span class="rank">{i + 1}</span>
                            <span class="name">
                                {one.name}
                                {#if one.mine}<small class="you"> · {$t('duel.you')}</small>{/if}
                            </span>
                            <span class="pts">{fill($t(one.score === 1 ? 'basta.points_one' : 'basta.points_many'), { n: one.score })}</span>
                        </li>
                    {/each}
                </ol>
                {#if !round.gulliver}
                    <p class="note">{$t('basta.room_no_sheet')}</p>
                {/if}
                {#if round.mine}
                    <div class="room-share">
                        <ShareDiscord game="basta-room" code={CODE} />
                    </div>
                {/if}
            </section>

            <!-- ── Every sheet, this player's first: what was written, what stood, who else wrote it ── -->
            {#each table.sheets as shown (shown.userId)}
                <section class="glass-surface card basta-result" aria-label={fill($t('basta.room_sheet_of'), { name: shown.name })}>
                    <div class="basta-result-head">
                        <div>
                            <h2 class="room-sheet-name">
                                {fill($t('basta.room_sheet_of'), { name: shown.name })}
                                {#if shown.mine}<small> · {$t('duel.you')}</small>{/if}
                            </h2>
                            <p class="basta-score">{fill($t(shown.score === 1 ? 'basta.points_one' : 'basta.points_many'), { n: shown.score })}</p>
                            {#if shown.unread}<p class="note">{$t('basta.room_unread')}</p>{/if}
                            {#if !shown.closed}<p class="note">{$t('basta.room_not_closed')}</p>{/if}
                        </div>
                    </div>
                    <ol class="basta-lines">
                        {#each shown.rows as row (row.id)}
                            <li class:basta-stands={row.valid} class:basta-fails={!row.valid}>
                                <span class="basta-line-category">{$t(labelOf(row.id))}</span>
                                <span class="basta-line-word">{row.word || $t('basta.blank')}</span>
                                <span class="basta-line-said">
                                    <b class="basta-chip" class:stands={row.valid} class:fails={!row.valid}>
                                        {row.valid ? $t('basta.valid') : $t('basta.invalid')}
                                    </b>
                                    {#if row.fault === 'not_letter'}
                                        <span>{fill($t('basta.fault_not_letter'), { letter: round.letter })}</span>
                                    {:else if row.fault === 'not_end'}
                                        <span>{fill($t('basta.fault_not_end'), { letter: round.letter })}</span>
                                    {:else if row.fault === 'forbidden'}
                                        <span>{fill($t('basta.fault_forbidden'), { letter: round.forbidden.toUpperCase() })}</span>
                                    {:else if row.fault === 'not_five'}
                                        <span>{$t('basta.fault_not_five')}</span>
                                    {:else if row.fault === 'repeated'}
                                        <span>{$t('basta.fault_repeated')}</span>
                                    {:else if row.fault === '' && !row.valid}
                                        <!-- He may stop a word without saying why; the line still says something. -->
                                        <span>{row.why || $t('basta.why_none')}</span>
                                    {/if}
                                </span>
                                <span class="basta-line-table">
                                    {#if round.gulliver}
                                        {#if row.gulliver}
                                            {fill($t('basta.gulliver_wrote'), { word: row.gulliver })}
                                        {:else}
                                            {$t('basta.gulliver_none')}
                                        {/if}
                                    {/if}
                                    {#if row.valid}
                                        {' '}
                                        {#if row.also.length === 0}
                                            {$t('basta.room_nobody')}
                                        {:else}
                                            {fill($t('basta.room_also'), { names: together(row.also) })}
                                        {/if}
                                    {/if}
                                </span>
                                <b class="basta-line-points" class:alone={row.points >= BASTA.points.alone}>
                                    {fill($t(row.points === 1 ? 'basta.points_one' : 'basta.points_many'), { n: row.points })}
                                </b>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/each}

            {#if table.gulliver}
                <!-- ── His own sheet, scored as any other ── -->
                <section class="glass-surface card basta-result" aria-label={$t('basta.room_his_sheet')}>
                    <div class="basta-result-head">
                        <div>
                            <h2 class="room-sheet-name">{$t('basta.room_his_sheet')}</h2>
                            <p class="basta-score">{fill($t(table.gulliver.score === 1 ? 'basta.points_one' : 'basta.points_many'), { n: table.gulliver.score })}</p>
                        </div>
                    </div>
                    <ol class="basta-lines">
                        {#each table.gulliver.rows as row (row.id)}
                            <li class:basta-stands={row.valid} class:basta-fails={!row.valid}>
                                <span class="basta-line-category">{$t(labelOf(row.id))}</span>
                                <span class="basta-line-word">{row.word || $t('basta.blank')}</span>
                                <!-- His own sheet is read as any other: what he was not let pass is said here too. -->
                                <span class="basta-line-said">
                                    <b class="basta-chip" class:stands={row.valid} class:fails={!row.valid}>{row.valid ? $t('basta.valid') : $t('basta.invalid')}</b>
                                    {#if !row.valid}<span>{row.why || $t('basta.why_none')}</span>{/if}
                                </span>
                                <span class="basta-line-table">
                                    {#if row.valid}
                                        {#if row.also.length === 0}
                                            {$t('basta.room_nobody')}
                                        {:else}
                                            {fill($t('basta.room_also'), { names: together(row.also) })}
                                        {/if}
                                    {/if}
                                </span>
                                <b class="basta-line-points" class:alone={row.points >= BASTA.points.alone}>
                                    {fill($t(row.points === 1 ? 'basta.points_one' : 'basta.points_many'), { n: row.points })}
                                </b>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}
        {/if}

        {#if phase === 'idle' || phase === 'scored'}
            <!-- ── The wall: a round opens in the variant whoever picks chooses ── -->
            <section class="glass-surface card" id="wall">
                <p class="lead">{$t(view.round ? 'basta.room_pick_next' : 'basta.room_pick_first')}</p>
                <p class="note">{$t('basta.room_pick_note')}</p>
                {#if view.nextWhy}
                    <p class="note">{fill($t(view.nextWhy === 'alone' ? 'sneak.next_alone' : 'sneak.next_limit'), { limit: BASTA_ROOM.roundsPerDay })}</p>
                {/if}
                <div class="basta-wall pick" role="group" aria-label={$t('basta.wall_label')}>
                    {#each LIVE_VARIANTS as one (one.id)}
                        <button class="basta-variant" type="button" onclick={() => openRound(one)} disabled={!view.canOpen || busy !== ''}>
                            <strong>{$t(one.name)}</strong>
                            <small class="idle">{$t(one.short ?? '')}</small>
                        </button>
                    {/each}
                </div>
            </section>

            {#if view.tally.length}
                <section class="glass-surface card board-card">
                    <h2><GameIcon icon="board" size={32} />{$t('basta.room_tally')}</h2>
                    <p class="note">{$t('basta.room_tally_note')}</p>
                    <ol class="board by-basta">
                        {#each view.tally as one, i (one.userId)}
                            <li class:mine={one.mine} data-rank={i + 1}>
                                <span class="rank">{i + 1}</span>
                                <span class="name">
                                    {one.name}
                                    {#if one.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                                </span>
                                <span class="smuggle-standing">
                                    <b>{one.score}</b>
                                    <small>{fill($t(one.rounds === 1 ? 'basta.room_round_one' : 'basta.room_rounds'), { n: one.rounds })}</small>
                                </span>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}

            {#if view.earlier.length}
                <section class="glass-surface card board-card">
                    <h2>{$t('sneak.earlier_title')}</h2>
                    <ol class="board earlier">
                        {#each view.earlier as one (one.no)}
                            <li>
                                <span class="name">{fill($t('sneak.round'), { no: one.no })} · {$t(namedVariant(one.variant)?.name ?? '')} · {one.letter}</span>
                                <span class="pts">{one.score === null ? $t('sneak.did_not_play') : signed(one.score)}</span>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}
        {/if}

        {#if !data.signedIn}
            <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                <p>{$t('basta.room_guest_nudge')}</p>
                <div class="signin-links">
                    <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                    <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                </div>
            </div>
        {/if}
    {/if}
</div>

<style>
    /* The wall of a room is a way to open a round, not a strip to travel: its tiles give what they have to the card's width. */
    .pick {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
        width: auto;
        margin-top: 0.9rem;
    }
    .pick .basta-variant {
        cursor: pointer;
        font: inherit;
        text-align: left;
    }
    .pick .basta-variant:hover:not(:disabled),
    .pick .basta-variant:focus-visible {
        border-color: var(--tint);
        background: color-mix(in srgb, var(--tint) 12%, var(--surface));
        transform: translateY(-1px);
    }
    .pick .basta-variant:disabled {
        opacity: 0.55;
        cursor: default;
    }
    /* The standings of a round: a place, a name, and the points. */
    .board.by-room li {
        grid-template-columns: 2rem minmax(0, 1fr) auto;
    }
    .board.by-room .pts {
        font-variant-numeric: tabular-nums;
    }
    /* A sheet's name over its lines, with no tile beside it. */
    .room-sheet-name {
        margin: 0 0 0.15rem;
        font-family: var(--font-heading);
        font-size: 1.15rem;
        font-weight: 800;
        color: var(--text);
    }
    .room-sheet-name small {
        font-weight: 700;
        color: var(--accent);
    }
    /* Rounds before this one: a name and a score, with no rank to make room for. */
    .board.earlier li {
        grid-template-columns: minmax(0, 1fr) auto;
    }
    .board.earlier .name {
        white-space: nowrap;
    }
    /* A centred card that holds the rules keeps them left-aligned inside. */
    .howto.left {
        text-align: left;
    }
    .room-share {
        margin-top: 0.85rem;
    }
</style>
