<!-- src/routes/sneakle/[code]/+page.svelte
     A room. Whoever runs it may take a player out, and hand it on. Its rounds
     come one after another: whoever is counted in is dealt five words of their
     own, writes a piece hiding them and locks. When all have locked, each
     reads the others' pieces and picks five words in each; when all have read,
     the room shows what got past whom, and another round may be opened. -->
<script>
    import { onMount } from 'svelte';
    import { goto } from '$app/navigation';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RoomMembers from '#lib/components/RoomMembers.svelte';
    import RoomShare from '#lib/components/RoomShare.svelte';
    import ReadablePiece from '#lib/components/ReadablePiece.svelte';
    import SneakPiece from '#lib/components/SneakPiece.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import RoomChat from '#lib/components/RoomChat.svelte';
    import RoomVoice from '#lib/components/RoomVoice.svelte';
    import RoomClock from '#lib/components/RoomClock.svelte';
    import WritingClock from '#lib/components/WritingClock.svelte';
    import { countWords } from '#lib/oulipo/engine.js';
    import { ROOM_CLOCK, clockReadout } from '#lib/oulipo/clock-rules.js';
    import { SMUGGLE, checkSubmission, keysOverlap, smuggleKeys, smuggleSegments } from '#lib/oulipo/smuggle-rules.js';
    import { SNEAK, normalizeCode } from '#lib/oulipo/sneak-rules.js';
    import { post } from '#lib/api.js';
    import { savedPiece } from '#lib/piece.js';
    import { justArrived, newlyLocked, nothingLocked } from '#lib/announce.js';
    import { toast } from '#lib/toasts.js';
    import { ring } from '#lib/sound.js';

    /** @typedef {import('#lib/oulipo/types.js').SneakView} SneakView */
    /** @typedef {import('#lib/oulipo/types.js').SneakMember} SneakMember */
    /** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
    /** @typedef {'error' | 'noRoom' | 'removed' | 'join' | 'preparing' | 'write' | 'out' | 'waiting' | 'read' | 'readDone' | 'lateWait' | 'resolved' | 'lateRead' | 'lapsed'} Stage */
    /** @typedef {'' | 'open' | 'join' | 'prepare' | 'lock' | 'stop' | 'guess' | 'challenge' | 'next' | 'clock'} Busy */

    let { data } = $props();

    /** @typedef {{ locale: Lang, members: number, full: boolean, status: SneakView['status'] }} Preview */

    // The page is rendered per visit, so reading the loader's answer once,
    // to start from, is exactly the intent.
    // svelte-ignore state_referenced_locally
    const start = {
        locale: data.locale,
        signedIn: data.signedIn,
        view: /** @type {SneakView | null} */ (data.view),
        preview: /** @type {Preview | null} */ (data.preview),
        error: data.error,
        code: data.code
    };

    const CODE = normalizeCode(start.code);
    const HERE = `/sneakle/${CODE}`;
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(HERE)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(HERE)}`;

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        story_missing: 'duel.too_short',
        story_too_short: 'duel.too_short',
        story_too_long: 'smuggle.too_long',
        words_missing: 'smuggle.words_missing',
        no_words: 'sneak.no_words',
        already_locked: 'sneak.already_locked',
        already_resolved: 'sneak.late',
        already_guessed: 'sneak.already_guessed',
        not_in: 'sneak.late_reading',
        words_count: 'sneak.picks_bad',
        word_not_in_piece: 'sneak.picks_bad',
        word_twice: 'sneak.picks_bad',
        no_room: 'sneak.no_room',
        no_round: 'sneak.no_room',
        room_full: 'siege.room_full',
        too_many_attempts: 'siege.too_many_attempts',
        too_many_rooms: 'siege.too_many_rooms',
        not_a_member: 'siege.not_a_member',
        not_host: 'sneak.not_host',
        no_member: 'sneak.no_member',
        host_here: 'sneak.host_here',
        already_host: 'sneak.you_run',
        round_open: 'sneak.next_open',
        nobody_here: 'sneak.next_alone',
        too_many_rounds: 'sneak.next_limit',
        draft_failed: 'duel.prepare_failed',
        prompt_failed: 'duel.prepare_failed',
        no_engine: 'duel.prepare_failed',
        clock_room_alone: 'clock.room_alone',
        clock_room_taken: 'clock.room_taken',
        clock_room_started: 'clock.room_started',
        clock_room_not_yours: 'clock.room_not_yours',
        clock_room_over: 'clock.room_over_sneak',
        clock_room_not_running: 'clock.room_not_running',
        clock_room_stopped: 'clock.room_stopped',
        already_challenged: 'sneak.error_already_challenged',
        already_ruled: 'sneak.error_already_ruled',
        piece_taken: 'sneak.error_piece_taken',
        verdict_failed: 'sneak.error_verdict_failed'
    };

    /** Where the piece of a round is kept in the player's own browser, one round apart from the next. @param {string} roundId */
    const pieceKey = (roundId) => `oulipo.party:piece:sneakle:${CODE}:${roundId}`;

    /** True once the room has said this player is no longer in it: they left it elsewhere, or were taken out. */
    let apart = $state(false);
    let view = $state(start.view);
    let failure = $state(start.error);
    let prompt = $state(start.view?.prompt ?? '');
    /** True once the five words are dealt and the stimulus is in hand. */
    let prepared = $state(false);
    /** The round the page shows. */
    let roundShown = $state(start.view?.roundId ?? '');
    /** The piece: in the browser it starts as whatever was kept, for this round. It starts so once. */
    // svelte-ignore state_referenced_locally
    let story = $state(savedPiece(pieceKey(roundShown)));
    /** The round under the clock (src/lib/components/WritingClock.svelte), and the sheet held by it: the count before it opens, and after the clock has run out. */
    let clockOn = $state(false);
    let clockHeld = $state(false);
    /** The room's clock runs: true the moment its sheet opens, without waiting for the page's next ask. */
    let clockRunning = $state(false);
    /** The reading's clock — the same line under its own name — and whether it holds the picks: once it has run out, no pick changes. */
    let readClockOn = $state(false);
    let readHeld = $state(false);
    /** The sheet the clock's count is laid over. @type {HTMLElement | null} */
    let sheet = $state(null);
    let busy = $state(/** @type {Busy} */ (''));
    /** i18n key of the last message shown, and the player it names, if any. */
    let notice = $state('');
    let who = $state('');
    /** What is picked in each piece, by the player whose piece it is. @type {Record<string, string[]>} */
    let picks = $state({});
    let pollTimer = $state(/** @type {number | undefined} */ (undefined));
    /** True while the room is being asked about, so that asks do not pile up. */
    let asking = false;

    /** The room's language is the game's; the page's own words are the player's. */
    const lang = $derived(view?.locale ?? start.locale);

    /** The room's list, as RoomMembers shows it: each with what they are doing in the round. */
    const roster = $derived(
        (view?.members ?? []).map((member) => ({
            userId: member.userId,
            name: member.name,
            host: member.host,
            mine: member.mine,
            here: member.here,
            locked: member.playing && member.locked,
            done: member.playing && member.guessed,
            state: !member.here
                ? $t('sneak.away')
                : member.playing
                  ? view?.status === 'writing'
                      ? $t(member.locked ? 'sneak.locked_in' : 'sneak.still_writing')
                      : $t(member.guessed ? 'sneak.has_read' : 'sneak.reading')
                  : member.out
                    ? $t('sneak.not_playing')
                    : ''
        }))
    );
    /** The piece against its five words: which are in, and whether it fits. */
    const check = $derived(checkSubmission(story, view?.words ?? [], lang));
    /** Copies are quiet: they are not worth a line over a round being read or its result. */
    const news = new Set(['sneak.link_copied', 'sneak.code_copied']);
    /** The round before this one is over, or going nowhere, and the page has something to say about opening another. */
    const another = $derived(Boolean(view && (view.canNext || view.nextWhy)));
    /** Whoever would run the room if this player left it. */
    const afterMe = $derived(view?.members.find((one) => !one.mine) ?? null);

    /** The room's clock has run out and this player is not in the round — while it is written, and while it is read: nobody comes in to write after zero. They wait for the next one. */
    const clockOver = $derived(Boolean(view && (view.you === 'out' || view.you === 'none') && view.clock?.phase === 'out' && (view.status === 'writing' || view.status === 'guessing')));

    const stage = $derived.by(() => {
        if (apart) return /** @type {Stage} */ ('removed');
        if (failure) return /** @type {Stage} */ ('error');
        if (!view) return /** @type {Stage} */ (start.preview ? 'join' : 'noRoom');
        if (view.status === 'resolved') return view.you === 'late' ? /** @type {Stage} */ ('lateRead') : /** @type {Stage} */ ('resolved');
        if (view.status === 'lapsed') return /** @type {Stage} */ ('lapsed');
        if (view.you === 'out') return clockOver ? /** @type {Stage} */ ('waiting') : /** @type {Stage} */ ('out');
        if (view.status === 'guessing') {
            if (view.you === 'guessed') return /** @type {Stage} */ ('readDone');
            return view.you === 'guessing' ? /** @type {Stage} */ ('read') : /** @type {Stage} */ ('lateWait');
        }
        if (view.you !== 'writing') return /** @type {Stage} */ ('waiting');
        // Until the page's first ask has dealt the words, there is nothing to write with yet.
        return prepared ? /** @type {Stage} */ ('write') : /** @type {Stage} */ ('preparing');
    });

    /** The reading goes on while the round is under way. */
    const underWay = $derived(view?.status === 'writing' || view?.status === 'guessing');

    /** Those counted in who have not locked yet. */
    const waitingOn = $derived(view?.players.filter((player) => !player.locked) ?? []);
    const waitingLine = $derived(
        waitingOn.length === 1
            ? fill($t('sneak.waiting_for_one'), { name: waitingOn[0].name, locked: view?.locked ?? 0, total: view?.players.length ?? 0 })
            : fill($t('sneak.waiting_for_many'), { n: waitingOn.length, locked: view?.locked ?? 0, total: view?.players.length ?? 0 })
    );
    /** Locked players still reading. */
    const reading = $derived(view?.players.filter((player) => player.locked && !player.guessed && !player.mine) ?? []);
    const readingLine = $derived(
        reading.length === 1 ? fill($t('sneak.read_wait_one'), { name: reading[0].name }) : fill($t('sneak.read_wait_many'), { n: reading.length })
    );
    /** The player may sit out while nothing of theirs is locked for good. */
    const canSitOut = $derived(
        view?.status === 'writing' ? view.you === 'writing' : view?.status === 'guessing' && view.you === 'guessing'
    );
    /** Whether the round left this player in first place, with others at the table: the result then comes in gold. */
    const firstPlace = $derived((view?.result?.players ?? 0) > 1 && Boolean(view?.result?.table.some((row) => row.mine && row.rank === 1)));
    /** The clock of the room runs and nobody stopped it: a sheet holding a whole piece may stop it. */
    const canStop = $derived(
        Boolean(view?.clock && view.clock.phase !== 'out' && view.clock.stoppedBy === null && (clockRunning || view.clock.phase === 'run' || view.clock.phase === 'low') && view.you === 'writing')
    );
    /** The name of whoever stopped the clock of the room, if anyone did. */
    const stoppedName = $derived.by(() => {
        const by = view?.clock?.stoppedBy ?? null;
        return by ? (view?.players.find((one) => one.userId === by)?.name ?? '') : '';
    });
    /** Whether the clock of the round was stopped by this player's own hand. */
    const stoppedByMe = $derived.by(() => {
        const by = view?.clock?.stoppedBy ?? null;
        return Boolean(by && view?.players.some((one) => one.mine && one.userId === by));
    });
    const canLeave = $derived(view?.status !== 'writing' && view?.status !== 'guessing' ? true : view?.you === 'writing' || view?.you === 'out');

    /** A number with its sign, the way the games show one. @param {number} n */
    const signed = (n) => (n > 0 ? `+${n}` : String(n));

    /** The words of a message, with its numbers and names filled in. @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            n: key === 'duel.too_short' ? SMUGGLE.minWords : key === 'siege.too_many_rooms' ? SNEAK.roomsPerMember : SMUGGLE.maxWords,
            code: CODE,
            name: who,
            limit: SNEAK.roundsPerDay
        });
    }

    /** Call one of the game's endpoints. @param {string} path @param {unknown} [body] */
    const call = (path, body) => post(`/api/sneak/${path}`, body);

    /** Who has locked a piece, as this page has seen it: a piece locked while the page is open is said at the foot of the page. */
    const lockedSeen = nothingLocked();

    /** The rulings Gulliver has given that this page has spoken of, each by the round and who brought the piece. @type {Set<string>} */
    const rulingsSeen = new Set();

    /**
     * A piece was brought to Gulliver while the page was open: his line is
     * said at the foot of the page. Whoever brought it hears the answer when
     * they ask for it; the others hear of it here.
     * @param {any} next
     */
    function saidRulings(next) {
        const round = String(next?.roundId ?? '');
        let heard = false;
        for (const one of /** @type {{ challenger: string, target: string, mine?: boolean, verdict: 'in' | 'out', why: string }[]} */ (next?.challenges ?? [])) {
            const key = `${round}:${one.challenger}`;
            if (rulingsSeen.has(key)) continue;
            rulingsSeen.add(key);
            if (one.mine || justArrived()) continue;
            const writer = (/** @type {{ userId: string, name: string }[]} */ (next?.players ?? [])).find((player) => player.userId === one.target);
            sayRuling(one, writer?.name ?? '', 'pop');
            heard = true;
        }
        return heard;
    }

    /**
     * Gulliver's line at the foot of the page, in his colour, with a sound of its own.
     * @param {{ verdict: 'in' | 'out', why: string }} ruling
     * @param {string} name
     * @param {'won' | 'lost' | 'pop'} sound
     */
    function sayRuling(ruling, name, sound) {
        toast(fill($t(ruling.verdict === 'out' ? 'sneak.toast_verdict_out' : 'sneak.toast_verdict_in'), { name, why: ruling.why ? ` — “${ruling.why}”` : '' }), ruling.verdict === 'out' ? 'good' : 'bad');
        ring(sound);
    }

    /**
     * Bring a piece to Gulliver: the reader holds that it does not answer the
     * stimulus of the round. He rules on that alone; the answer is the room as
     * it stands, and his line is said at once.
     * @param {string} whose
     */
    async function challengeOne(whose) {
        busy = 'challenge';
        notice = '';
        const { ok, payload } = await call('challenge', { code: CODE, target: whose });
        busy = '';
        if (ok && payload?.code) {
            const mine = (/** @type {any[]} */ (payload.challenges ?? [])).find((one) => one.mine && one.target === whose) ?? null;
            const name = (/** @type {{ userId: string, name: string }[]} */ (payload.pieces ?? [])).find((one) => one.userId === whose)?.name ?? '';
            take(payload);
            if (mine) sayRuling(mine, name, mine.verdict === 'out' ? 'won' : 'lost');
            return;
        }
        notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** The pieces still to be brought to Gulliver, while the round is read: none that he has ruled on. */
    const openToGulliver = $derived(view?.pieces.filter((piece) => !piece.voided && !piece.challenge) ?? []);

    /** Gulliver's line on a piece, as it stands on the piece: who brought it, and what he said. @param {{ verdict: 'in' | 'out', by: string, why: string }} ruling */
    const verdictLine = (ruling) => fill($t(ruling.verdict === 'out' ? 'sneak.verdict_out' : 'sneak.verdict_in'), { name: ruling.by });

    /**
     * Another player stopped the clock of the room with a whole piece: the
     * page says who. The stop itself is heard by the clock.
     * @param {any} next
     */
    function saidWhoStopped(next) {
        const by = next?.clock?.stoppedBy ?? null;
        if (!by || by === view?.clock?.stoppedBy) return;
        const who = (/** @type {{ userId: string, name: string, mine?: boolean }[]} */ (next?.players ?? [])).find((one) => one.userId === by);
        if (who && !who.mine && !justArrived()) toast(fill($t('toast.stopped'), { name: who.name }));
    }

    /**
     * Take the room as the server now gives it, and give it back as what it is.
     * A round of another number starts from nothing: no pick, no piece and no
     * dealing carries over from the one before.
     *  @param {any} payload */
    function take(payload) {
        const round = String(payload?.roundId ?? '');
        if (round !== roundShown) {
            roundShown = round;
            picks = {};
            prepared = false;
            story = savedPiece(pieceKey(round));
            notice = '';
        }
        saidWhoStopped(payload);
        saidRulings(payload);
        view = payload;
        for (const name of newlyLocked(payload?.players ?? [], lockedSeen, round)) toast(fill($t('toast.locked'), { name }));
        return /** @type {SneakView} */ (payload);
    }

    /** The room has said this player is no longer in it. */
    function setApart() {
        stopPolling();
        apart = true;
    }

    /** @param {string} date */
    const dayName = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(start.locale, { month: 'short', day: 'numeric' });

    const stopPolling = () => {
        window.clearTimeout(pollTimer);
        pollTimer = undefined;
    };

    /** How long till the next ask: every second while the room's clock counts, so every sheet hears at once of the clock taken off; then as often as the round asks. */
    const tillNext = () => (view?.clock?.phase === 'count' ? ROOM_CLOCK.countPollMs : underWay ? SNEAK.pollMs : SNEAK.idlePollMs);
    /** Ask again soon while the round is under way, and now and then once it is over. */
    const askAgain = () => window.setTimeout(poll, tillNext());

    /**
     * Ask how the room stands, and go on asking while the page is open: to
     * learn of a piece locked, of a round opened, of who runs the room, and of
     * having been taken out. A hidden tab does not ask; it starts again when
     * it is shown.
     */
    async function poll() {
        pollTimer = undefined;
        if (!asking && !document.hidden && busy !== 'lock' && busy !== 'guess') {
            asking = true;
            try {
                const { ok, payload } = await call('state', { code: CODE });
                if (ok && payload?.code) {
                    take(payload);
                    await catchUp();
                } else if (payload?.error === 'not_a_member') return setApart();
            } finally {
                asking = false;
            }
        }
        pollTimer = askAgain();
    }
    const startPolling = () => {
        if (pollTimer === undefined) pollTimer = window.setTimeout(poll, SNEAK.pollMs);
    };

    /** Carry the page to where the room is: dealt into a round it has no words for yet. */
    async function catchUp() {
        if (stage === 'preparing') await prepare();
    }

    /** The page's first ask: it counts the player in, and carries the round as far as it will go. */
    async function refresh() {
        busy = 'open';
        const { ok, payload } = await call('state', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            await catchUp();
            startPolling();
        } else if (payload?.error === 'not_a_member') {
            setApart();
        } else if (payload?.error) {
            failure = ERROR_KEYS[payload.error] ?? 'duel.error';
        }
    }

    /** Be dealt the five words, and given the stimulus to write from. */
    async function prepare() {
        busy = 'prepare';
        notice = '';
        const { ok, payload } = await call('prepare', { code: CODE });
        busy = '';
        if (ok && payload?.words?.length && payload.prompt?.text) {
            prompt = payload.prompt.text;
            view = { .../** @type {SneakView} */ (view), words: payload.words, prompt: payload.prompt.text, promptReady: true };
            prepared = true;
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.prepare_failed';
        }
    }

    /** Enter the room, then be counted in for the round under way. */
    async function enter() {
        busy = 'join';
        notice = '';
        const { ok, payload } = await call('join', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            await catchUp();
            startPolling();
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    /**
     * Lock the piece. Under the clock (`timed`) the five words are not
     * required: the server keeps the clock, and gives way only to a round it
     * has one open for.
     * @param {boolean} [timed]
     * @returns {Promise<'sent' | 'nothing' | 'length' | 'error'>}
     */
    async function lock(timed = false) {
        const text = story.trim();
        if (busy) return 'error';
        if (timed) {
            if (!text) return 'nothing';
            if (!check.fits) return 'length';
        } else if (!check.ready) {
            return 'error';
        }
        busy = 'lock';
        notice = '';
        const { ok, payload } = await call('lock', { code: CODE, story: text, timed });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            try {
                localStorage.removeItem(pieceKey(roundShown));
            } catch {
                // nothing was kept
            }
            story = '';
            return 'sent';
        }
        notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        return 'error';
    }

    /** The clock ran out: lock what there is, as it stands. */
    function sendUnderClock() {
        return lock(true);
    }

    /** Stop the clock of the room with this whole piece: the piece is locked, the clock ends for every sheet, and the bonus is this player's. */
    async function stopTheClock() {
        const text = story.trim();
        if (busy || !check.ready) return;
        busy = 'stop';
        notice = '';
        const { ok, payload } = await call('clock/stop', { code: CODE, story: text });
        busy = '';
        if (ok && payload?.code) {
            saidWhoStopped(payload);
            view = /** @type {SneakView} */ (payload);
            ring('stop');
            try {
                localStorage.removeItem(pieceKey(roundShown));
            } catch {
                // nothing was kept
            }
            story = '';
            return;
        }
        notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /**
     * Pick a word in a piece, or take a pick back. Five at the most.
     * @param {string} whose The player whose piece it is
     * @param {string} form
     */
    function toggle(whose, form) {
        const current = picks[whose] ?? [];
        const keys = smuggleKeys(form, lang);
        const at = current.findIndex((word) => keysOverlap(smuggleKeys(word, lang), keys));
        if (at >= 0) picks = { ...picks, [whose]: current.filter((_, i) => i !== at) };
        else if (current.length < SNEAK.wordsPerPlayer) picks = { ...picks, [whose]: [...current, form] };
        else notice = 'sneak.five_picked';
    }

    /**
     * Lock the picks in one piece: five — or, once the reading's clock has
     * run out (`timed`), whatever is picked, nothing included.
     * @param {string} whose
     * @param {boolean} [timed]
     * @returns {Promise<'sent' | 'error'>}
     */
    async function sendPicks(whose, timed = false) {
        busy = 'guess';
        notice = '';
        const { ok, payload } = await call('guess', { code: CODE, target: whose, words: picks[whose] ?? [], timed });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            picks = { ...picks, [whose]: [] };
            return 'sent';
        }
        notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        return 'error';
    }

    /** The reading's clock ran out: every piece still unsent goes as it stands, with the picks it has or with none. @returns {Promise<'sent' | 'nothing' | 'error'>} */
    async function sendRestUnderClock() {
        let outcome = /** @type {'sent' | 'nothing' | 'error'} */ ('nothing');
        for (const piece of view?.pieces ?? []) {
            if (piece.guessed || piece.voided) continue;
            const went = await sendPicks(piece.userId, true);
            outcome = went === 'error' ? 'error' : outcome === 'error' ? 'error' : 'sent';
        }
        return outcome;
    }

    /** Light the clock of the room for the round under way: the same minutes for every sheet. @param {number} minutes */
    async function lightRoom(minutes) {
        busy = 'clock';
        notice = '';
        const { ok, payload } = await call('clock', { code: CODE, minutes });
        busy = '';
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Put out the clock of the room before the sheets open. Only whoever lit it, or whoever runs the room, may; the server says so. */
    async function putOutRoom() {
        const { ok, payload } = await call('clock/drop', { code: CODE });
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    async function sitOut() {
        if (!window.confirm($t('sneak.sit_out_confirm'))) return;
        busy = 'lock';
        const { ok, payload } = await call('sit-out', { code: CODE });
        busy = '';
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    async function backIn() {
        busy = 'join';
        notice = '';
        const { ok, payload } = await call('join', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            await catchUp();
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    async function leave() {
        // Whoever runs the room says who will run it after them.
        const ask = view?.host && afterMe ? fill($t('sneak.leave_run'), { name: afterMe.name }) : $t('siege.leave_confirm');
        if (!window.confirm(ask)) return;
        busy = 'lock';
        const { ok, payload } = await call('leave', { code: CODE });
        busy = '';
        if (ok) goto('/sneakle', { state: { left: true } });
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Take a player out of the room, as whoever runs it may. Their piece, if locked, stays in the round. @param {{ userId: string, name: string }} member */
    async function kickOne(member) {
        if (!window.confirm(fill($t('sneak.kick_confirm'), { name: member.name }))) return;
        busy = 'lock';
        const { ok, payload } = await call('kick', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Hand the room to another of its players. @param {{ userId: string, name: string }} member */
    async function handTo(member) {
        if (!window.confirm(fill($t('sneak.hand_confirm'), { name: member.name }))) return;
        busy = 'lock';
        const { ok, payload } = await call('host', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            who = member.name;
            notice = 'sneak.handed';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Take the room from whoever ran it and has not been seen for a while. */
    async function takeOver() {
        if (!window.confirm($t('sneak.take_confirm'))) return;
        busy = 'lock';
        const { ok, payload } = await call('host', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            notice = 'sneak.taken';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Open the room's next round, on a page of its own. */
    async function openNext() {
        busy = 'next';
        notice = '';
        const { ok, payload } = await call('next', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            await catchUp();
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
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
            await navigator.clipboard.writeText(`${location.origin}${HERE}`);
            notice = 'sneak.link_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    // Kept as it is written, under its round; nothing leaves the browser for it.
    $effect(() => {
        if (!roundShown) return;
        const key = pieceKey(roundShown);
        void story;
        try {
            if (story) localStorage.setItem(key, story);
            else localStorage.removeItem(key);
        } catch {
            // A browser that refuses storage keeps nothing; the rest works.
        }
    });

    onMount(() => {
        // Asking counts the player in for today, so the page asks only once
        // it is open: a page merely drawn never did.
        if (start.view) refresh();
        return () => stopPolling();
    });
</script>

<svelte:head>
    <title>{$t('hub.sneak_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page">
    <!-- Gulliver's ruling on a piece brought to him: what became of the piece, and under it his one sentence. -->
    {#snippet rulingLine(/** @type {import('#lib/oulipo/types.js').SneakRuling} */ ruling)}
        <p class="ruling {ruling.verdict}">
            {verdictLine(ruling)}
            {#if ruling.why}<span class="said">“{ruling.why}”</span>{/if}
        </p>
    {/snippet}
    <GameBar game="sneak" />

    <!-- Whoever is in the room has its chat at hand. -->
    {#if view}
        <RoomChat code={CODE} locale={lang} />
    {/if}

    <header class="head">
        <GameIcon icon="sneak" size={96} />
        <div>
            <h1>{$t('hub.sneak_title')}</h1>
            {#if view}
                <p class="tagline">{fill($t('sneak.code'), { code: view.code })}</p>
            {:else}
                <p class="tagline">{$t('sneak.tagline')}</p>
            {/if}
        </div>
    </header>

    {#if stage !== 'write' && notice && !news.has(notice)}
        <p class="notice" aria-live="assertive">{noticeText(notice)}</p>
    {/if}

    <!-- Whoever is in the room may speak and hear the others (RoomVoice.svelte), through every stage of a round. -->
    {#if view && !apart && !failure}
        <RoomVoice code={CODE} />
    {/if}

    {#if stage === 'noRoom' || stage === 'error' || stage === 'removed'}
        <section class="glass-surface card center">
            <p class="lead">{$t(stage === 'error' ? failure : stage === 'removed' ? 'sneak.removed' : 'sneak.no_room')}</p>
            <div class="row">
                <a class="btn-secondary" href="/sneakle">{$t('sneak.join_title')}</a>
            </div>
        </section>
    {:else if stage === 'join'}
        <section class="glass-surface card center">
            <h2><GameIcon icon="sneak" />{$t('sneak.join_room_title')}</h2>
            <p class="lead">
                {fill($t('sneak.join_room_body'), {
                    n: start.preview?.members ?? 0,
                    max: SNEAK.maxPlayers,
                    lang: $t(`siege.lang.${start.preview?.locale ?? 'en'}`)
                })}
            </p>
            {#if start.preview?.status && start.preview.status !== 'writing'}
                <p class="note">{$t('sneak.join_room_late')}</p>
            {/if}
            <details class="howto left">
                <summary>{$t('sneak.how_title')}</summary>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('sneak.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('sneak.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('sneak.rule_3')}</p></li>
                </ol>
                <p class="note">{$t('sneak.rule_note')}</p>
            </details>
            <div class="row">
                <button class="btn-primary big" type="button" onclick={enter} disabled={busy !== '' || start.preview?.full === true}>
                    {busy === 'join' ? '…' : $t('siege.join')}
                </button>
            </div>
            {#if start.preview?.full}<p class="note">{$t('siege.room_full')}</p>{/if}
        </section>
    {:else if view}
        <!-- The room: its code, and who is in for today. -->
        <section class="glass-surface card">
            <div class="room-head">
                <div>
                    {#if view.roundNo}
                        <p class="eyebrow">
                            {fill($t('sneak.round'), { no: view.roundNo })} · {view.roundDate === view.date ? $t('sneak.today') : dayName(view.roundDate)}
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
                    <RoomShare code={CODE} path={HERE} game="hub.sneak_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
                    {#if view.canTakeHost}
                        <button class="btn-secondary small" type="button" onclick={takeOver} disabled={busy !== ''}>
                            {$t('sneak.take')}
                        </button>
                    {/if}
                    {#if canSitOut}
                        <button class="btn-secondary small" type="button" onclick={sitOut} disabled={busy !== ''}>
                            {$t('sneak.sit_out')}
                        </button>
                    {/if}
                    {#if canLeave}
                        <button class="btn-secondary small" type="button" onclick={leave} disabled={busy !== ''}>
                            {$t('siege.leave')}
                        </button>
                    {/if}
                </div>
            </div>
            {#if view.locale !== start.locale}
                <p class="note">{fill($t('sneak.room_language'), { lang: $t(`siege.lang.${view.locale}`) })}</p>
            {/if}
            {#if view.host}
                <p class="note">{$t('sneak.you_run')}</p>
            {/if}
            <!-- Everyone in the room, in the order they entered it; whoever runs it may act on any other (RoomMembers.svelte). -->
            <RoomMembers members={roster} runs={view.host} {busy} onhand={handTo} onkick={kickOne} />
        </section>

        {#if stage === 'preparing'}
            <section class="glass-surface card center">
                {#if busy === 'prepare' || busy === 'open'}
                    <p class="waiting"><span class="dot" aria-hidden="true"></span>{$t('sneak.dealing')}</p>
                {:else}
                    <button class="btn-primary" type="button" onclick={prepare}>{$t('duel.retry')}</button>
                {/if}
            </section>
        {:else if stage === 'out'}
            <section class="glass-surface card center">
                <p class="lead">{$t('sneak.sit_back_in_body')}</p>
                <div class="row">
                    <button class="btn-primary" type="button" onclick={backIn} disabled={busy !== ''}>{$t('sneak.sit_back_in')}</button>
                </div>
            </section>
        {:else if stage === 'write'}
            <section class="glass-surface card">
                <h2><GameIcon icon="prompt" />{$t('sneak.prompt_label')}</h2>
                <p class="prompt">{prompt}</p>
                <details class="howto">
                    <summary>{$t('sneak.how_title')}</summary>
                    <ol class="steps">
                        <li><span class="step s1">1</span><p>{$t('sneak.rule_1')}</p></li>
                        <li><span class="step s2">2</span><p>{$t('sneak.rule_2')}</p></li>
                        <li><span class="step s3">3</span><p>{$t('sneak.rule_3')}</p></li>
                    </ol>
                    <p class="note">{$t('sneak.rule_note')}</p>
                </details>
            </section>

            <section class="glass-surface card" bind:this={sheet}>
                <h2><GameIcon icon="write" />{$t('sneak.piece_label')}</h2>
                <ul class="smuggle-words" aria-label={$t('sneak.dealt')}>
                    {#each check.matches as item (item.word)}
                        <li class="word-pill" class:found={item.found}>
                            {#if item.found}<span class="pill-mark" aria-hidden="true">✓</span>{/if}
                            {item.word}
                        </li>
                    {/each}
                </ul>
                {#if view.clock}
                    <!-- The room lit its clock: it is every sheet's now, and the player's own is not shown. -->
                    <WritingClock
                        game="sneak"
                        room={view.clock}
                        serverNow={view.serverNow}
                        canRemove={view.canDropClock}
                        onremove={putOutRoom}
                        roundKey={view.roundId}
                        active
                        writing={story}
                        {sheet}
                        minWords={SMUGGLE.minWords}
                        maxWords={SMUGGLE.maxWords}
                        onexpire={sendUnderClock}
                        bind:on={clockOn}
                        bind:blocked={clockHeld}
                        bind:running={clockRunning}
                    />
                {:else}
                    <!-- No clock for the room yet: anyone at their sheet may light one, and each sheet may keep a clock of its own. -->
                    <RoomClock canOpen={view.canOpenClock} disabled={busy !== ''} onpick={lightRoom} />
                    <WritingClock
                        game="sneak"
                        code={CODE}
                        roundKey={view?.roundId ?? ''}
                        active={stage === 'write'}
                        writing={story}
                        {sheet}
                        minWords={SMUGGLE.minWords}
                        maxWords={SMUGGLE.maxWords}
                        onexpire={sendUnderClock}
                        bind:on={clockOn}
                        bind:blocked={clockHeld}
                    />
                {/if}
                <textarea
                    class="sheet"
                    bind:value={story}
                    oninput={() => (notice = '')}
                    maxlength={SMUGGLE.maxChars}
                    rows="9"
                    placeholder={$t('sneak.placeholder')}
                    disabled={busy !== '' || clockHeld}
                    aria-label={$t('sneak.piece_label')}
                ></textarea>
                <p class="count">{fill($t('smuggle.count'), { n: check.wordCount, min: SMUGGLE.minWords, max: SMUGGLE.maxWords })}</p>
                <div class="row">
                    <button class="btn-primary big" type="button" onclick={() => lock(clockOn)} disabled={busy !== '' || !(clockOn ? check.fits && story.trim().length > 0 : check.ready)}>
                        {busy === 'lock' ? '…' : $t('sneak.lock')}
                    </button>
                    {#if canStop}
                        <!-- With the five words in the piece: it goes in, and the clock of the room ends for every sheet. -->
                        <button class="btn-primary big stop" type="button" onclick={stopTheClock} disabled={busy !== '' || !check.ready} title={$t('sneak.stop_hint')}>
                            {busy === 'stop' ? '…' : fill($t('sneak.stop_clock'), { n: SNEAK.stopBonus })}
                        </button>
                    {/if}
                    <!-- Beside the button: why it is off, while it is off; what it does, once it is on. -->
                    <span class="note">
                        {#if !check.fits}
                            {check.wordCount < SMUGGLE.minWords ? fill($t('sneak.need_min'), { min: SMUGGLE.minWords }) : fill($t('smuggle.too_long'), { max: SMUGGLE.maxWords })}
                        {:else if check.missing.length}
                            {clockOn ? $t('clock.no_five') : $t('sneak.need_words')}
                        {:else}
                            {$t('sneak.lock_hint')}
                        {/if}
                    </span>
                </div>
                {#if notice}<p class="notice" aria-live="assertive">{noticeText(notice)}</p>{/if}
            </section>
        {:else if stage === 'waiting'}
            <section class="glass-surface card center">
                {#if clockOver}
                    <!-- Nobody comes in to write once the room's clock has run out. -->
                    <p class="locked"><GameIcon icon="score" size={36} />{stoppedName ? fill($t('sneak.stopped_by'), { name: stoppedName }) : $t('clock.room_over')}</p>
                    <p class="lead">{$t('clock.room_over_sneak')}</p>
                {:else}
                    <p class="locked"><GameIcon icon="score" size={36} />{$t('sneak.waiting')}</p>
                    <p class="lead">{waitingOn.length ? waitingLine : $t('sneak.need_another')}</p>
                    {#if view.clock && view.clock.phase !== 'out'}
                        <!-- The room's clock, ticking while the others write; once it has run out, it is not shown standing still. -->
                        <WritingClock game="sneak" room={view.clock} serverNow={view.serverNow} roundKey={view.roundId} />
                    {/if}
                    <p class="note">{$t('sneak.waiting_note')}</p>
                    <p class="note">{$t('sneak.can_leave')}</p>
                {/if}
            </section>
        {:else if stage === 'read' || stage === 'readDone' || stage === 'lateWait'}
            {#if stage === 'read'}
                <section class="glass-surface card">
                    <h2><GameIcon icon="sneak" size={40} />{$t('sneak.read_title')}</h2>
                    <p class="note">{$t('sneak.read_lead')}</p>
                    <!-- The reading may have a clock of its own. It covers nothing: the texts are what is read. -->
                    <WritingClock
                        game="sneak-read"
                        code={CODE}
                        roundKey={`read:${view.roundId}`}
                        active
                        cover={false}
                        onexpire={sendRestUnderClock}
                        bind:on={readClockOn}
                        bind:blocked={readHeld}
                    />
                    {#if !readClockOn}<p class="note">{$t('clock.read_hint')}</p>{/if}
                </section>
                {#each view.pieces as piece (piece.userId)}
                    {#if piece.voided}
                        <!-- A piece Gulliver took from the round on a challenge: there to be read, and earning nobody anything. -->
                        <section class="glass-surface card voided">
                            <h2>{fill($t('sneak.piece_of'), { name: piece.name })}</h2>
                            {#if piece.challenge}{@render rulingLine(piece.challenge)}{/if}
                            <ReadablePiece story={piece.story} {lang} picked={[]} onpick={() => {}} disabled />
                        </section>
                    {:else if !piece.guessed}
                        <section class="glass-surface card">
                            <h2>{fill($t('sneak.piece_of'), { name: piece.name })}</h2>
                            <ReadablePiece story={piece.story} {lang} picked={picks[piece.userId] ?? []} onpick={(form) => toggle(piece.userId, form)} disabled={busy !== '' || readHeld} />
                            <div class="row picks">
                                <div class="chips">
                                    {#each picks[piece.userId] ?? [] as word, i (i)}
                                        <button class="chip static picked" type="button" onclick={() => toggle(piece.userId, word)} disabled={busy !== '' || readHeld}>{word}</button>
                                    {/each}
                                    {#each Array(SNEAK.wordsPerPlayer - (picks[piece.userId] ?? []).length) as _, i (i)}
                                        <span class="chip free" aria-hidden="true"></span>
                                    {/each}
                                </div>
                                <button
                                    class="btn-primary"
                                    type="button"
                                    onclick={() => sendPicks(piece.userId)}
                                    disabled={busy !== '' || readHeld || (picks[piece.userId] ?? []).length !== SNEAK.wordsPerPlayer}
                                >
                                    {busy === 'guess' ? '…' : $t('sneak.send_picks')}
                                </button>
                            </div>
                            <p class="note">{(picks[piece.userId] ?? []).length === SNEAK.wordsPerPlayer ? $t('sneak.send_hint') : $t('sneak.picked_note')}</p>
                            {#if piece.challenge}
                                <!-- Somebody brought it to Gulliver, and he let it stand: it is read like the others, and cannot be brought again. -->
                                {@render rulingLine(piece.challenge)}
                            {:else if view.canChallenge}
                                <button class="btn-secondary small challenge" type="button" onclick={() => challengeOne(piece.userId)} disabled={busy !== '' || readHeld}>
                                    {busy === 'challenge' ? '…' : $t('sneak.challenge')}
                                </button>
                                <p class="note">{fill($t('sneak.challenge_hint'), { n: SNEAK.challengeWon, m: -SNEAK.challengeLost })}</p>
                            {/if}
                        </section>
                    {:else}
                        <section class="glass-surface card">
                            <h2>{fill($t('sneak.piece_of'), { name: piece.name })}</h2>
                            <p class="note"><GameIcon icon="score" size={26} />{$t('sneak.picks_locked')}</p>
                            {#if piece.challenge}
                                {@render rulingLine(piece.challenge)}
                            {:else if view.canChallenge}
                                <button class="btn-secondary small challenge" type="button" onclick={() => challengeOne(piece.userId)} disabled={busy !== '' || readHeld}>
                                    {busy === 'challenge' ? '…' : fill($t('sneak.challenge_of'), { name: piece.name })}
                                </button>
                            {/if}
                        </section>
                    {/if}
                {/each}
            {:else if stage === 'readDone'}
                <section class="glass-surface card center">
                    <p class="locked"><GameIcon icon="score" size={36} />{$t('sneak.read_done')}</p>
                    <p class="lead">{readingLine}</p>
                    {#if view.canChallenge && openToGulliver.length}
                        <!-- While the others read, a piece may still be brought to Gulliver. -->
                        <div class="challenges">
                            {#each openToGulliver as piece (piece.userId)}
                                <button class="btn-secondary small challenge" type="button" onclick={() => challengeOne(piece.userId)} disabled={busy !== ''}>
                                    {busy === 'challenge' ? '…' : fill($t('sneak.challenge_of'), { name: piece.name })}
                                </button>
                            {/each}
                        </div>
                        <p class="note">{fill($t('sneak.challenge_hint'), { n: SNEAK.challengeWon, m: -SNEAK.challengeLost })}</p>
                    {/if}
                    <p class="note">{$t('sneak.read_wait_note')}</p>
                    <p class="note">{$t('sneak.can_leave')}</p>
                </section>
            {:else}
                <section class="glass-surface card center">
                    <p class="lead">{$t('sneak.late_reading')}</p>
                    <p class="note">{$t('sneak.read_wait_note')}</p>
                </section>
            {/if}
        {:else if stage === 'lapsed'}
            <section class="glass-surface card center">
                <p class="lead">{$t('sneak.lapsed')}</p>
            </section>
        {:else if view.result}
            {#if stage === 'lateRead'}
                <section class="glass-surface card center">
                    <p class="lead">{$t('sneak.late')}</p>
                </section>
            {/if}
            {#if view.status === 'resolved'}
                <section class="glass-surface card">
                    <p class="locked"><GameIcon icon="sneak" size={36} />{fill($t('sneak.resolved'), { n: view.result.players })}</p>
                    {#if view.result.mine}
                        <dl class="tiles" data-win={firstPlace ? 'true' : undefined}>
                            <div class="tile score">
                                <dt>{$t('duel.score')}</dt>
                                <dd>{signed(view.result.mine.score)}</dd>
                            </div>
                            <div class="tile hit">
                                <dt>{$t('sneak.result_smuggled')}</dt>
                                <dd class="hit">{signed(view.result.mine.smuggled)}</dd>
                            </div>
                            <div class="tile bonus">
                                <dt>{$t('sneak.result_caught')}</dt>
                                <dd>{signed(view.result.mine.caught)}</dd>
                            </div>
                            {#if view.result.mine.bonus !== 0}
                                <div class="tile restrain">
                                    <dt>{$t('sneak.result_bonus')}</dt>
                                    <dd>{signed(view.result.mine.bonus)}</dd>
                                </div>
                            {/if}
                        </dl>
                        <p class="caption">
                            {fill($t('sneak.your_place'), {
                                rank: view.result.table.find((row) => row.mine)?.rank ?? 0,
                                total: view.result.players
                            })}
                        </p>
                        {#if view.clock?.stoppedBy}
                            <p class="caption">
                                {stoppedByMe ? fill($t('sneak.stopped_line'), { n: SNEAK.stopBonus }) : fill($t('sneak.stopped_by'), { name: stoppedName })}
                            </p>
                        {/if}
                        <div class="discord-actions">
                            <ShareDiscord game="sneak" code={CODE} resetKey={view.roundId} />
                            <ShareDiscord game="sneak" kind="piece" code={CODE} resetKey={view.roundId} />
                        </div>
                    {/if}
                </section>

                <section class="glass-surface card">
                    <h2><GameIcon icon="board" />{$t('sneak.table_title')}</h2>
                    <ol class="board">
                        {#each view.result.table as row (row.userId)}
                            <li class:mine={row.mine} data-rank={row.rank}>
                                <span class="rank">{row.rank}</span>
                                <span class="name">
                                    {row.name}
                                    {#if row.mine}<small> · {$t('duel.you')}</small>{/if}
                                </span>
                                <span class="marks">
                                    <i class="mark hit"></i>{signed(row.smuggled)}
                                    <i class="mark bonus"></i>{signed(row.caught)}
                                </span>
                                <span class="pts">{signed(row.score)}</span>
                            </li>
                        {/each}
                    </ol>
                    <p class="caption">{$t('sneak.table_note')}</p>
                    <ul class="smuggle-legend" aria-label={$t('smuggle.legend_label')}>
                        <li><span class="swatch sm-smuggled"></span>{$t('sneak.legend_smuggled')}</li>
                        <li><span class="swatch sm-caught"></span>{$t('sneak.legend_caught')}</li>
                        <li><span class="swatch sm-decoy"></span>{$t('sneak.legend_decoy')}</li>
                        {#if view.result.pieces.some((piece) => piece.absent.length > 0)}
                            <li><span class="swatch sm-absent"></span>{$t('sneak.legend_absent')}</li>
                        {/if}
                    </ul>
                    {#if view.result.mine?.timedMinutes != null}
                        <p class="caption">{fill($t('clock.line'), { n: view.result.mine.timedMinutes, time: clockReadout(view.result.mine.clockSeconds ?? 0) })}</p>
                    {/if}
                    {#if view.result.mine?.readTimedMinutes != null}
                        <p class="caption">{fill($t('clock.read_line'), { n: view.result.mine.readTimedMinutes, time: clockReadout(view.result.mine.readClockSeconds ?? 0) })}</p>
                    {/if}
                </section>

                {#each view.result.pieces as piece, i (piece.userId)}
                    {@const segments = smuggleSegments(piece.story, piece.smuggled, piece.spotted, piece.decoys, lang)}
                    <section class="glass-surface card" class:voided={piece.voided}>
                        <h2>{fill($t('sneak.piece_of'), { name: piece.name })}</h2>
                        {#if piece.challenge}
                            {@render rulingLine(piece.challenge)}
                            {#if piece.challenge.mine}
                                <p class="caption">{fill($t(piece.challenge.verdict === 'out' ? 'sneak.challenge_line_won' : 'sneak.challenge_line_lost'), { n: piece.challenge.verdict === 'out' ? SNEAK.challengeWon : SNEAK.challengeLost })}</p>
                            {/if}
                        {/if}
                        <SneakPiece {segments} />
                        <div class="chips">
                            {#each piece.caughtBy as one (one.word)}
                                {@const gone = piece.absent.includes(one.word)}
                                <!-- A piece taken from the round: its words are shown plain, neither past everybody nor caught. -->
                                <span class="chip static" class:smuggled={!piece.voided && one.names.length === 0 && !gone} class:caught={!piece.voided && one.names.length > 0} class:absent={gone}>
                                    {one.word}
                                    {#if !piece.voided || gone || one.names.length}
                                        <small> · {gone ? $t('sneak.word_absent') : one.names.length ? fill($t('sneak.caught_by'), { names: one.names.join(', ') }) : $t('sneak.past_everyone')}</small>
                                    {/if}
                                </span>
                            {/each}
                        </div>
                        {#if piece.reads.length}
                            <ul class="reads">
                                {#each piece.reads as read (read.readerId)}
                                    <li class:mine={read.mine}>
                                        <span class="name">{read.name}{#if read.mine}<small> · {$t('duel.you')}</small>{/if}</span>
                                        <span class="detail">
                                            {fill($t(read.hits.length === 1 ? 'sneak.read_hits_one' : 'sneak.read_hits_many'), { hits: read.hits.length })},
                                            {fill($t(read.decoys.length === 1 ? 'sneak.read_miss_one' : 'sneak.read_miss_many'), { decoys: read.decoys.length })}
                                        </span>
                                        <span class="pts">{signed(read.points)}</span>
                                    </li>
                                {/each}
                            </ul>
                        {:else}
                            <p class="note">{$t('sneak.nobody_read')}</p>
                        {/if}
                        <p class="caption">
                            {fill($t('sneak.smuggled_line'), { n: piece.smuggled.length, total: piece.words.length })}
                        </p>
                        {#if piece.voided}<p class="caption">{$t('sneak.voided_note')}</p>{/if}
                    </section>
                {/each}
            {/if}
        {/if}

        <!-- Once the round is over, or going nowhere, the room may play another. -->
        {#if another}
            <section class="glass-surface card center">
                {#if view.canNext}
                    <button class="btn-primary big" type="button" onclick={openNext} disabled={busy !== ''}>
                        {busy === 'next' ? '…' : $t('sneak.next')}
                    </button>
                    <p class="note">{$t('sneak.next_hint')}</p>
                {:else if view.nextWhy === 'alone'}
                    <p class="note">{$t('sneak.next_alone')}</p>
                {:else}
                    <p class="note">{fill($t('sneak.next_limit'), { limit: SNEAK.roundsPerDay })}</p>
                {/if}
            </section>
        {/if}

        {#if !data.signedIn && (stage === 'waiting' || stage === 'read' || stage === 'readDone' || stage === 'resolved')}
            <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                <p>{$t('sneak.guest_nudge')}</p>
                <div class="signin-links">
                    <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                    <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                </div>
            </div>
        {/if}

        {#if view.earlier.length}
            <section class="glass-surface card">
                <h2><GameIcon icon="board" />{$t('sneak.earlier_title')}</h2>
                <ol class="board earlier">
                    {#each view.earlier as one (one.no)}
                        <li>
                            <span class="name">{fill($t('sneak.round'), { no: one.no })} · {dayName(one.date)}</span>
                            <span class="pts">
                                {one.status === 'lapsed' ? '—' : one.score === null ? $t('sneak.did_not_play') : signed(one.score)}
                            </span>
                        </li>
                    {/each}
                </ol>
            </section>
        {/if}
    {/if}
</div>

<style>
    .room-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem 1rem;
    }
    .eyebrow {
        margin: 0;
        color: var(--text-muted);
        font-size: 0.8rem;
        font-weight: 700;
        letter-spacing: 0.09em;
        text-transform: uppercase;
    }
    /* A code is short and read out loud: spread its letters. */
    .code {
        margin: 0.15rem 0 0;
        font-family: var(--font-display);
        font-weight: 900;
        font-size: 1.9rem;
        letter-spacing: 0.22em;
        color: var(--text);
    }
    .actions {
        margin-top: 0;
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

    .sheet {
        display: block;
        width: 100%;
        margin-top: 1rem;
        padding: 0.9rem 1rem;
        font-family: var(--font-reading, inherit);
        font-size: 1.05rem;
        line-height: 1.65;
        color: var(--text);
        background: var(--surface);
        border: 1.5px solid var(--border);
        border-radius: 14px;
        resize: vertical;
    }
    .sheet:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 2px;
        border-color: var(--accent);
    }
    .count {
        margin: 0.5rem 0 0;
        color: var(--text-muted);
        font-size: 0.86rem;
        font-weight: 600;
    }

    .picks {
        align-items: center;
        margin-top: 1rem;
    }
    .picks .chips {
        flex: 1 1 12rem;
    }
    .chip.smuggled {
        background: var(--mint-soft, #eaf6f2);
        border-color: var(--mint, #b5e0d5);
    }
    .chip.caught {
        background: var(--coral-soft, #fdf0ee);
        border-color: var(--coral, #f0a198);
    }
    /* A dealt word the piece does not hold: nobody's. */
    .chip.absent {
        border-style: dashed;
        color: var(--text-muted);
    }
    .chip small {
        font-weight: 600;
        color: var(--text-dim);
    }

    .reads {
        list-style: none;
        margin: 1rem 0 0;
        padding: 0;
        display: grid;
        gap: 0.25rem;
    }
    .reads li {
        display: grid;
        grid-template-columns: auto 1fr auto;
        align-items: center;
        gap: 0.75rem;
        padding: 0.35rem 0.6rem;
        border-radius: 8px;
        font-size: 0.94rem;
    }
    .reads li.mine {
        background: var(--accent-bg);
        font-weight: 700;
    }
    .reads .detail {
        color: var(--text-dim);
        font-size: 0.86rem;
        font-weight: 600;
    text-align: center;
    }
    .reads .pts {
        font-variant-numeric: tabular-nums;
    }
</style>
