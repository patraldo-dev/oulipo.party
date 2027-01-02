<!-- src/routes/ruleta/+page.svelte
     Ruleta: the wheel of restrictions. A phrase Gulliver wrote under one
     secret restriction stands with its letters hidden; a round holds eight
     turns, and each turn the wheel says what letter may be asked for. The
     phrase or the secret may be named at any moment, each for a turn: naming
     the secret is the top prize. The wheel is drawn by the server and only
     turns here for the eye; nothing asks a model once the phrase is written.
     A letter or the hint that spends the last turn leaves one last chance to
     name — or to see the answer. Every move is said by a toast (toasts.js), a
     letter found by as many dings as it has places (sound.js), and the phrase
     is cards that turn (RuletaTiles.svelte). Said, the phrase
     is the bronze at once, and the round goes on while it has turns so that
     the secret may still be named — or ends there, by a touch. While few people play, a player whose day's round is over may play
     another on another phrase of the day: kept, and counting for nothing. The
     phrase of the day is asked for from here if the night's warming did not
     write it. The door to the rooms stands in the header (RuletaRoomDoor.svelte).
     -->
<script>
    import { onMount, tick } from 'svelte';
    import { page } from '$app/state';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RuletaRoomDoor from '#lib/components/RuletaRoomDoor.svelte';
    import RuletaTiles from '#lib/components/RuletaTiles.svelte';
    import RuletaWheel from '#lib/components/RuletaWheel.svelte';
    import RuletaGuess from '#lib/components/RuletaGuess.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { resultCame } from '#lib/announce.js';
    import { intoView } from '#lib/into-view.js';
    import { leave, toast } from '#lib/toasts.js';
    import { ring } from '#lib/sound.js';
    import { REST_MS, SPIN_MS, angleOf, angleTo, colourOf, turnTo } from '#lib/oulipo/ruleta-wheel.js';
    import { DAYS_OWN, RULETA, SLICES, allowedLetters, folded, isParam, isSlice, kindOf, sliceOf, trailGlyphs } from '#lib/oulipo/ruleta-rules.js';
    import { REVEAL, revealFrom } from '#lib/oulipo/ruleta-reveal.js';

    /** @typedef {import('#lib/oulipo/types.js').RuletaRoundView} RuletaRoundView */
    /** @typedef {import('#lib/oulipo/types.js').RuletaBoardRow} RuletaBoardRow */
    /** @typedef {import('#lib/oulipo/ruleta-rules.js').Mark} Mark */
    /** @typedef {{ readonly id: 'none' | 'bronze' | 'silver' | 'gold', readonly glyph: string }} Medal */

    let { data } = $props();

    // Snapshot loader data once to seed reactive client state cleanly.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        today: data.today,
        rounds: /** @type {RuletaRoundView[]} */ (data.rounds ?? []),
        board: /** @type {RuletaBoardRow[]} */ (data.board ?? []),
        rooms: /** @type {import('#lib/oulipo/types.js').RuletaRoomRow[]} */ (data.rooms ?? [])
    };

    const lang = initial.locale;
    /** Reached from a room the player has just left: the page says so, and the door in the header no longer holds that room. */
    const justLeft = $derived(page.state?.left === true);
    const LOGIN = '/sign-in?redirect=%2Fruleta';
    const SIGNUP = '/sign-up?redirect=%2Fruleta';
    const PIPS = Array.from({ length: RULETA.turns }).map((_, at) => at);
    const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    /** The medals, from none to gold. */
    const MEDALS = /** @type {Medal[]} */ ([
        { id: 'none', glyph: '' },
        { id: 'bronze', glyph: '🥉' },
        { id: 'silver', glyph: '🥈' },
        { id: 'gold', glyph: '🥇' }
    ]);
    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        no_engine: 'ruleta.writing_failed',
        ai_ceiling: 'ruleta.writing_failed',
        day_failed: 'ruleta.writing_failed',
        ruleta_limit: 'ruleta.limit_reached',
        again_limit: 'ruleta.again_limit',
        first_round_first: 'ruleta.first_round_first',
        no_round: 'ruleta.no_round',
        round_over: 'ruleta.round_over',
        slice_pending: 'ruleta.slice_pending',
        no_slice: 'ruleta.no_slice',
        no_turns_left: 'ruleta.no_turns_left',
        turn_conflict: 'ruleta.turn_conflict',
        only_name: 'ruleta.only_name',
        already_said: 'ruleta.already_said',
        letter_not_allowed: 'ruleta.not_allowed',
        bad_letter: 'ruleta.not_allowed',
        letter_again: 'ruleta.asked_again'
    };

    /** The player's rounds of the day: the day's first, then those played again in their order. */
    let rounds = $state(initial.rounds);
    /** The day's table. */
    let board = $state(initial.board);
    // The page opens on a round played again that is still open — the page was closed in the middle of it — and else on the day's.
    const opening = initial.rounds.find((one) => one.replay > DAYS_OWN && !one.over) ?? initial.rounds.find((one) => one.replay === DAYS_OWN) ?? null;
    let playing = $state(opening?.replay ?? DAYS_OWN);
    /** The day's phrase is being asked for, and the line that says why its asking did not come. */
    let pending = $state(false);
    let failed = $state('');
    /** The slice that waited for the player when the page was loaded, if one did. */
    const waitingAtLoad = opening && !opening.over && !opening.phraseSaid ? opening.slice : '';
    /** The slice the wheel has come to rest on, to be told once it has; '' while it turns or none waits. A slice that waited when the page was loaded waits still. */
    let landed = $state(waitingAtLoad);
    /** The turns of the wheel, clockwise, as it stands: on the slice that waits, if one does. */
    let wheelTurns = $state(waitingAtLoad ? angleOf(waitingAtLoad) : 0);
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
    /** The panel of guessing (RuletaGuess.svelte): it holds the kind, the parameter and the phrase; its field takes the cursor when a guess is all that remains. @type {{ focus: () => void } | null} */
    let guess = $state(/** @type {{ focus: () => void } | null} */ (null));
    /** Where the reveal of a result stands while it is played: 0 the guess standing, 1 the first secret, 2 the second, 3 the rest; 3 before any, and once whole. */
    let act = $state(3);
    /** The line of the first act, set by the move that ended the round — the phrase said or the secret named, and never what was guessed: the cards say the phrase as they turn, and the rule's card as it turns over; '' when the round ended another way. */
    let revealLine = $state('');
    /** How the cards of the result come: laid and turning one after another, as a phrase not yet shown does; still and open when the phrase was shown before the round ended, and for a whole result. */
    let revealDeal = $state(false);
    /** How long before the first card turns, and how much of their turning is over already: a whole result has all of it behind. */
    let revealHold = $state(0);
    let revealSkip = $state(0);
    /** The rule's card of a result: 'waiting' face down for its act, 'turning' as it turns over whole, 'open'. The page says it by data-rule, which the stylesheet reads. @type {'waiting' | 'turning' | 'open'} */
    let ruleFace = $state('open');
    /** The reveal’s timers, to be let go with the page. @type {number[]} */
    let revealTimers = [];
    /** Whether the page is up in a browser: nothing is asked for before it is. */
    let live = $state(false);
    let busy = $state(false);
    let againBusy = $state(false);
    /** The letter the last move brought to light — '*' for the whole phrase — whose cards turn one after another; '' when none did. */
    let fresh = $state('');
    /** The round that ended by a move on this page, and was not found ended on loading: its cards are set out turning. */
    let endedId = $state('');
    /** What the page said at the foot and still stands, to let it go when a round ends. @type {number[]} */
    let standing = [];

    /** Whether the day's phrase was asked for already, so it is not asked for twice at once. */
    let askedFor = false;


    /** The round on the page, or null while the day's phrase is not there. */
    const round = $derived(rounds.find((one) => one.replay === playing) ?? null);
    /** The day's own round. */
    const dayRound = $derived(rounds.find((one) => one.replay === DAYS_OWN) ?? null);
    /** A round played again that is still open and is not the one on the page. */
    const againOpen = $derived(rounds.find((one) => one.replay > DAYS_OWN && !one.over && one.replay !== playing) ?? null);
    const onDay = $derived(playing <= DAYS_OWN);
    /** What the stage is called: the day's round, or another by its number. */
    const heading = $derived(onDay ? $t('ruleta.day_heading') : fill($t('ruleta.again_heading'), { n: playing }));
    /** The slice that waits to be played; '' while none does. */
    const waiting = $derived(round && !round.over && !round.phraseSaid ? round.slice : '');
    /** The letters the waiting slice lets be asked for. */
    const allowed = $derived(waiting && waiting !== 'hint' ? allowedLetters(waiting, lang) : []);
    /** What was named already and was not the secret, as `kind:param`. */
    const tried = $derived(new Set((round?.trail ?? []).filter((one) => one.type === 'guess' && !one.phrase && one.kind && one.right !== true).map((one) => `${one.kind}:${one.param ?? ''}`)));
    /** The line over the panel of guessing: that a guess may be made now, and what waits first when it may not. */
    const guessLead = $derived.by(() => {
        if (!round || round.over) return '';
        if (!quiet) return $t(spinning ? 'ruleta.spinning' : 'ruleta.guess_other');
        if (waiting) return $t('ruleta.guess_slice');
        return $t('ruleta.guess_mine');
    });
    /** The longest word of the phrase on the page: the tiles are sized to it. */
    const longest = $derived(Math.max(1, ...(round?.words ?? []).map((one) => one.length)));
    /** The letters asked for, and whether each is in the phrase. */
    const askedOf = $derived(new Map((round?.asked ?? []).map((one) => [one.letter, one.found])));
    /** The round is open, and nothing is being asked of the server, and the wheel is at rest. */
    const quiet = $derived.by(() => Boolean(round && !round.over) && !busy && !spinning);
    /** The turns are spent and the round stands open: one last chance to say the phrase or to name the secret, and the wheel is done. */
    const lastChance = $derived(Boolean(round && !round.over && round.left === 0));
    const maySpin = $derived(quiet && Boolean(round && round.left > 0) && waiting === '' && round?.phraseSaid !== true);
    const mayName = $derived(quiet && waiting === '');

    /** Human-readable date for the quiet paper eyebrow, and for the line to copy. @param {string} iso */
    function formatDay(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        if (!y || !m || !d) return iso;
        try {
            return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
        } catch {
            return iso;
        }
    }

    /** A word of the acrostic as it is shown: OULIPO keeps its capitals; the others are ordinary words. @param {string} word */
    const shownWord = (word) => (word.toUpperCase() === 'OULIPO' ? 'OULIPO' : word.toLowerCase());
    /** The parameter of a secret as it is read: the letter, or the word. @param {string} which @param {string} value */
    const readParam = (which, value) => (which === 'acrostic' ? shownWord(value) : fill($t('ruleta.the_letter'), { letter: value }));

    /** Put a round as the server sent it among the day's, and read the table anew if it ended. @param {RuletaRoundView} sent */
    function keep(sent) {
        const before = rounds.find((one) => one.replay === sent.replay);
        rounds = [...rounds.filter((one) => one.replay !== sent.replay), sent].sort((a, b) => a.replay - b.replay);
        if (!sent.over || before?.over) return;
        // The round ended by this move: its result is revealed in its acts, and a medal is said when they are done.
        endedId = sent.id;
        for (const id of standing.splice(0)) leave(id);
        void refreshBoard();
        // And it is brought into view for whoever was down at the guessing.
        window.requestAnimationFrame(() => {
            const card = document.querySelector('.ruleta-done');
            const top = card?.getBoundingClientRect().top ?? 0;
            if (card && (top < 0 || top > window.innerHeight * 0.4)) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        playReveal(sent, before?.phraseSaid === true);
    }

    /**
     * Play the result of a round that ended by a move on this page in its
     * acts (ruleta-reveal.js): the guess that took it stands; then the
     * secret that took it — the rule's card turning over whole, or the
     * phrase's cards one after another — then the other, a breath after; and
     * the rest rises once both are shown, the result said as a result is and
     * the medal by a toast. A result found on a page stands whole.
     * @param {RuletaRoundView} sent
     * @param {boolean} known Whether the phrase was shown before the round ended: its cards stand open, and only the rule is revealed
     */
    function playReveal(sent, known) {
        for (const timer of revealTimers) window.clearTimeout(timer);
        revealTimers = [];
        const medal = MEDALS[sent.medal];
        // The last act: the rest rises, the result is said as a result is (announce.js — the medal’s note, and the shower for the gold), and the medal by a toast.
        const done = () => {
            act = 3;
            void tick().then(() => {
                const card = document.querySelector('.ruleta-done');
                if (card && !document.hidden) resultCame(card);
            });
            if (medal.glyph) toast($t(`ruleta.medal_title_${medal.id}`), medal.id === 'gold' ? 'gold' : 'good');
        };
        const letters = sent.words.join('').length;
        /** The phrase's cards first when the phrase took the round, the rule's card first when the rule did. @type {import('#lib/oulipo/ruleta-reveal.js').RevealHow} */
        const how = { stand: revealLine !== '', first: sent.how === 'rule' ? 'rule' : 'cards', known };
        // For whoever asks that nothing move, the result stands whole at once, said as a result is.
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const now = revealFrom(letters, still ? Infinity : 0, how);
        revealDeal = now.deal;
        revealHold = now.cardsAfter;
        revealSkip = now.cardsSkip;
        act = now.act;
        if (now.whole) {
            ruleFace = 'open';
            done();
            return;
        }
        ruleFace = 'waiting';
        /** What is due in `ms`: a secret that is due at once is not left waiting for a moment that never comes. @param {number} ms @param {() => void} then */
        const inA = (ms, then) => {
            if (ms > 0) revealTimers.push(window.setTimeout(then, ms));
            else if (ms === 0) then();
        };
        /** The rule's card turns over whole, on two notes of its own, and opens the act that is its own: a breath after the cards, or a breath before them. */
        const turnRule = () => {
            ruleFace = 'turning';
            act = Math.max(act, now.ruleAct);
            ring('secret');
        };
        // Each secret opens the act that is its own: the cards turn one after another, a ding for every second card;
        inA(now.cardsAfter, () => (act = Math.max(act, now.cardsAct)));
        for (const at of now.dings) inA(at, () => ring('hit'));
        inA(now.ruleAfter, turnRule);
        inA(now.ruleEnd, () => (ruleFace = 'open'));
        inA(now.rest, done);
    }
    /** Say it at the foot of the page, and keep its number: when a round ends, what was said on the way goes. @param {string} text @param {import('#lib/toasts.js').Kind} [kind] */
    function tell(text, kind = 'info') {
        const id = toast(text, kind);
        if (id) standing.push(id);
        return id;
    }

    /** Why a request did not come, said at the foot of the page. @param {unknown} payload */
    function complain(payload) {
        tell($t(ERROR_KEYS[String(/** @type {{ error?: unknown }} */ (payload)?.error ?? '')] ?? 'duel.error'), 'bad');
    }

    /** What the move just kept came to, said at the foot of the page: the letter, and how many times it is there — or that it is not, or that the turn was given back — or the hint, in its words. @param {RuletaRoundView} sent */
    function saidOfMove(sent) {
        const last = sent.trail[sent.trail.length - 1];
        if (last?.type === 'hint') {
            fresh = '';
            tell(fill($t('ruleta.toast_hint'), { hint: $t(sent.hint) }), 'info');
            ring('pop');
            return;
        }
        if (last?.type !== 'letter') return;
        const letter = last.letter ?? '';
        fresh = letter;
        const places = sent.words.reduce((n, word) => n + [...folded(word)].filter((one) => one === letter).length, 0);
        if (last.refunded) tell(fill($t('ruleta.toast_refunded'), { letter: letter.toUpperCase() }), 'good');
        else if (last.found) tell(fill($t(places === 1 ? 'ruleta.toast_found_one' : 'ruleta.toast_found_many'), { letter: letter.toUpperCase(), n: places }), 'good');
        else tell(fill($t('ruleta.toast_absent'), { letter: letter.toUpperCase() }), 'bad');
        if (!last.found) return;
        // A ding for each place the letter has, as each of its cards turns over — the toast said aloud, a tenth of a second apart, and ten at the most.
        for (let at = 0; at < Math.min(places, 10); at++) window.setTimeout(() => ring('hit'), 320 + at * 110);
    }

    /** A round sent after midnight belongs to the new day: the page opens on it. @param {RuletaRoundView} sent */
    function sameDay(sent) {
        if (sent.date === initial.today) return true;
        window.location.reload();
        return false;
    }

    /** Read the day's table. */
    async function refreshBoard() {
        const { ok, payload } = await post('/api/ruleta/board');
        if (ok && Array.isArray(payload?.board)) board = /** @type {RuletaBoardRow[]} */ (payload.board);
    }

    /** Stand the wheel as a round has it, without turning to it: on the slice that waits, or at rest. @param {RuletaRoundView | null} which */
    function standWheel(which) {
        const slice = which && !which.over && !which.phraseSaid ? which.slice : '';
        still = true;
        wheelTurns = slice ? angleOf(slice) : 0;
        landed = slice;
        // The next frames have the wheel where it was put; only then may it turn again.
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => (still = false)));
    }

    /**
     * Have the day's phrase written if it is not there yet, and the day's
     * round opened. Whoever asks first has it written and anyone who arrives
     * meanwhile waits for that writing; a letter left out takes the model that
     * thinks a minute, so the wait can be long.
     */
    async function prepare() {
        if (!live || askedFor) return;
        askedFor = true;
        pending = true;
        failed = '';
        // A body, were it empty: without one the helper would ask by GET, and the route answers POST alone.
        const { ok, payload } = await post('/api/ruleta/prepare', {});
        pending = false;
        askedFor = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === DAYS_OWN && Array.isArray(sent.words)) {
            if (!sameDay(sent)) return;
            keep(sent);
            standWheel(sent);
            return;
        }
        failed = ERROR_KEYS[String(payload?.error ?? '')] ?? 'ruleta.writing_failed';
    }

    /** Ask again for the day's phrase, after its writing did not come. */
    function retryPrepare() {
        failed = '';
        void prepare();
    }

    /** Spin the wheel: the server draws the slice, and the wheel turns here until it is under the pointer — standing out over the screen, for a player's own spin. */
    async function spin() {
        if (!maySpin) return;
        spinning = true;
        landed = '';
        caption = null;
        // The wheel comes out to the middle of the screen while the server draws, unless the player asked for no movement.
        const turning = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SPIN_MS + 150;
        window.clearTimeout(rest);
        pop = turning > 0;
        const { ok, payload } = await post('/api/ruleta/spin', { replay: playing });
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        // The slice that loses the turn is taken back as it is given: the round has spent the turn already, and says which slice it was (`gave`, '' for any other slice).
        const given = String(sent?.gave || sent?.slice || '');
        if (sent?.replay === playing && isSlice(given)) {
            if (!sameDay(sent)) return;
            keep(sent);
            const lost = sent.gave === 'lose';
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
                    // The wheel takes the turn itself: said aloud, and heard.
                    if (lost) {
                        tell($t('ruleta.toast_lose'), 'bad');
                        ring('lost');
                    }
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
        complain(payload);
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
    async function ask(letter = '') {
        if (!waiting || busy) return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/ask', { replay: playing, letter });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            landed = '';
            saidOfMove(sent);
            if (lastChance) tell($t('ruleta.last_toast'), 'bad');
            // The hint just taken is brought into view when it began under the fold: on a telephone the wheel’s row may end at the very edge of the screen.
            if (letter === '' && sent.hint) void tick().then(() => intoView('.ruleta-hint'));
            return;
        }
        complain(payload);
    }

    /** Say the phrase from the panel. @param {string} said */
    async function sayIt(said) {
        const text = said.trim();
        if (!mayName || text === '') return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, phrase: text });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            // Only a round that the phrase itself ended opens on a guess standing.
            revealLine = payload?.verdict === 'right' && sent.over ? $t('ruleta.reveal_says_mine') : '';
            keep(sent);
            if (payload?.verdict === 'right') {
                // The phrase stands whole now: every card still hidden turns.
                fresh = '*';
                standWheel(sent);
                if (!sent.over) tell(fill($t(sent.left === 1 ? 'ruleta.said_toast_one' : 'ruleta.said_toast_many'), { n: sent.left }), 'good');
                return;
            }
            tell($t('ruleta.wrong_phrase'), 'bad');
            return;
        }
        complain(payload);
    }

    /** Name the secret from the panel: the round ends on the secret; another truth of the phrase costs the turn. @param {string} which @param {string} with_ */
    async function nameIt(which, with_) {
        if (!mayName || !isParam(which, with_, lang) || tried.has(`${which}:${with_.toLowerCase()}`)) return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, kind: which, param: with_ });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            // Only a round that the naming itself ended opens on a guess standing.
            revealLine = payload?.verdict === 'right' && sent.over ? $t('ruleta.reveal_names_mine') : '';
            keep(sent);
            if (payload?.verdict === 'right' || sent.over) return;
            tell($t(payload?.verdict === 'weaker' ? 'ruleta.weaker' : 'ruleta.wrong_kind'), 'bad');
            return;
        }
        complain(payload);
    }

    /** End the round by hand: with the phrase said, keep the bronze; on the last chance, see the answer. */
    async function keepBronze() {
        if (!quiet || !(round?.phraseSaid || lastChance)) return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/finish', { replay: playing });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            // A round ended by a touch has no guess standing over it.
            revealLine = '';
            keep(sent);
            return;
        }
        complain(payload);
    }

    /** Ask for another round, after the day's: kept, and counting nothing. */
    async function playAgain() {
        if (againBusy) return;
        againBusy = true;
        const { ok, payload } = await post('/api/ruleta/again', {});
        againBusy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok && Number.isInteger(payload?.round?.replay) ? (payload?.round ?? null) : null);
        if (sent && Array.isArray(sent.words)) {
            if (!sameDay(sent)) return;
            keep(sent);
            playing = sent.replay;
            fresh = '';
            standWheel(sent);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        complain(payload);
    }

    /** Back from a round played again to the day's own: its result, its sharing and the way to another. */
    function backToDay() {
        playing = DAYS_OWN;
        fresh = '';
        standWheel(dayRound);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /** What a turn came to, in words. @param {Mark} one */
    function trailText(one) {
        if (one.type === 'hint') return $t('ruleta.trail_hint');
        if (one.type === 'letter') return fill($t(one.refunded ? 'ruleta.trail_refunded' : one.found ? 'ruleta.trail_found' : 'ruleta.trail_absent'), { letter: one.letter ?? '' });
        if (one.phrase) return $t(one.right ? 'ruleta.trail_phrase' : 'ruleta.trail_wrong');
        const named = one.kind ? ` (${$t(kindOf(one.kind).name)}${one.param ? ` · ${readParam(one.kind, one.param)}` : ''})` : '';
        return $t(one.weaker ? 'ruleta.trail_weaker' : one.right ? 'ruleta.trail_rule' : 'ruleta.trail_wrong') + named;
    }

    /** Spoiler-free share line for today's round: the medal, the turns and the trail alone — never the phrase. */
    function buildShareResult() {
        const own = dayRound;
        if (!own?.over) return '';
        return [
            `oulipo.party · Ruleta · ${formatDay(initial.today)}`,
            fill($t(`ruleta.share_${MEDALS[own.medal].id}`), { n: own.turns, left: own.endedLeft }),
            trailGlyphs(own.trail),
            `${location.origin}/ruleta`
        ].join('\n');
    }

    /** @param {string} text @param {string} copiedKey */
    async function deliverShare(text, copiedKey) {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · Ruleta · ${initial.today}`, text });
                return;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(text);
            toast($t(copiedKey), 'good');
        } catch {
            toast($t('duel.copy_failed'), 'bad');
        }
    }

    function shareResult() {
        const text = buildShareResult();
        if (text) return deliverShare(text, 'duel.copied');
    }

    /** Put the focus on the first letter the slice lets be asked for: from the wheel, the round goes on by keyboard. */
    function focusAKey() {
        // The first letter the slice lets be asked for; under the hint, the hint's own button.
        /** @type {HTMLElement | null} */ (document.querySelector('.ruleta-key:not(:disabled), .ruleta-side button.btn-primary:not(:disabled)'))?.focus({ preventScroll: true });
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
        if (/^[a-z]$/.test(one) && keyState(one) === 'free') {
            event.preventDefault();
            void ask(one);
        }
    }

    // On the last chance the cursor stands in the phrase, ready for the guess.
    $effect(() => {
        if (!lastChance || !live) return;
        void tick().then(() => guess?.focus());
    });

    onMount(() => {
        live = true;
        window.addEventListener('keydown', typedKey);
        if (!rounds.some((one) => one.replay === DAYS_OWN)) void prepare();
        return () => {
            window.clearTimeout(rest);
            for (const timer of revealTimers) window.clearTimeout(timer);
            window.removeEventListener('keydown', typedKey);
        };
    });
</script>

<svelte:head>
    <title>{$t('hub.ruleta_title')} — oulipo.party</title>
    <meta name="description" content={$t('ruleta.tagline')} />
</svelte:head>

<div class="game-page ruleta-page">
    <GameBar game="ruleta" />

    <header class="head ruleta-head">
        <GameIcon icon="ruleta" size={64} />
        <div>
            <p class="paper-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.ruleta_title')}</h1>
            <p class="tagline">{$t('ruleta.tagline')}</p>
        </div>
        <!-- The door to the rooms: a touch starts one, a code joins one, and the rooms this player is in are the way back. -->
        <RuletaRoomDoor rooms={initial.rooms} news={justLeft ? 'siege.left' : ''} />
    </header>

    {#if round?.over}
        <!-- ── The round as it came out: the medal, the secret, the phrase, the trail ── -->
        {@const medal = MEDALS[round.medal] ?? MEDALS[0]}
        {@const ofLast = round.trail[round.trail.length - 1]?.last === true}
        <!-- The result says how it came, and — once both secrets are shown — whether it was taken by the secret: the layout sounds it, and the gold brings the shower (announce.js). A result that came by a move on this page is revealed in its acts (data-act): the phrase by its cards turning one after another, the rule by its card turning over whole (data-rule), the one that took the round first; one found on a page stands whole. -->
        <section class="glass-surface card ruleta-done day" class:came={round.id === endedId} data-act={round.id === endedId ? act : 3} data-rule={round.id === endedId ? ruleFace : 'open'} style="--ruleta-flip: {REVEAL.flipMs}ms" aria-label={$t(`ruleta.medal_title_${medal.id}`)} data-win={round.id !== endedId || act >= 3 ? (medal.id === 'gold' ? 'true' : medal.id === 'none' ? 'false' : 'medal') : undefined}>
            <h2>
                {#if medal.glyph}<span class="ruleta-medal" aria-hidden="true">{medal.glyph}</span>{/if}
                <span>{$t(`ruleta.medal_title_${medal.id}`)}</span>
            </h2>
            {#if round.id === endedId && act === 0 && revealLine}
                <!-- The first act: the guess that took the round stands a moment, the cards still hidden and the rule's card face down. -->
                <p class="ruleta-reveal-line" aria-live="assertive">{revealLine}</p>
            {/if}
            <div class="reveal-phrase">
                <p class="ruleta-label ruleta-phrase-title">{$t('ruleta.phrase_was')}</p>
                <RuletaTiles words={round.words} {longest} whole deal={round.id === endedId && revealDeal} after={revealHold} skip={revealSkip} />
            </div>

            {#if round.secret}
                <!-- The rule has a card of its own: face down from the first act, it turns over whole in its act — the phrase is told by its cards, the rule by this one. -->
                <div class="ruleta-secret reveal-secret" aria-label={round.id === endedId && ruleFace === 'waiting' ? $t('ruleta.secret_back') : undefined}>
                    <div class="ruleta-secret-inner">
                        {#if round.id === endedId && ruleFace !== 'open'}
                            <div class="ruleta-secret-side ruleta-secret-back" aria-hidden="true">
                                <span class="ruleta-seal" aria-hidden="true">?</span>
                                <span class="ruleta-secret-name">{$t('ruleta.secret_back')}</span>
                            </div>
                        {/if}
                        <div class="ruleta-secret-side ruleta-secret-face" aria-hidden={round.id === endedId && ruleFace === 'waiting'}>
                            <span class="ruleta-label">{$t('ruleta.secret_was')}</span>
                            <b>{$t(kindOf(round.secret.kind).name)}</b>
                            {#if round.secret.param}
                                <span class="ruleta-param">{readParam(round.secret.kind, round.secret.param)}</span>
                            {/if}
                        </div>
                    </div>
                </div>
            {/if}

            <!-- The third act: what the round came to, and what happened in it. -->
            <div class="reveal-rest">
                <p class="ruleta-outcome">{ofLast && round.how ? $t(`ruleta.outcome_last_${round.how}`) : fill($t(`ruleta.outcome_${round.how || 'none'}`), { n: round.turns })}</p>

                <p class="ruleta-label">{$t('ruleta.trail_label')}</p>
                <ol class="ruleta-trail">
                    {#each round.trail as one, ti (ti)}
                        <li style="--at: {ti}"><span class="ruleta-glyph" aria-hidden="true">{trailGlyphs([one])}</span>{trailText(one)}</li>
                    {/each}
                </ol>

                <div class="reveal-actions">
                    {#if onDay}
                        <button type="button" class="btn-primary" onclick={shareResult}>{$t('smuggle.share_result')}</button>
                        <ShareDiscord game="ruleta" resetKey={round.id} small={false} />
                    {:else}
                        <!-- A round played again shares nothing: only the way back to the day's. -->
                        <button type="button" class="btn-secondary" onclick={backToDay}>{$t('ruleta.back_to_day')}</button>
                    {/if}
                    <button type="button" class={onDay ? 'btn-secondary' : 'btn-primary'} onclick={playAgain} disabled={againBusy}>
                        {againOpen ? fill($t('ruleta.resume'), { n: againOpen.replay }) : $t('ruleta.again')}
                    </button>
            </div>
            {#if againBusy}
                <p class="paper-waiting" aria-live="polite">
                    <span class="dot" aria-hidden="true"></span>
                    <span>{$t('ruleta.writing')}</span>
                </p>
            {/if}
            </div>
        </section>
    {:else if !round}
        <!-- ── The day's phrase is not there yet ── -->
        <section class="paper-stage ruleta-stage" aria-label={$t('ruleta.day_heading')}>
            <div class="ruleta-banner">
                <GameIcon icon="ruleta" size={46} />
                <h2>{$t('ruleta.day_heading')}</h2>
            </div>
            <p class="paper-waiting" aria-live="polite">
                {#if failed}
                    <span>{$t(failed)}</span>
                    <button type="button" class="btn-secondary small" onclick={retryPrepare}>{$t('ruleta.retry')}</button>
                {:else}
                    <span class="dot" aria-hidden="true"></span>
                    <span>{$t('ruleta.writing')}</span>
                {/if}
            </p>
        </section>
    {:else}
        <!-- ── The round being played: the phrase with its letters hidden, the wheel, the keyboard, the naming ── -->
        <section class="paper-stage ruleta-stage" role="group" aria-label={heading}>
            <div class="ruleta-banner">
                <GameIcon icon="ruleta" size={46} />
                <h2>
                    <span>{heading}</span>
                    {#if !onDay}<span class="ruleta-again">{$t('ruleta.again_line')}</span>{/if}
                </h2>
            </div>
            <div class="ruleta-turns">
                <span>{$t('ruleta.turns_label')}</span>
                <ol aria-hidden="true">
                    {#each PIPS as at (at)}
                        <li class:spent={at < round.turns}></li>
                    {/each}
                </ol>
                <span>{fill($t(round.left === 1 ? 'ruleta.turns_left_one' : 'ruleta.turns_left_many'), { n: round.left })}</span>
                {#if !onDay}
                    <button type="button" class="text-link" onclick={backToDay}>{$t('ruleta.back_to_day')}</button>
                {/if}
            </div>

            <RuletaTiles words={round.words} {longest} label={$t('ruleta.phrase_label')} {fresh} />

            {#if lastChance}
                <!-- The turns are spent: no more wheel, and one naming remains — or the answer. -->
                <p class="ruleta-last" role="status">
                    <b>{$t('ruleta.last_title')}</b>
                    <span>{$t('ruleta.last_note')}</span>
                </p>
            {:else if !round.phraseSaid}
                <div class="ruleta-top">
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
                            {:else}
                                <span>{$t('ruleta.no_slice')}</span>
                            {/if}
                        </p>
                        {#if landed === 'hint'}
                            <button type="button" class="btn-primary" onclick={() => ask()} disabled={busy}>{$t('ruleta.take_hint')}</button>
                        {:else}
                            <button type="button" class="btn-primary" class:ready={maySpin} onclick={spin} disabled={!maySpin}>{$t('ruleta.spin')}</button>
                        {/if}
                    </div>
                </div>

                {#if round.hint}
                    <!-- The hint beside the button that took it, under the wheel: on a telephone it stood below the keys, a scroll away (the user, 2027-01-01). -->
                    <p class="ruleta-hint"><b>{$t('ruleta.hint_label')}</b><span>{$t(round.hint)}</span></p>
                {/if}

                <!-- What the wheel holds, so a player knows what a turn may ask of them. -->
                <ul class="ruleta-legend" aria-label={$t('ruleta.wheel_label')}>
                    {#each SLICES as one, at (one.id)}
                        <li class:on={landed === one.id}>
                            <i style="background: var(--ruleta-c-{at + 1})" aria-hidden="true"></i>
                            {$t(one.name)}
                        </li>
                    {/each}
                </ul>

                <div class="ruleta-keys" role="group" aria-label={$t('ruleta.keyboard_label')}>
                    {#each LETTERS as letter, at (letter)}
                        {@const state = keyState(letter.toLowerCase())}
                        <button
                            type="button"
                            class="ruleta-key {state}"
                            style={at === 18 ? 'grid-column-start: 2' : ''}
                            disabled={state !== 'free' || !waiting || waiting === 'hint' || busy || spinning}
                            aria-label={`${letter}${state === 'found' ? ` — ${$t('ruleta.key_found')}` : state === 'absent' ? ` — ${$t('ruleta.key_absent')}` : state === 'blocked' ? ` — ${$t('ruleta.not_allowed')}` : ''}`}
                            onclick={() => ask(letter.toLowerCase())}
                        >
                            {letter}
                        </button>
                    {/each}
                </div>
                {#if waiting === '' || spinning}
                    <p class="ruleta-key-note">{$t('ruleta.no_slice')}</p>
                {:else if waiting !== 'hint'}
                    <p class="ruleta-key-note">{$t('ruleta.ask_letter')}</p>
                {/if}
            {/if}

            <!-- Guessing, in one panel (RuletaGuess.svelte): the phrase said or the secret named, one field and one button for each, and Enter sends. With the phrase said, the way to keep the bronze; on the last chance, the way to the answer. -->
            <RuletaGuess
                bind:this={guess}
                {lang}
                on={mayName}
                lead={guessLead}
                hint={round.hint}
                words={round.words}
                sayNote={$t(lastChance ? 'ruleta.last_form_note' : 'ruleta.say_note')}
                ruleNote={$t(lastChance ? 'ruleta.last_form_note' : 'ruleta.name_note')}
                maySay={!round.phraseSaid}
                busy={busy}
                {tried}
                resetKey={round.id}
                ids="ruleta"
                onsay={(said) => void sayIt(said)}
                onname={(which, with_) => void nameIt(which, with_)}
            >
                {#if round.phraseSaid}
                    <button type="button" class="btn-secondary small" onclick={keepBronze} disabled={busy}>{$t('ruleta.keep_bronze')}</button>
                {:else if lastChance}
                    <button type="button" class="btn-secondary small" onclick={keepBronze} disabled={busy}>{$t('ruleta.reveal')}</button>
                {/if}
            </RuletaGuess>
        </section>
    {/if}

    {#if dayRound?.over && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('ruleta.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}

    <section class="glass-surface card board-card">
        <h2><GameIcon icon="board" size={32} />{$t('ruleta.board_title')}</h2>
        <p class="note">{$t('ruleta.board_note')}</p>
        {#if board.length === 0}
            <p class="note">{$t('ruleta.board_empty')}</p>
        {:else}
            <ol class="board by-smuggle ruleta-board">
                {#each board as row (row.id)}
                    {@const medal = MEDALS[row.medal] ?? MEDALS[0]}
                    <li class:mine={row.mine}>
                        <span class="rank">{row.place}</span>
                        <span class="name">
                            {row.name}
                            {#if row.mine}<span class="you">· {$t('ruleta.you')}</span>{/if}
                        </span>
                        <span class="smuggle-standing">
                            <b>{medal.glyph} {$t(`ruleta.medal_${medal.id}`)}</b>
                            <small>{fill($t(row.left === 1 ? 'ruleta.left_one' : 'ruleta.left_many'), { n: row.left })}</small>
                        </span>
                    </li>
                {/each}
            </ol>
        {/if}
    </section>
</div>
