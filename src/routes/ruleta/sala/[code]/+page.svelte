<!-- src/routes/ruleta/sala/[code]/+page.svelte
     A room of Ruleta: the same wheel, played in turn. Whoever is in the room
     may open a round, by two with the room open at least; Gulliver writes its
     phrase under a secret restriction. The players spin the wheel one after
     another, in the order they entered the room; a letter found keeps the turn
     and is worth points, and saying the phrase or naming the secret ends the
     round. A turn passes by itself when its time is spent. Whoever runs the
     room may close the round.

     The room itself — its code, who is in it, who runs it — is as Sneakle's,
     Basta's and Miroir's. The page asks after the room while it is open.
     Leaving the room takes the player back to /ruleta, where the door stands
     in the header and the room they left is no longer a chip. -->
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
    import RuletaTiles from '#lib/components/RuletaTiles.svelte';
    import RuletaWheel from '#lib/components/RuletaWheel.svelte';
    import RuletaGuess from '#lib/components/RuletaGuess.svelte';
    import { resultCame } from '#lib/announce.js';
    import { intoView } from '#lib/into-view.js';
    import { SLICES, allowedLetters, isSlice, kindOf, sliceOf } from '#lib/oulipo/ruleta-rules.js';
    import { REVEAL, revealFrom } from '#lib/oulipo/ruleta-reveal.js';
    import { ROOM, bonusOf, valueOf } from '#lib/oulipo/ruleta-room-rules.js';
    import { SNEAK } from '#lib/oulipo/sneak-rules.js';
    import { REST_MS, SPIN_MS, angleOf, angleTo, colourOf, turnTo } from '#lib/oulipo/ruleta-wheel.js';
    import { post } from '#lib/api.js';
    import { toast } from '#lib/toasts.js';
    import { ring } from '#lib/sound.js';

    /** @typedef {import('#lib/oulipo/types.js').RuletaRoomView} RuletaRoomView */
    /** @typedef {NonNullable<RuletaRoomView['round']>} Round */
    /** @typedef {import('#lib/oulipo/types.js').RuletaRoomMoveView} Move */
    /** @typedef {'noRoom' | 'error' | 'removed' | 'join' | 'room'} Stage */
    /** @typedef {RuletaRoomView['status']} Phase */
    /** @typedef {'' | 'join' | 'open' | 'ask' | 'say' | 'close' | 'act'} Busy */
    /** @typedef {{ locale: import('#lib/oulipo/types.js').Lang, members: number, full: boolean, status: Phase }} Preview */

    let { data } = $props();

    // svelte-ignore state_referenced_locally
    const CODE = data.code;
    const HERE = '/ruleta/sala';
    const ROOM_URL = `${HERE}/${CODE}`;
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(ROOM_URL)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(ROOM_URL)}`;

    /** The loader's answer, read once. */
    // svelte-ignore state_referenced_locally
    const start = {
        locale: data.locale,
        view: /** @type {RuletaRoomView | null} */ (data.view ?? null),
        preview: /** @type {Preview | null} */ (data.preview ?? null),
        error: String(data.error ?? '')
    };
    /** The room's language as the loader gave it: the wheel and the secrets go by it. */
    // svelte-ignore state_referenced_locally
    const startLang = start.view?.locale ?? start.preview?.locale ?? start.locale;
    const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    /** The slice that waited for the room when the page was loaded, if one did: the wheel waits on it still. */
    // svelte-ignore state_referenced_locally
    const sliceAtLoad = String(start.view?.round?.slice ?? '');

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        too_many_attempts: 'siege.too_many_attempts',
        too_many_rooms: 'siege.too_many_rooms',
        room_full: 'siege.room_full',
        no_room: 'sneak.no_room',
        no_round: 'ruleta.room_round_over',
        not_a_member: 'siege.not_a_member',
        not_host: 'sneak.not_host',
        no_member: 'sneak.no_member',
        host_here: 'sneak.host_here',
        already_host: 'sneak.you_run',
        round_open: 'sneak.next_open',
        nobody_here: 'sneak.next_alone',
        too_many_rounds: 'sneak.next_limit',
        round_over: 'ruleta.room_round_over',
        not_your_turn: 'ruleta.room_turn_lost',
        slice_waiting: 'ruleta.room_slice_waiting',
        spin_first: 'ruleta.no_slice',
        letter_not_allowed: 'ruleta.not_allowed',
        bad_letter: 'ruleta.not_allowed',
        letter_again: 'ruleta.room_asked_again',
        bad_guess: 'duel.error',
        verdict_standing: 'ruleta.room_verdict_standing',
        no_phrase: 'ruleta.writing_failed',
        no_engine: 'ruleta.writing_failed',
        day_failed: 'ruleta.writing_failed'
    };

    const NEWS = new Set(['sneak.code_copied', 'sneak.link_copied', 'ruleta.room_notice_found', 'ruleta.room_notice_kept']);

    /** True once the room has said this player is no longer in it: they left it elsewhere, or were taken out. */
    let apart = $state(false);
    let view = $state(/** @type {RuletaRoomView | null} */ (start.view));
    let failure = $state(start.error);
    /** The round, the slice that waits and whose turn it is, as the page last showed them. */
    let roundShown = $state(start.view?.round?.id ?? '');
    let phaseShown = $state(/** @type {Phase} */ (start.view?.status ?? 'idle'));
    let sliceShown = $state(sliceAtLoad);
    let turnShown = $state(String(start.view?.round?.turn?.userId ?? ''));
    /** The slice the wheel has come to rest on, to be told once it has; '' while it turns or none waits. A slice that waited when the page was loaded waits still. */
    let landed = $state(sliceAtLoad);
    /** The turns of the wheel, clockwise, as it stands: on the slice that waits, if one does. */
    let wheelTurns = $state(sliceAtLoad ? angleOf(sliceAtLoad) : 0);
    /** The wheel is given a place without turning to it. */
    let still = $state(false);
    /** The wheel is turning. */
    let spinning = $state(false);
    /** The wheel stands out over the screen: a player’s own spin (RuletaWheel.svelte). */
    let pop = $state(false);
    /** What the wheel says under itself while it stands out: the slice's name, its note and the place of its colour. @type {{ name: string, note: string, colour: number } | null} */
    let caption = $state(/** @type {{ name: string, note: string, colour: number } | null} */ (null));
    /** What sends the wheel back into its place once it has rested there. */
    let rest = 0;
    /** The last move the page has spoken for, as the round, the length of the trail and the move's own mark. */
    let markShown = '';
    /** A move's points on their way from the cards to the table: where they start, and how far they go, in the screen's own measure. @type {{ id: number, points: number, x: number, y: number, dx: number, dy: number }[]} */
    let flights = $state([]);
    let flightNo = 0;
    let busy = $state(/** @type {Busy} */ (''));
    /** The last message shown: an i18n key, the points it names, and whether it is good news. */
    let notice = $state('');
    let noticePoints = $state(0);
    let noticeIsNews = $state(false);
    /** The player a message names, and the code it names. */
    let who = $state('');
    let copied = $state('');
    /** Where the reveal of a round's end stands while it is played: 0 the guess standing, 1 the first secret, 2 the second, 3 the rest; 3 before any, and once whole. */
    let act = $state(3);
    /** How the cards of the result come: laid and turning one after another as this page is in time for them; still and open for a whole result. */
    let revealDeal = $state(false);
    /** How long before the first card turns, as this page found the round; `revealSkip` is how much of their turning is over already. */
    let revealHold = $state(0);
    let revealSkip = $state(0);
    /** The rule's card of a result: 'waiting' face down for its act, 'turning' as it turns over whole, 'open' — a page that learned of the end after its turn began finds it so. The page says it by data-rule, which the stylesheet reads. @type {'waiting' | 'turning' | 'open'} */
    let ruleFace = $state('open');
    /** Whether the result of the round was said as a result is (announce.js) by this page: once a round. */
    let resultSaid = false;
    /** The round whose reveal this page is playing: a reveal is begun once a round, and every later ask only moves it on. */
    let revealOf = '';
    /** The reveal’s timers, to be let go with the page. @type {number[]} */
    let revealTimers = [];
    /** Whether a verdict stood when the room was last taken: a turn held by one is said to be this player’s once it is over. */
    let heldShown = $state(false);
    let pollTimer = $state(/** @type {number | undefined} */ (undefined));
    /** True while the room is being asked about, so that asks do not pile up. */
    let asking = false;
    /** The round's stage, to bring it to the top of the screen when the round changes. */
    let stageEl = $state();
    /** A tick every second, for the turn's clock to count down between two asks. */
    let tock = $state(Date.now());

    const stage = $derived.by(() => {
        if (apart) return /** @type {Stage} */ ('removed');
        if (failure) return /** @type {Stage} */ ('error');
        if (!view) return start.preview ? /** @type {Stage} */ ('join') : /** @type {Stage} */ ('noRoom');
        return /** @type {Stage} */ ('room');
    });

    const round = $derived(view?.round ?? null);
    const phase = $derived(view?.status ?? 'idle');
    const underWay = $derived(phase === 'playing');
    /** The room's language: the wheel's slices and the secrets' parameters go by it, whatever language the page is read in. */
    const roomLang = $derived(view?.locale ?? startLang);
    /** It is this player's turn, while the round is under way. */
    const myTurn = $derived(underWay && Boolean(round?.turn?.mine));
    /** The slice that waits to be played; '' while none does. */
    const waiting = $derived(underWay ? round?.slice ?? '' : '');
    /** The letters the waiting slice lets be asked for. */
    const allowed = $derived(waiting && waiting !== 'hint' ? allowedLetters(waiting, roomLang) : []);
    /** The letters asked for, and whether each is in the phrase. */
    const askedOf = $derived(new Map((round?.asked ?? []).map((one) => [one.letter, one.found])));
    /** What was named already and was not the secret, as `kind:param`. */
    const tried = $derived(new Set((round?.trail ?? []).filter((one) => one.type === 'guess' && !one.phrase && one.why && !one.ok).map((one) => one.why)));
    /** The longest word of the phrase on the page: the cards are sized to it. */
    const longest = $derived(Math.max(1, ...(round?.words ?? []).map((one) => one.length)));
    /** The letter the last move brought to light, whose cards turn one after another; '' when it was none. */
    const fresh = $derived(round?.trail?.at(-1)?.type === 'letter' ? String(round.trail.at(-1)?.letter ?? '') : '');
    /** The round is under way, and nothing is being asked of the server, and the wheel is at rest. */
    const quiet = $derived(underWay && !busy && !spinning);
    /** A verdict stands on the table: a move by a hand passed the turn, and the next turn has not begun. Nothing moves while it stands. */
    const held = $derived(underWay && (round?.turn?.holds ?? 0) > 0);
    const maySpin = $derived(quiet && myTurn && !held && waiting === '');
    const mayName = $derived(quiet && myTurn && !held);
    /** The move whose verdict stands; null when none does. */
    const standing = $derived(held ? (round?.trail?.at(-1) ?? null) : null);
    /** It is a move that passed the turn: a letter asked for in vain, a phrase or a rule that was not it — or the wheel's own, the slice that loses the turn. */
    const standingPass = $derived(Boolean(standing && ((standing.type === 'letter' && !standing.found) || (standing.type === 'guess' && !standing.ok) || (standing.type === 'pass' && standing.why === 'wheel'))));
    /** What stands over the guessing panel: whose guesses they are, or an invitation. */
    const guessLead = $derived.by(() => {
        if (held) return $t('ruleta.room_guess_standing');
        if (!myTurn || !round?.turn) return fill($t('ruleta.room_guess_other'), { name: round?.turn?.name ?? '' });
        const last = round.trail.at(-1);
        if (last && !last.mine && ((last.type === 'letter' && !last.found) || (last.type === 'guess' && !last.ok))) return fill($t('ruleta.room_guess_after_miss'), { name: last.by });
        return $t('ruleta.room_guess_mine');
    });
    /** The verdict says whose turn comes next. */
    const verdictNext = $derived(fill($t('ruleta.verdict_next'), { name: round?.turn?.name ?? '' }));
    /** The seconds the turn has left, counted here between two asks, and as a clock reads them. */
    /** While a verdict holds the next turn its time has not begun: the clock stands still. */
    const turnLeft = $derived(held ? (round?.turn?.left ?? 0) : Math.max(0, Math.round((round?.turn?.left ?? 0) - (tock - (view?.now ?? tock)) / 1000)));
    const clock = $derived(`${Math.floor(turnLeft / 60)}:${String(turnLeft % 60).padStart(2, '0')}`);
    /** What the trail shows: the round's last moves, the newest first, and never a naming that was right (its ending says it). */
    const trail = $derived([...(round?.trail ?? [])].reverse().filter((one) => !(one.type === 'guess' && one.ok)));
    /** How the round came out, in a line: who took it, and how. */
    const resultLine = $derived.by(() => {
        const end = round?.end;
        if (!end) return '';
        if (end.how === 'closed') return end.by ? fill($t('ruleta.room_end_closed'), { name: end.by }) : $t('ruleta.room_end_bygone');
        return fill($t(`ruleta.room_end_${end.how}`), { name: end.by, n: bonusOf(end.how) });
    });

    /** The room's list, as RoomMembers shows it: each with whose turn it is, or what they have in the round. */
    const roster = $derived(
        (view?.members ?? []).map((member) => {
            const holds = underWay && round?.turn?.userId === member.userId;
            const points = round?.scores.find((one) => one.userId === member.userId)?.points ?? 0;
            return {
                userId: member.userId,
                name: member.name,
                host: member.host,
                mine: member.mine,
                here: member.here,
                state: !member.here ? $t('sneak.away') : holds ? $t('ruleta.room_playing') : points ? fill($t(points === 1 ? 'ruleta.room_points_one' : 'ruleta.room_points_many'), { n: points }) : ''
            };
        })
    );

    /** Whoever would run the room if this player left it. */
    const afterMe = $derived(view?.members.find((one) => !one.mine) ?? null);

    /** The words of a message, with its numbers and names filled in. @param {string} key */
    function noticeText(key) {
        return fill($t(key), { n: noticePoints, code: copied || CODE, name: who, limit: ROOM.roundsPerDay });
    }

    /** Call one of the room's endpoints. @param {string} path @param {unknown} [body] */
    // Every call of the page waits no longer than ROOM.callMs: one that hangs on the road is let go, and comes back as nothing.
    // The opening of a round may honestly take long, and waits ROOM.openCallMs.
    /** @param {string} path @param {Record<string, unknown>} body @param {number} [ms] How long to wait for the answer */
    const call = (path, body, ms = ROOM.callMs) => post(`/api/ruleta/room/${path}`, body, ms);

    /** True until the room has been taken for the first time: what stands then was there already. */
    let prime = true;
    /** True from the touch that closes a round by hand until the room is taken after it. */
    let closedByMe = false;
    /** The round ended while the page was open: its result comes with its cards turning, as a result found on loading does not. */
    let came = $state(false);

    /** Stand the wheel where the room has it, without turning to it. @param {string} slice */
    function standWheel(slice) {
        still = true;
        wheelTurns = angleOf(slice);
        landed = slice;
        // The next frames have the wheel where it was put; only then may it turn again.
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => (still = false)));
    }

    /**
     * Take the room as the server now gives it, and give it back as what it
     * is. The wheel stands where the room has it: on the slice that waits,
     * whoever's it is — my own spin turns it where it is asked for. What
     * another did while the page was open is said aloud.
     * @param {any} payload
     */
    function take(payload) {
        const id = String(payload?.round?.id ?? '');
        const status = /** @type {Phase} */ (payload?.status ?? 'idle');
        const before = { id: roundShown, phase: phaseShown, turn: turnShown, held: heldShown };
        if (id !== before.id) {
            roundShown = id;
            notice = '';
            came = false;
            act = 3;
            ruleFace = 'open';
            revealDeal = false;
            resultSaid = false;
        }
        view = /** @type {RuletaRoomView} */ (payload);
        phaseShown = status;
        const slice = status === 'playing' ? String(payload?.round?.slice ?? '') : '';
        if (!spinning) {
            if (slice && slice !== sliceShown) standWheel(slice);
            else if (!slice) landed = '';
        }
        sliceShown = slice;

        const first = prime;
        prime = false;
        // A round opened by another while the page was open is said; so is one that ended.
        // Whoever closed the round by hand knows: the toast is for the others.
        const byMyHand = closedByMe;
        closedByMe = false;
        if (id && id !== before.id && status === 'playing' && !first) toast(fill($t('ruleta.room_opened_toast'), { no: payload?.round?.no }));
        if (id && id === before.id && status !== before.phase && before.phase === 'playing' && !first) came = true;
        if (id && id === before.id && status !== before.phase && before.phase === 'playing' && !first && !byMyHand) toast($t('ruleta.room_ended_toast'));
        // That it is my turn is said, whoever passed it to me — and once a verdict that held it is over.
        const holder = String(payload?.round?.turn?.userId ?? '');
        const stands = (payload?.round?.turn?.holds ?? 0) > 0;
        if (status === 'playing' && payload?.round?.turn?.mine && !stands && !first && (holder !== before.turn || before.held)) toast($t('ruleta.room_your_turn_toast'));
        turnShown = holder;
        heldShown = stands;
        spokeFor(/** @type {RuletaRoomView} */ (payload), first);
        playReveal(/** @type {RuletaRoomView} */ (payload));
        return /** @type {RuletaRoomView} */ (payload);
    }

    /**
     * What a move that came while the page was open says and shows: a letter
     * found by anyone at the table turns its cards with a note each, and its
     * points fly from the cards to the player's row in the table. A page
     * merely drawn says nothing for what stands on it.
     * @param {RuletaRoomView} room The room as it now stands
     * @param {boolean} first True until the room has been taken for the first time
     */
    function spokeFor(room, first) {
        const trail = room.round?.trail ?? [];
        const last = trail.at(-1);
        const mark = `${room.round?.id ?? ''}:${trail.length}:${last ? [last.type, last.by, last.letter, last.slice, last.points, last.why, last.phrase].join(':') : ''}`;
        const before = markShown;
        markShown = mark;
        if (first || !last || mark === before || room.status !== 'playing') return;
        if (last.type !== 'letter' || !last.found) {
            // A move by a hand that passed the turn stands as a verdict on every page; the others at the table hear of it.
            if (!last.mine && (last.type === 'letter' || last.type === 'guess' || (last.type === 'pass' && last.why === 'wheel'))) toast(trailText(last), 'bad');
            return;
        }
        // A ding for each place the letter has, as each of its cards turns over — as in the day's round; one at the least, and ten at the most.
        const places = (room.round?.words ?? []).join('').toLowerCase().split(String(last.letter).toLowerCase()).length - 1;
        for (let at = 0; at < Math.min(Math.max(places, 1), 10); at++) window.setTimeout(() => ring('hit'), 320 + at * 110);
        if (Number(last.points) > 0) fly(room, last);
    }

    /**
     * Send a move's points from the cards to the player's row in the table,
     * as a chip that goes there and fades; nothing of it for a player who
     * asked for no movement, nor for a page nobody is looking at.
     * @param {RuletaRoomView} room
     * @param {Move} last
     */
    function fly(room, last) {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return;
        const userId = String(last.mine ? (room.members.find((one) => one.mine)?.userId ?? '') : (room.round?.scores.find((one) => one.name === last.by)?.userId ?? ''));
        void tick().then(() => {
            const from = document.querySelector('.ruleta-room-stage .ruleta-words')?.getBoundingClientRect();
            const to = document.querySelector(`.room-tables .board li[data-user="${userId}"] .pts`)?.getBoundingClientRect();
            if (!from || !to) return;
            const x = from.left + from.width / 2;
            const y = from.top + from.height / 2;
            const id = ++flightNo;
            flights = [...flights, { id, points: Number(last.points), x, y, dx: to.left + to.width / 2 - x, dy: to.top + to.height / 2 - y }];
            window.setTimeout(() => (flights = flights.filter((one) => one.id !== id)), 900);
        });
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

    /** Ask again when it is time: while a round is under way, and now and then once it is over. */
    function askAgain() {
        stopPolling();
        if (!view || apart || failure) return;
        // With another player's page open, soon: a round may be opened at any moment. Alone, seldom.
        const wait = underWay ? ROOM.pollMs : view.members.some((one) => !one.mine && one.here) ? SNEAK.pollMs : SNEAK.idlePollMs;
        pollTimer = window.setTimeout(ask, wait);
    }

    /**
     * Ask how the room stands, and go on asking while the page is open: to
     * learn of a round opened, of a move, of who runs the room, and of having
     * been taken out. A hidden tab does not ask; it starts again when it is
     * shown.
     */
    async function ask() {
        pollTimer = undefined;
        // Another ask is on its way, the tab is hidden, or an action is speaking for the page: each of them asks again when it is done.
        if (apart || failure || asking || document.hidden || busy !== '' || spinning) return;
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

    /** Read the room as it now stands, after a move that did not go through — or whose answer never came. @param {string} error What the room said; nothing, when nothing came */
    async function refused(error) {
        if (error === 'not_a_member') return setApart();
        // A call let go on the road (ROOM.callMs) comes back as no error at all. It is said in words: while it hung the panel’s
        // buttons were dead, and on 2027-01-01 a player who pressed «Decirla» on a telephone was told nothing and saw the turn run out.
        notice = error === '' ? 'ruleta.room_not_arrived' : (ERROR_KEYS[error] ?? 'duel.error');
        noticeIsNews = false;
        await ask();
    }

    /** The page's first ask: it passes a turn that was spent while the page was closed. */
    async function refresh() {
        const { ok, payload } = await call('state', { code: CODE });
        if (ok && payload?.code) {
            take(payload);
            askAgain();
        } else {
            failed(String(payload?.error ?? ''));
        }
    }

    /** Enter the room. Whoever comes in while a round is under way plays from their first turn. */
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

    /** Open the room's next round, on a new phrase: anybody in the room may. Gulliver may have a phrase to write first. */
    async function openRound() {
        if (!view?.canOpen || busy !== '') return;
        busy = 'open';
        notice = '';
        const { ok, payload } = await call('open', { code: CODE }, ROOM.openCallMs);
        busy = '';
        if (ok && payload?.code) take(payload);
        else failed(String(payload?.error ?? ''));
        askAgain();
    }

    /** Spin the wheel: the server draws the slice, and the wheel turns here until it is under the pointer. */
    async function spin() {
        if (!maySpin) return;
        notice = '';
        spinning = true;
        landed = '';
        caption = null;
        // The wheel comes out to the middle of the screen while the server draws, unless the player asked for no movement.
        const turning = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SPIN_MS + 150;
        window.clearTimeout(rest);
        pop = turning > 0;
        const { ok, payload } = await call('spin', { code: CODE, roundId: round?.id });
        // The slice that loses the turn is taken back as it is given — the move stands on the trail — and the wheel still shows it.
        const last = payload?.round?.trail?.at(-1);
        const lost = Boolean(ok && payload?.code && last?.mine && last.type === 'pass' && last.why === 'wheel');
        const given = lost ? 'lose' : String(payload?.round?.slice ?? '');
        if (ok && payload?.code && isSlice(given) && (lost || payload.round.turn?.mine)) {
            take(payload);
            caption = { name: $t(sliceOf(given).name), note: $t(sliceOf(given).note), colour: colourOf(given) };
            // Never a shorter way back: SPIN.turns whole turns ahead of where the wheel stands. The wheel turns itself (RuletaWheel.svelte), and the page hears its pegs.
            if (turning) wheelTurns = turnTo(wheelTurns, angleTo(given));
            else {
                still = true;
                wheelTurns = angleTo(given);
                window.requestAnimationFrame(() => window.requestAnimationFrame(() => (still = false)));
            }
            window.setTimeout(
                () => {
                    spinning = false;
                    landed = given;
                    askAgain();
                    if (lost) ring('lost');
                    // After a rest there, big, the wheel goes back into its place.
                    rest = window.setTimeout(() => (pop = false), turning ? REST_MS : 0);
                    // The keys take the focus from here: whoever turned the wheel may go on by keyboard.
                    void tick().then(focusAKey);
                },
                turning
            );
            return;
        }
        pop = false;
        spinning = false;
        await refused(String(payload?.error ?? ''));
        askAgain();
    }

    /**
     * How a key of the keyboard stands: a letter asked for and found, asked
     * for and absent, one the slice does not let be asked for, or free to ask.
     * @param {string} letter
     */
    function keyState(letter) {
        if (askedOf.has(letter)) return askedOf.get(letter) ? 'found' : 'absent';
        return waiting && waiting !== 'hint' && !allowed.includes(letter) ? 'blocked' : 'free';
    }

    /** Play the slice the wheel gave: a letter asked for under it, or the hint. @param {string} [letter] */
    async function askLetter(letter = '') {
        if (!myTurn || !waiting || busy !== '' || spinning) return;
        notice = '';
        busy = 'ask';
        const { ok, payload } = await call('ask', { code: CODE, roundId: round?.id, letter });
        busy = '';
        if (ok && payload?.code) {
            // What my own move came to, from the trail as it comes back: a hint is for me alone.
            const mine = [...(payload?.round?.trail ?? [])].reverse().find((one) => one.mine && (one.type === 'letter' || one.type === 'hint'));
            take(payload);
            if (mine?.type === 'hint') {
                notice = String(payload?.round?.hint ?? '');
                noticeIsNews = true;
                // The hint just taken is brought into view when it began under the fold: on a telephone the wheel’s row may end at the very edge of the screen.
                void tick().then(() => intoView('.ruleta-hint'));
            } else if (mine?.type === 'letter' && payload?.round?.phase !== 'done') {
                noticePoints = Number(mine.points ?? 0);
                // A letter in vain is not said here: it stands as a verdict before the whole table (the banner of the stage).
                notice = mine.found ? (noticePoints ? 'ruleta.room_notice_found' : 'ruleta.room_notice_kept') : '';
                noticeIsNews = Boolean(mine.found);
            }
        } else {
            await refused(String(payload?.error ?? ''));
        }
        askAgain();
    }

    /**
     * Say the phrase. The right one ends the round, and the reveal begins; a wrong one
     * passes the turn, and stands as a verdict on every page: the room as it comes back says it.
     * @param {string} said
     */
    async function sayIt(said) {
        if (!mayName || said.trim() === '') return;
        busy = 'say';
        const { ok, payload } = await call('guess', { code: CODE, roundId: round?.id, phrase: said });
        busy = '';
        if (ok && payload?.code) take(payload);
        else await refused(String(payload?.error ?? ''));
        askAgain();
    }

    /**
     * Name the secret. The right one ends the round, and the reveal begins; a wrong one,
     * or a lesser truth, passes the turn and stands as a verdict on every page.
     * @param {string} which The kind of the secret
     * @param {string} with_ Its letter or its word
     */
    async function nameIt(which, with_) {
        if (!mayName) return;
        busy = 'say';
        const { ok, payload } = await call('guess', { code: CODE, roundId: round?.id, kind: which, param: with_ });
        busy = '';
        if (ok && payload?.code) take(payload);
        else await refused(String(payload?.error ?? ''));
        askAgain();
    }

    /** What the one who made the move did, in a word. @param {Move} one */
    function verdictWho(one) {
        if (one.type === 'pass') return fill($t('ruleta.verdict_spun'), { name: one.by });
        if (one.type === 'letter') return fill($t('ruleta.verdict_asked'), { name: one.by });
        return fill($t(one.phrase ? 'ruleta.verdict_said' : 'ruleta.verdict_named'), { name: one.by });
    }

    /** What they asked for, said or named. @param {Move} one */
    function verdictWhat(one) {
        if (one.type === 'pass') return $t('ruleta.slice_lose');
        if (one.type === 'letter') return fill($t('ruleta.the_letter'), { letter: one.letter.toUpperCase() });
        if (one.phrase) return one.said;
        const [which, value = ''] = one.why.split(':');
        return namedLabel(which, value);
    }

    /** What it came to. @param {Move} one */
    function verdictSay(one) {
        if (one.type === 'pass') return $t('ruleta.verdict_lose');
        if (one.type === 'letter') return $t(one.slice === 'double' ? 'ruleta.verdict_absent_double' : 'ruleta.verdict_absent');
        if (one.phrase) return $t('ruleta.verdict_phrase_wrong');
        return $t(one.weaker ? 'ruleta.verdict_weaker' : 'ruleta.verdict_wrong');
    }

    /**
     * The line of a reveal’s first act: who took the round, and whether by the phrase or by the secret — never what was guessed;
     * '' when none did — a phrase completed letter by letter, a round closed by hand.
     */
    const revealLine = $derived.by(() => {
        const end = round?.end;
        if (!end || (end.how !== 'phrase' && end.how !== 'rule')) return '';
        const guess = [...(round?.trail ?? [])].reverse().find((one) => one.type === 'guess');
        // What was guessed is not told here: the cards say the phrase as they turn, and the rule's card as it turns over.
        if (!guess || end.by !== guess.by) return '';
        return fill($t(end.how === 'rule' ? 'ruleta.reveal_names' : 'ruleta.reveal_says'), { name: guess.by });
    });

    /**
     * Play the reveal of a round that ended while the page was open, in acts, from
     * the moment the round ended by the server’s clock: every page of the room plays
     * it at the same pace, and a page that learned of the end late begins where the
     * others are. The guess that took the round stands; then the secret that took it —
     * the rule's card turning over whole, or the phrase's cards one after another —
     * then the other, a breath after; and the rest rises once both are shown. A
     * result found on a page stands whole.
     * @param {RuletaRoomView} room
     */
    function playReveal(room) {
        for (const timer of revealTimers) window.clearTimeout(timer);
        revealTimers = [];
        if (!came || room.status !== 'done' || !room.round?.end) {
            act = 3;
            ruleFace = 'open';
            revealDeal = false;
            revealOf = '';
            return;
        }
        const letters = (room.round.words ?? []).join('').length;
        const since = Math.max(0, room.now - (room.round.end.at ?? room.now));
        /** The phrase's cards first when the phrase took the round, the rule's card first when the rule did. @type {import('#lib/oulipo/ruleta-reveal.js').RevealHow} */
        const how = { stand: revealLine !== '', first: room.round.end.how === 'rule' ? 'rule' : 'cards', known: false };
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const now = revealFrom(letters, still ? Infinity : since, how);
        revealDeal = now.deal;
        revealHold = now.cardsAfter;
        revealSkip = now.cardsSkip;
        // A reveal is played once a round, and what the page has shown already stands: every later ask only moves it on — a clock read a moment late never takes an act back.
        const fresh = revealOf !== room.round.id;
        revealOf = room.round.id;
        if (fresh) {
            act = now.act;
            ruleFace = 'waiting';
        } else act = Math.max(act, now.act);
        if (now.whole) {
            ruleFace = 'open';
            act = 3;
            // For whoever asks that nothing move, the result stands whole at once, said as a result is; a result found whole is said by the layout.
            if (still) void tick().then(() => resultCameOnce());
            return;
        }
        /** The rule's card turns over whole, on two notes of its own, and opens the act that is its own; struck once on a page, whatever asks follow. */
        const turnRule = () => {
            const first = ruleFace !== 'turning';
            ruleFace = 'turning';
            act = Math.max(act, now.ruleAct);
            if (first) ring('secret');
        };
        // The rule's card: a page in time turns it when its moment comes; one that learned of the end while it turned turns it for what is left of its turn; one that learned once it lay open finds it so.
        if (ruleFace === 'waiting') {
            if (now.ruleAfter > 0) {
                // Its moment is still ahead.
            } else if (now.ruleEnd > 0) turnRule();
            else ruleFace = 'open';
        }
        /** What is due in `ms`, when that is still ahead. @param {number} ms @param {() => void} then */
        const inA = (ms, then) => {
            if (ms <= 0) return;
            revealTimers.push(window.setTimeout(then, ms));
        };
        // The result is brought to the top of the screen where it is not in view.
        void tick().then(() => {
            const card = document.querySelector('.ruleta-done');
            const box = card?.getBoundingClientRect();
            if (box && !document.hidden && (box.top < 0 || box.top > window.innerHeight * 0.6)) card?.scrollIntoView({ block: 'start' });
        });
        // Each secret opens the act that is its own: the cards turn one after another, a ding for every second card;
        inA(now.cardsAfter, () => (act = Math.max(act, now.cardsAct)));
        for (const at of now.dings) inA(at, () => ring('hit'));
        // and the rule's card turns over whole, a breath after the cards or a breath before them.
        inA(now.ruleAfter, turnRule);
        inA(now.ruleEnd, () => (ruleFace = 'open'));
        inA(now.rest, () => {
            act = 3;
            void tick().then(() => resultCameOnce());
        });
    }

    /** Say the result as a result is (announce.js): the chord, and the shower for whoever took the round by the secret — once a round. */
    function resultCameOnce() {
        const card = document.querySelector('.ruleta-done');
        if (!card || resultSaid || document.hidden) return;
        resultSaid = true;
        resultCame(card);
    }


    /** Close the round, as whoever runs the room may, whatever is done. */
    async function closeRound() {
        if (!view?.canClose || !underWay || busy !== '') return;
        if (!window.confirm($t('ruleta.room_close_confirm'))) return;
        busy = 'close';
        notice = '';
        const { ok, payload } = await call('close', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            closedByMe = true;
            take(payload);
        } else if (payload?.error === 'not_a_member') setApart();
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    async function leave() {
        // Whoever runs the room says who will run it after them.
        const ask = view?.host && afterMe ? fill($t('sneak.leave_run'), { name: afterMe.name }) : $t('siege.leave_confirm');
        if (!window.confirm(ask)) return;
        busy = 'act';
        const { ok, payload } = await call('leave', { code: CODE });
        busy = '';
        if (ok) goto('/ruleta', { state: { left: true } });
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Take a player out of the room, as whoever runs it may: what they earned stays in the round. @param {{ userId: string, name: string }} member */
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
        copied = CODE;
        try {
            await navigator.clipboard.writeText(CODE);
            notice = 'sneak.code_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(`${location.origin}${ROOM_URL}`);
            notice = 'sneak.link_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    /** A word of the acrostic as it is shown: OULIPO keeps its capitals; the others are ordinary words. @param {string} word */
    const shownWord = (word) => (word.toUpperCase() === 'OULIPO' ? 'OULIPO' : word.toLowerCase());
    /** The parameter of a secret as it is read: the letter, or the word. @param {string} which @param {string} value */
    const readParam = (which, value) => (which === 'acrostic' ? shownWord(value) : fill($t('ruleta.the_letter'), { letter: value }));
    /** A secret as it is named in a line: its kind, and its letter or its word. @param {string} which @param {string} value */
    const namedLabel = (which, value) => `${$t(kindOf(which).name)}${value ? ` · ${readParam(which, value)}` : ''}`;

    /** What a move came to, in words. @param {Move} one */
    function trailText(one) {
        if (one.type === 'letter') {
            const letter = fill($t('ruleta.the_letter'), { letter: one.letter });
            if (one.found) return fill($t(one.slice === 'double' ? 'ruleta.room_trail_found_double' : 'ruleta.room_trail_found'), { name: one.by, letter, n: one.points });
            return fill($t(one.slice === 'double' ? 'ruleta.room_trail_lost' : 'ruleta.room_trail_absent'), { name: one.by, letter });
        }
        if (one.type === 'hint') return fill($t('ruleta.room_trail_hint'), { name: one.by });
        if (one.type === 'guess') {
            if (one.phrase) return one.said ? fill($t('ruleta.room_trail_phrase_said'), { name: one.by, said: one.said }) : fill($t('ruleta.room_trail_phrase_wrong'), { name: one.by });
            const [which, value = ''] = one.why.split(':');
            return fill($t(one.weaker ? 'ruleta.room_trail_weaker' : 'ruleta.room_trail_wrong'), { name: one.by, named: namedLabel(which, value) });
        }
        if (one.type === 'pass') return fill($t(one.why === 'time' ? 'ruleta.room_trail_pass_time' : one.why === 'wheel' ? 'ruleta.room_trail_lose' : 'ruleta.room_trail_pass_gone'), { name: one.by });
        if (!one.by) return $t('ruleta.room_end_bygone');
        if (one.why === 'closed') return fill($t('ruleta.room_end_closed'), { name: one.by });
        return fill($t(`ruleta.room_end_${one.why}`), { name: one.by, n: bonusOf(one.why) });
    }

    /** Put the focus on the first letter the slice lets be asked for, or, under the hint, on the hint's own button: from the wheel, the round goes on by keyboard. */
    function focusAKey() {
        /** @type {HTMLElement | null} */ (document.querySelector('.ruleta-room-stage .ruleta-key:not(:disabled), .ruleta-room-stage .ruleta-side button.btn-primary:not(:disabled)'))?.focus({ preventScroll: true });
    }

    /** A letter typed on a keyboard asks for it, as a touch on its key would; Enter turns the wheel when it may be turned, from wherever the focus is not a touch of its own. @param {KeyboardEvent} event */
    function typedKey(event) {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const target = event.target;
        if (event.key === 'Enter') {
            // A button, a link or a field keeps its Enter.
            if (event.defaultPrevented || !maySpin || (target instanceof HTMLElement && target.closest('button, a, input, textarea, select, [contenteditable]'))) return;
            event.preventDefault();
            void spin();
            return;
        }
        if (event.key.length !== 1) return;
        if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]')) return;
        const one = event.key.toLowerCase();
        if (/^[a-z]$/.test(one) && keyState(one) === 'free' && myTurn && waiting && waiting !== 'hint' && quiet) {
            event.preventDefault();
            void askLetter(one);
        }
    }

    // When a round opens or ends while the page is open, its stage comes to the top of the screen where it is not in view.
    // svelte-ignore state_referenced_locally
    let shown = `${roundShown}:${phaseShown}`;
    $effect(() => {
        const now = `${roundShown}:${phase}`;
        if (now === shown) return;
        shown = now;
        if (document.hidden) return;
        tick().then(() => {
            const box = stageEl?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > window.innerHeight)) stageEl?.scrollIntoView({ block: 'start' });
        });
    });

    const onVisibility = () => {
        if (!document.hidden) void ask();
    };

    onMount(() => {
        // Asking counts the player's page as open, so the page asks only once it is: a page merely drawn never did.
        if (stage === 'room') void refresh();
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('keydown', typedKey);
        const ticking = window.setInterval(() => (tock = Date.now()), 1000);
        return () => {
            stopPolling();
            window.clearTimeout(rest);
            for (const timer of revealTimers) window.clearTimeout(timer);
            window.clearInterval(ticking);
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('keydown', typedKey);
        };
    });
</script>

<svelte:head>
    <title>{$t('ruleta.room_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page ruleta-page ruleta-room-page">
    <GameBar game="ruleta" />

    <!-- Whoever is in the room has its chat at hand. -->
    {#if view}
        <RoomChat code={CODE} locale={view.locale ?? start.locale} />
    {/if}

    <header class="head ruleta-head">
        <GameIcon icon="ruleta" size={64} />
        <div>
            <h1>{$t('ruleta.room_title')}</h1>
            {#if view}
                <p class="tagline">{fill($t('sneak.code'), { code: view.code })}</p>
            {:else}
                <p class="tagline">{$t('ruleta.room_tagline')}</p>
            {/if}
        </div>
    </header>

    {#if stage === 'join' && notice}
        <p class="notice" aria-live="polite">{noticeText(notice)}</p>
    {/if}

    <!-- Whoever is in the room may speak and hear the others (RoomVoice.svelte), through the whole of a round. -->
    {#if view && !apart && !failure}
        <RoomVoice code={CODE} />
    {/if}

    {#if stage === 'noRoom' || stage === 'error' || stage === 'removed'}
        <section class="glass-surface card center">
            <p class="lead">{$t(stage === 'error' ? failure : stage === 'removed' ? 'sneak.removed' : 'sneak.no_room')}</p>
            <div class="row">
                <a class="btn-secondary" href="/ruleta">{$t('ruleta.back_to_game')}</a>
            </div>
        </section>
    {:else if stage === 'join'}
        <section class="glass-surface card center">
            <h2><GameIcon icon="ruleta" />{$t('sneak.join_room_title')}</h2>
            <p class="lead">
                {fill($t('sneak.join_room_body'), {
                    n: start.preview?.members ?? 0,
                    max: SNEAK.maxPlayers,
                    lang: $t(`siege.lang.${start.preview?.locale ?? 'en'}`)
                })}
            </p>
            {#if start.preview?.status === 'playing'}
                <p class="note">{$t('ruleta.room_join_late')}</p>
            {/if}
            <details class="howto left">
                <summary>{$t('ruleta.room_how_title')}</summary>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('ruleta.room_rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('ruleta.room_rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{fill($t('ruleta.room_rule_3'), { phrase: ROOM.phraseBonus, rule: ROOM.ruleBonus })}</p></li>
                </ol>
                <p class="note">{fill($t('ruleta.room_rule_note'), { limit: ROOM.roundsPerDay, turns: ROOM.turnSeconds })}</p>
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
                    {#if round}
                        <p class="eyebrow">{fill($t('sneak.round'), { no: round.no })}</p>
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
                    <RoomShare code={CODE} path={`${HERE}/${CODE}`} game="hub.ruleta_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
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
            {#if !underWay && notice}
                <p class="notice" class:news={NEWS.has(notice)} aria-live="polite">{noticeText(notice)}</p>
            {/if}
            {#if view.locale !== start.locale}
                <p class="note">{fill($t('sneak.room_language'), { lang: $t(`siege.lang.${view.locale}`) })}</p>
            {/if}
            {#if view.host}
                <p class="note">{$t('sneak.you_run')}</p>
            {/if}
            <!-- Everyone in the room, in the order they entered it, which is the order they play in; whoever runs it may act on any other (RoomMembers.svelte). -->
            <RoomMembers members={roster} runs={view.host} {busy} onhand={handTo} onkick={kickOne} />
        </section>

        {#if round && underWay}
            <!-- ── The round under way: whose turn it is, the phrase with its letters hidden, the wheel, the keyboard, the naming ── -->
            <section class="paper-stage ruleta-stage ruleta-room-stage" bind:this={stageEl} role="group" aria-label={fill($t('sneak.round'), { no: round.no })}>
                <div class="ruleta-banner">
                    <GameIcon icon="ruleta" size={46} />
                    <h2><span>{fill($t('sneak.round'), { no: round.no })}</span></h2>
                </div>
                <div class="ruleta-turns room-turn" class:mine={myTurn}>
                    <span class="who">{myTurn ? $t('ruleta.room_turn_mine') : fill($t('ruleta.room_turn_of'), { name: round.turn?.name ?? '' })}</span>
                    {#if round.turn}
                        <span class="clock" class:low={turnLeft <= 10}>{clock}</span>
                    {/if}
                    <span class="no">{fill($t('ruleta.room_turn_no'), { no: round.turnNo })}</span>
                </div>

                {#if notice}
                    <p class="notice" class:news={noticeIsNews} aria-live="assertive">{noticeText(notice)}</p>
                {/if}

                {#if standingPass && standing}
                    <!-- A move by a hand that passed the turn stands as a verdict for the whole table, until the next turn begins (ROOM.verdictMs): who did what, what it came to, and whose turn comes next. -->
                    <div class="ruleta-verdict" class:mine={standing.mine} data-verdict={standing.type} role="status" aria-live="assertive">
                        <p class="ruleta-verdict-who">{verdictWho(standing)}</p>
                        <p class="ruleta-verdict-what"><q>{verdictWhat(standing)}</q></p>
                        <p class="ruleta-verdict-say">{verdictSay(standing)}</p>
                        <p class="ruleta-verdict-next">{verdictNext}</p>
                        <span class="ruleta-verdict-bar" style="--hold: {Math.round((round?.turn?.holds ?? 0) * 1000)}ms" aria-hidden="true"></span>
                    </div>
                {/if}

                <RuletaTiles words={round.words} {longest} label={$t('ruleta.phrase_label')} {fresh} />

                <div class="ruleta-top">
                    <!-- The wheel both pages turn (RuletaWheel.svelte): the server draws the slice. -->
                    <RuletaWheel turns={wheelTurns} {still} {pop} {caption} onpeg={() => ring('tick')} />
                    <div class="ruleta-side">
                        <p class="ruleta-says" aria-live="polite">
                            {#if spinning}
                                <span>{$t('ruleta.spinning')}</span>
                            {:else if landed}
                                {@const given = sliceOf(landed)}
                                <span class="ruleta-label">{$t('ruleta.slice_label')}</span>
                                <b><i style="background: var(--ruleta-c-{colourOf(landed)})" aria-hidden="true"></i>{$t(given.name)}</b>
                                <span>{$t(given.note)}</span>
                                {#if landed !== 'hint' && landed !== 'lose'}
                                    <span class="worth">{fill($t('ruleta.room_slice_worth'), { n: valueOf(landed) })}</span>
                                {/if}
                            {:else if !myTurn}
                                <span>{fill($t('ruleta.room_turn_of'), { name: round.turn?.name ?? '' })}</span>
                            {:else}
                                <span>{$t('ruleta.no_slice')}</span>
                            {/if}
                        </p>
                        {#if myTurn}
                            {#if landed === 'hint'}
                                <button type="button" class="btn-primary" onclick={() => askLetter()} disabled={busy !== ''}>{$t('ruleta.take_hint')}</button>
                            {:else}
                                <button type="button" class="btn-primary" onclick={spin} disabled={!maySpin || busy !== ''}>{$t('ruleta.spin')}</button>
                            {/if}
                        {/if}
                    </div>
                </div>

                {#if round.hint}
                    <!-- The hint beside the button that took it, under the wheel (the user, 2027-01-01): this player’s alone, for the server gives it to whoever took it. -->
                    <p class="ruleta-hint"><b>{$t('ruleta.hint_label')}</b><span>{$t(round.hint)}</span></p>
                {/if}

                <!-- Guessing, in one panel (RuletaGuess.svelte): the phrase said or the secret named, awake through a turn of this player’s, before the wheel or after it. The panel begins again with each round. -->
                <RuletaGuess
                    lang={roomLang}
                    on={mayName}
                    lead={guessLead}
                    sayNote={fill($t('ruleta.room_say_note'), { n: ROOM.phraseBonus })}
                    ruleNote={fill($t('ruleta.room_name_note'), { n: ROOM.ruleBonus })}
                    words={round?.words ?? []}
                    {tried}
                    busy={busy !== ''}
                    resetKey={round?.id ?? ''}
                    ids="ruleta-room"
                    onsay={(said) => void sayIt(said)}
                    onname={(which, with_) => void nameIt(which, with_)}
                />

                <!-- What the wheel holds and what each slice is worth, so a player knows what a turn may ask of them. -->
                <ul class="ruleta-legend" aria-label={$t('ruleta.wheel_label')}>
                    {#each SLICES as one, at (one.id)}
                        <li class:on={landed === one.id}>
                            <i style="background: var(--ruleta-c-{at + 1})" aria-hidden="true"></i>
                            {$t(one.name)}
                            {#if one.id !== 'hint'}<small>{valueOf(one.id)}</small>{/if}
                        </li>
                    {/each}
                </ul>
                <p class="note legend-note">{$t('ruleta.room_legend_note')}</p>

                <!-- The letters: asked for and found, asked for in vain, shut by the slice that waits, or free. Only whoever's turn it is may touch them. -->
                <div class="ruleta-keys" role="group" aria-label={$t('ruleta.keyboard_label')}>
                    {#each LETTERS as letter, at (letter)}
                        {@const state = keyState(letter.toLowerCase())}
                        <button
                            type="button"
                            class="ruleta-key {state}"
                            style={at === 18 ? 'grid-column-start: 2' : ''}
                            disabled={state !== 'free' || !myTurn || !waiting || waiting === 'hint' || held || busy !== '' || spinning}
                            aria-label={`${letter}${state === 'found' ? ` — ${$t('ruleta.key_found')}` : state === 'absent' ? ` — ${$t('ruleta.key_absent')}` : state === 'blocked' ? ` — ${$t('ruleta.not_allowed')}` : ''}`}
                            onclick={() => askLetter(letter.toLowerCase())}
                        >
                            {letter}
                        </button>
                    {/each}
                </div>
                {#if waiting === '' || spinning}
                    <p class="ruleta-key-note">{myTurn ? $t('ruleta.no_slice') : $t('ruleta.room_keys_wait')}</p>
                {:else if waiting === 'hint'}
                    <p class="ruleta-key-note">{$t('ruleta.slice_hint_note')}</p>
                {:else}
                    <p class="ruleta-key-note">{myTurn ? $t('ruleta.ask_letter') : fill($t('ruleta.room_keys_other'), { name: round.turn?.name ?? '' })}</p>
                {/if}


                <!-- What each has in the round, and what has happened in it: the newest first. -->
                <div class="room-tables">
                    <div>
                        <h3 class="part">{$t('ruleta.room_scores')}</h3>
                        <ol class="board by-room">
                            {#each round.scores as one, i (one.userId)}
                                <li class:mine={one.mine} data-user={one.userId}>
                                    <span class="rank">{i + 1}</span>
                                    <span class="name">
                                        {one.name}
                                        {#if one.mine}<span class="you">· {$t('ruleta.you')}</span>{/if}
                                    </span>
                                    <span class="pts"><b>{one.points}</b></span>
                                </li>
                            {/each}
                        </ol>
                    </div>
                    <div>
                        <h3 class="part">{$t('ruleta.room_trail_title')}</h3>
                        <ol class="room-trail" aria-live="polite">
                            {#each trail as one, ti (ti)}
                                <li class:mine={one.mine}>{trailText(one)}</li>
                            {/each}
                        </ol>
                    </div>
                </div>

                {#each flights as one (one.id)}
                    <span class="ruleta-fly" style="left: {one.x}px; top: {one.y}px; --dx: {one.dx}px; --dy: {one.dy}px" aria-hidden="true">+{one.points}</span>
                {/each}

                {#if view.canClose}
                    <div class="paper-foot">
                        <div class="paper-stats">
                            <button type="button" class="text-link" onclick={closeRound} disabled={busy !== ''}>{$t('ruleta.room_close')}</button>
                        </div>
                    </div>
                {/if}
            </section>
        {/if}

        {#if round?.phase === 'done'}
            <!-- ── The round as it came out: who took it and how, the secret, the phrase, the points, what happened ── -->
            {@const how = round.end?.how ?? 'closed'}
            <!-- The result is revealed in acts while the page is open for it (data-act, set as each is due, by the server’s clock: ruleta-reveal.js): the phrase by its cards turning one after another, the rule by its card turning over whole (data-rule), the one that took the round first; a result found on a page stands whole. The result says whether this player took it by the secret once both are shown: the layout sounds it, and a round taken so brings the shower (announce.js). -->
            <section class="glass-surface card ruleta-done" class:came={came} data-act={came ? act : 3} data-rule={came ? ruleFace : 'open'} style="--ruleta-flip: {REVEAL.flipMs}ms" aria-label={$t(`ruleta.room_end_title_${how}`)} data-win={!came || act >= 3 ? (round.end?.mine && how === 'rule' ? 'true' : 'false') : undefined}>
                <h2><span>{$t(`ruleta.room_end_title_${how}`)}</span></h2>
                {#if came && act === 0 && revealLine}
                    <!-- The first act: the guess that took the round stands a moment, the cards still hidden and the rule's card face down. -->
                    <p class="ruleta-reveal-line" aria-live="assertive">{revealLine}</p>
                {/if}
                <div class="reveal-phrase">
                    <p class="ruleta-label ruleta-phrase-title">{$t('ruleta.phrase_was')}</p>
                    <RuletaTiles words={round.words} {longest} whole deal={came && revealDeal} after={revealHold} skip={revealSkip} />
                </div>

                {#if round.secret}
                    <!-- The rule has a card of its own: face down from the first act, it turns over whole in its act — the phrase is told by its cards, the rule by this one. -->
                    <div class="ruleta-secret reveal-secret" aria-label={came && ruleFace === 'waiting' ? $t('ruleta.secret_back') : undefined}>
                        <div class="ruleta-secret-inner">
                            {#if came && ruleFace !== 'open'}
                                <div class="ruleta-secret-side ruleta-secret-back" aria-hidden="true">
                                    <span class="ruleta-seal" aria-hidden="true">?</span>
                                    <span class="ruleta-secret-name">{$t('ruleta.secret_back')}</span>
                                </div>
                            {/if}
                            <div class="ruleta-secret-side ruleta-secret-face" aria-hidden={came && ruleFace === 'waiting'}>
                                <span class="ruleta-label">{$t('ruleta.secret_was')}</span>
                                <b>{$t(kindOf(round.secret.kind).name)}</b>
                                {#if round.secret.param}
                                    <span class="ruleta-param">{readParam(round.secret.kind, round.secret.param)}</span>
                                {/if}
                            </div>
                        </div>
                    </div>
                {/if}

                <!-- The third act: what the round came to, for each and altogether. -->
                <div class="reveal-rest">
                    <p class="ruleta-outcome">{resultLine}</p>

                    <h3 class="part">{$t('ruleta.room_scores')}</h3>
                    <ol class="board by-room">
                        {#each round.scores as one, i (one.userId)}
                            <li class:mine={one.mine} class:took={Boolean(round.end?.by) && round.end?.by === one.name}>
                                <span class="rank">{i + 1}</span>
                                <span class="name">
                                    {one.name}
                                    {#if one.mine}<span class="you">· {$t('ruleta.you')}</span>{/if}
                                </span>
                                <span class="pts"><b>{one.points}</b></span>
                            </li>
                        {/each}
                    </ol>

                    <p class="ruleta-label">{fill($t('ruleta.room_trail_title'), {})}</p>
                    <ol class="room-trail whole">
                        {#each trail as one, ti (ti)}
                            <li class:mine={one.mine} style="--at: {ti}">{trailText(one)}</li>
                        {/each}
                    </ol>

                    <!-- The next round, on another phrase, with the room as it stands: a rematch. -->
                    <div class="row actions ruleta-again">
                        <button class="btn-primary big" type="button" onclick={openRound} disabled={!view.canOpen || busy !== ''}>
                            {busy === 'open' ? '…' : $t('ruleta.room_revancha')}
                        </button>
                    </div>
                    {#if view.nextWhy}
                        <p class="note">{fill($t(view.nextWhy === 'alone' ? 'sneak.next_alone' : 'sneak.next_limit'), { limit: ROOM.roundsPerDay })}</p>
                    {:else}
                        <p class="note">{$t('ruleta.room_revancha_note')}</p>
                    {/if}
                    {#if busy === 'open'}
                        <!-- Gulliver writes the phrase when none is waiting for the room. -->
                        <p class="paper-waiting" aria-live="polite">
                            <span class="dot" aria-hidden="true"></span>
                            <span>{$t('ruleta.writing')}</span>
                        </p>
                    {/if}
                </div>
            </section>
        {/if}

        {#if phase === 'idle' || phase === 'done'}
            <!-- ── Before the day's first round, the round that opens the day, by anyone; once a round has been played, the next is the result's rematch ── -->
            {#if phase === 'idle'}
            <section class="glass-surface card" id="next">
                <p class="lead">{$t(round ? 'ruleta.room_pick_next' : 'ruleta.room_pick_first')}</p>
                <p class="note">{$t(round ? 'ruleta.room_pick_note' : 'ruleta.room_pick_note_first')}</p>
                {#if view.nextWhy}
                    <p class="note">{fill($t(view.nextWhy === 'alone' ? 'sneak.next_alone' : 'sneak.next_limit'), { limit: ROOM.roundsPerDay })}</p>
                {/if}
                <div class="row actions">
                    <button class="btn-primary big" type="button" onclick={openRound} disabled={!view.canOpen || busy !== ''}>
                        {busy === 'open' ? '…' : $t(round ? 'ruleta.room_next' : 'ruleta.room_open')}
                    </button>
                </div>
                {#if busy === 'open'}
                    <!-- Gulliver writes the phrase when none is waiting for the room. -->
                    <p class="paper-waiting" aria-live="polite">
                        <span class="dot" aria-hidden="true"></span>
                        <span>{$t('ruleta.writing')}</span>
                    </p>
                {/if}
            </section>
            {/if}

            {#if view.tally.length}
                <section class="glass-surface card board-card">
                    <h2><GameIcon icon="board" size={32} />{$t('ruleta.room_tally')}</h2>
                    <p class="note">{$t('ruleta.room_tally_note')}</p>
                    <ol class="board by-room">
                        {#each view.tally as one, i (one.userId)}
                            <li class:mine={one.mine} data-rank={i + 1}>
                                <span class="rank">{i + 1}</span>
                                <span class="name">
                                    {one.name}
                                    {#if one.mine}<span class="you">· {$t('ruleta.you')}</span>{/if}
                                </span>
                                <span class="smuggle-standing">
                                    <b>{one.points}</b>
                                    <small>{fill($t(one.rounds === 1 ? 'ruleta.room_round_one' : 'ruleta.room_rounds'), { n: one.rounds })}</small>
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
                                <span class="name">{fill($t('sneak.round'), { no: one.no })}</span>
                                <span class="pts">{one.by ? `${one.by} · ${fill($t('ruleta.room_points_many'), { n: one.points })}` : $t('ruleta.room_end_title_closed')}</span>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}
        {/if}

        {#if !data.signedIn}
            <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                <p>{$t('ruleta.room_guest_nudge')}</p>
                <div class="signin-links">
                    <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                    <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                </div>
            </div>
        {/if}
    {/if}
</div>

<style>
    /* Whose turn it is, and how long it has: a line over the phrase, in the room's colour when it is mine. */
    .room-turn {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 0.3rem 0.8rem;
        margin: 0 0 0.7rem;
        font-family: var(--font-heading);
        font-size: 0.95rem;
        font-weight: 700;
        color: var(--text-dim);
    }
    .room-turn.mine .who {
        color: var(--ruleta);
    }
    .room-turn .clock {
        font-variant-numeric: tabular-nums;
        color: var(--text);
    }
    .room-turn .clock.low {
        color: var(--miss);
    }
    .room-turn .no {
        font-weight: 600;
        color: var(--text-muted);
    }
    /* What a slice is worth, beside what the wheel says of it and in the legend. */
    .worth {
        font-weight: 700;
        color: var(--text);
    }
    .legend-note {
        margin: 0.4rem 0 0;
    }
    /* The headings of a stage's parts. */
    .part {
        margin: 0.2rem 0 0.5rem;
        font-family: var(--font-heading);
        font-size: 1.08rem;
        font-weight: 800;
        color: var(--text);
    }
    /* What each has in the round and what has happened in it, side by side where there is room. */
    .room-tables {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
        gap: 0.4rem 1.4rem;
        margin-top: 1rem;
    }
    .board.by-room li {
        grid-template-columns: 2rem minmax(0, 1fr) auto;
    }
    .board.by-room .pts {
        font-variant-numeric: tabular-nums;
    }
    .board.by-room li.took .name {
        font-weight: 800;
    }
    /* The trail of a round: a line a move, the newest first; while the round is under way it keeps to its height. */
    .room-trail {
        margin: 0;
        padding-left: 1.2rem;
        font-size: 0.94rem;
        line-height: 1.5;
        color: var(--text-dim);
    }
    .room-trail li {
        padding: 0.08rem 0;
    }
    .room-trail li.mine {
        color: var(--text);
    }
    .room-trail.whole {
        max-height: 16rem;
        overflow-y: auto;
    }
    /* The list in the result and in the room's card. */
    .ruleta-done h3.part {
        margin-top: 1rem;
    }
    /* Rounds before the latest one: who took each, with no rank to make room for. */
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
    /* A move's points on their way from the cards to the table: a chip that goes and fades. */
    .ruleta-fly {
        position: fixed;
        z-index: 5;
        transform: translate(-50%, -50%);
        font-family: var(--font-heading);
        font-size: 1.2rem;
        font-weight: 800;
        color: var(--ruleta);
        pointer-events: none;
        animation: ruleta-fly 0.9s ease-in forwards;
    }
    @keyframes ruleta-fly {
        from {
            transform: translate(-50%, -50%) scale(1.2);
            opacity: 1;
        }
        70% {
            opacity: 1;
        }
        to {
            transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.85);
            opacity: 0;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .ruleta-fly {
            display: none;
        }
    }
</style>
