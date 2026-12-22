<!-- src/routes/ruleta/+page.svelte
     Ruleta: the wheel of restrictions. A phrase Gulliver wrote under one
     secret restriction stands with its letters hidden; a round holds eight
     turns, and each turn the wheel says what letter may be asked for. The
     phrase or the secret may be named at any moment, each for a turn: naming
     the secret is the top prize. The wheel is drawn by the server and only
     turns here for the eye; nothing asks a model once the phrase is written.
     A letter or the hint that spends the last turn leaves one last chance to
     name — or to see the answer. Every move is said by a toast (toasts.js),
     and the phrase is cards that turn (RuletaTiles.svelte). Said, the phrase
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
    import GameCards from '#lib/components/GameCards.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RuletaRoomDoor from '#lib/components/RuletaRoomDoor.svelte';
    import RuletaTiles from '#lib/components/RuletaTiles.svelte';
    import RuletaWheel from '#lib/components/RuletaWheel.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { leave, toast } from '#lib/toasts.js';
    import { note, ring, ticking } from '#lib/sound.js';
    import { SPIN_MS, angleOf, angleTo, colourOf, turnTo } from '#lib/oulipo/ruleta-wheel.js';
    import { DAYS_OWN, KINDS, RULETA, SLICES, allowedLetters, folded, isParam, isSlice, kindOf, parametersOf, sliceOf, trailGlyphs } from '#lib/oulipo/ruleta-rules.js';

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
    /** What stops the ticks of the wheel, while it turns. @type {(() => void) | null} */
    let stopTicks = null;
    /** The naming of the secret: the kind chosen and its parameter. */
    // A hint the round already holds names the kind of the secret: that kind comes forward on the list.
    const firstKind = /** @type {string} */ (kindHinted(opening?.hint ?? '') || KINDS[0].id);
    let kind = $state(firstKind);
    let param = $state(parametersOf(firstKind, lang)[0] ?? '');
    /** The phrase as it is typed. */
    let phrase = $state('');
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

    /** The kind of the secret that a hint names: the kind whose hint it is. @param {string} hint */
    function kindHinted(hint) {
        return KINDS.find((one) => one.hint === hint)?.id ?? '';
    }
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
    /** The parameters the kind chosen may be named with. */
    const params = $derived(parametersOf(kind, lang));
    const paramReady = $derived(isParam(kind, param, lang) && !tried.has(`${kind}:${String(param).toLowerCase()}`));
    /** The longest word of the phrase on the page: the tiles are sized to it. */
    const longest = $derived(Math.max(1, ...(round?.words ?? []).map((one) => one.length)));
    /** The letters asked for, and whether each is in the phrase. */
    const askedOf = $derived(new Map((round?.asked ?? []).map((one) => [one.letter, one.found])));
    /** Card status line for Ruleta itself in the row: the medal of the day's round, once it is over. */
    const ruletaLine = $derived(dayRound?.over ? $t(`hub.ruleta_${MEDALS[dayRound.medal].id}`) : '');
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
        // The round ended by this move: its result comes with its cards turning, and a medal is said.
        endedId = sent.id;
        for (const id of standing.splice(0)) leave(id);
        const medal = MEDALS[sent.medal];
        if (medal.glyph) toast($t(`ruleta.medal_title_${medal.id}`), medal.id === 'gold' ? 'gold' : 'good');
        void refreshBoard();
        // And it is brought into view for whoever was down at the naming.
        window.requestAnimationFrame(() => {
            const card = document.querySelector('.ruleta-done');
            const top = card?.getBoundingClientRect().top ?? 0;
            if (card && (top < 0 || top > window.innerHeight * 0.4)) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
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
            const hinted = kindHinted(sent.hint);
            if (hinted) pickKind(hinted);
            tell(fill($t('ruleta.toast_hint'), { hint: $t(sent.hint) }), 'info');
            ring('pop');
            return;
        }
        if (last?.type !== 'letter') return;
        const letter = last.letter ?? '';
        fresh = letter;
        const places = sent.words.reduce((n, word) => n + [...folded(word)].filter((one) => one === letter).length, 0);
        if (last.refunded) tell(fill($t('ruleta.toast_refunded'), { letter: letter.toUpperCase() }), 'good');
        else if (last.found) {
            tell(fill($t(places === 1 ? 'ruleta.toast_found_one' : 'ruleta.toast_found_many'), { letter: letter.toUpperCase(), n: places }), 'good');
            // A note for each card as it turns over: the cards turn one after another, a tenth of a second apart.
            for (let at = 0; at < Math.min(places, 10); at++) window.setTimeout(() => note(at), 320 + at * 110);
        } else tell(fill($t('ruleta.toast_absent'), { letter: letter.toUpperCase() }), 'bad');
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

    /** Spin the wheel: the server draws the slice, and the wheel turns here until it is under the pointer. */
    async function spin() {
        if (!maySpin) return;
        spinning = true;
        landed = '';
        const { ok, payload } = await post('/api/ruleta/spin', { replay: playing });
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        const given = String(sent?.slice ?? '');
        if (sent?.replay === playing && isSlice(given)) {
            if (!sameDay(sent)) return;
            keep(sent);
            // The wheel speaks while it turns, unless the player asked for no movement.
            const turning = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SPIN_MS + 150;
            stopTicks?.();
            stopTicks = turning ? ticking(turning) : null;
            // Never a shorter way back: at least two whole turns ahead of where the wheel stands.
            wheelTurns = turnTo(wheelTurns, angleTo(given));
            window.setTimeout(
                () => {
                    stopTicks?.();
                    stopTicks = null;
                    spinning = false;
                    landed = given;
                    // The keys take the focus from here: whoever turned the wheel may go on by keyboard.
                    void tick().then(focusAKey);
                },
                turning
            );
            return;
        }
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
            return;
        }
        complain(payload);
    }

    /** The first parameter of a kind that was not tried already in this round. @param {string} which */
    function firstFree(which) {
        const list = parametersOf(which, lang);
        return list.find((one) => !tried.has(`${which}:${one.toLowerCase()}`)) ?? list[0] ?? '';
    }

    /** Choose the kind of the secret to name; its first parameter comes with it. @param {string} which */
    function pickKind(which) {
        kind = which;
        param = firstFree(which);
    }

    /** Say the phrase. */
    async function sayIt() {
        if (!mayName || phrase.trim() === '') return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, phrase });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            if (payload?.verdict === 'right') {
                // The phrase stands whole now: every card still hidden turns.
                fresh = '*';
                phrase = '';
                standWheel(sent);
                if (!sent.over) tell(fill($t(sent.left === 1 ? 'ruleta.said_toast_one' : 'ruleta.said_toast_many'), { n: sent.left }), 'good');
                return;
            }
            tell($t('ruleta.wrong_phrase'), 'bad');
            return;
        }
        complain(payload);
    }

    /** Name the secret: the round ends on the secret; another truth of the phrase costs the turn. */
    async function nameIt() {
        if (!mayName || !paramReady) return;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, kind, param });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            if (payload?.verdict === 'right' || sent.over) return;
            tell($t(payload?.verdict === 'weaker' ? 'ruleta.weaker' : 'ruleta.wrong_kind'), 'bad');
            // What was named and was not the secret is set aside, and the next one comes forward.
            param = firstFree(kind);
            return;
        }
        complain(payload);
    }

    /** The phrase said from its form. @param {SubmitEvent} event */
    function submitPhrase(event) {
        event.preventDefault();
        return sayIt();
    }

    /** The secret named from its form. @param {SubmitEvent} event */
    function submitName(event) {
        event.preventDefault();
        return nameIt();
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
            phrase = '';
            fresh = '';
            pickKind(KINDS[0].id);
            standWheel(sent);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        complain(payload);
    }

    /** Back from a round played again to the day's own: its result, its sharing and the way to another. */
    function backToDay() {
        playing = DAYS_OWN;
        phrase = '';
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
        void tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector('.ruleta-name input[type="text"]:not(:disabled)'))?.focus());
    });

    onMount(() => {
        live = true;
        window.addEventListener('keydown', typedKey);
        if (!rounds.some((one) => one.replay === DAYS_OWN)) void prepare();
        return () => {
            stopTicks?.();
            window.removeEventListener('keydown', typedKey);
        };
    });
</script>

<svelte:head>
    <title>{$t('hub.ruleta_title')} — oulipo.party</title>
    <meta name="description" content={$t('ruleta.tagline')} />
</svelte:head>

<div class="game-page ruleta-page">
    <GameCards active="ruleta" status={{ ruleta: ruletaLine }} />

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
        <!-- The result says it came, and how: the layout sounds it, and the gold brings the shower (announce.js). -->
        <section class="glass-surface card ruleta-done" class:came={round.id === endedId} aria-label={$t(`ruleta.medal_title_${medal.id}`)} data-win={medal.id === 'gold' ? 'true' : medal.id === 'none' ? 'false' : 'medal'}>
            <h2>
                {#if medal.glyph}<span class="ruleta-medal" aria-hidden="true">{medal.glyph}</span>{/if}
                <span>{$t(`ruleta.medal_title_${medal.id}`)}</span>
            </h2>
            <p class="ruleta-outcome">{ofLast && round.how ? $t(`ruleta.outcome_last_${round.how}`) : fill($t(`ruleta.outcome_${round.how || 'none'}`), { n: round.turns })}</p>

            {#if round.secret}
                <div class="ruleta-secret">
                    <span class="ruleta-label">{$t('ruleta.secret_was')}</span>
                    <b>{$t(kindOf(round.secret.kind).name)}</b>
                    {#if round.secret.param}
                        <span class="ruleta-param">{readParam(round.secret.kind, round.secret.param)}</span>
                    {/if}
                </div>
            {/if}

            <p class="ruleta-label ruleta-phrase-title">{$t('ruleta.phrase_was')}</p>
            <RuletaTiles words={round.words} {longest} whole deal={round.id === endedId} />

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
                    <RuletaWheel turns={wheelTurns} {still} />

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

            {#if round.hint}
                <p class="ruleta-hint"><b>{$t('ruleta.hint_label')}</b><span>{$t(round.hint)}</span></p>
            {/if}

            <div class="ruleta-names">
                {#if !round.phraseSaid}
                    <form class="ruleta-name" class:off={!mayName} onsubmit={(event) => void submitPhrase(event)}>
                        <h3>{$t('ruleta.say_title')}</h3>
                        <p class="note">{$t(lastChance ? 'ruleta.last_form_note' : 'ruleta.say_note')}</p>
                        <input type="text" bind:value={phrase} placeholder={$t('ruleta.phrase_placeholder')} autocomplete="off" autocapitalize="off" spellcheck="false" disabled={!mayName} aria-label={$t('ruleta.phrase_placeholder')} />
                        <button type="submit" class="btn-secondary small" disabled={!mayName || phrase.trim() === ''}>{$t('ruleta.say_it')}</button>
                    </form>
                {/if}

                <form class="ruleta-name" class:off={!mayName} onsubmit={(event) => void submitName(event)}>
                    <h3>{$t('ruleta.name_title')}</h3>
                    <p class="note">{$t(lastChance ? 'ruleta.last_form_note' : 'ruleta.name_note')}</p>
                    <div class="ruleta-name-row">
                        <label for="ruleta-kind">{$t('ruleta.kind_label')}</label>
                        <select id="ruleta-kind" value={kind} onchange={(event) => pickKind(event.currentTarget.value)} disabled={!mayName}>
                            {#each KINDS as one (one.id)}
                                <option value={one.id}>{$t(one.name)}</option>
                            {/each}
                        </select>
                        <span class="ruleta-kind-note">{$t(kindOf(kind).note)}</span>
                        {#if params.length > 1 || params[0] !== ''}
                            <label for="ruleta-param">{$t(kindOf(kind).param === 'word' ? 'ruleta.param_word' : kindOf(kind).param === 'vowel' ? 'ruleta.param_vowel' : 'ruleta.param_letter')}</label>
                            <select id="ruleta-param" bind:value={param} disabled={!mayName}>
                                {#each params as one (one)}
                                    {@const was = tried.has(`${kind}:${one.toLowerCase()}`)}
                                    <option value={one} disabled={was}>{kind === 'acrostic' ? shownWord(one) : one}{was ? ` · ${$t('ruleta.tried')}` : ''}</option>
                                {/each}
                            </select>
                        {/if}
                    </div>
                    <div class="ruleta-name-actions">
                        <button type="submit" class="btn-secondary small" disabled={!mayName || !paramReady}>{$t('ruleta.name_it')}</button>
                        {#if round.phraseSaid}
                            <button type="button" class="btn-secondary small" onclick={keepBronze} disabled={busy}>{$t('ruleta.keep_bronze')}</button>
                        {:else if lastChance}
                            <button type="button" class="btn-secondary small" onclick={keepBronze} disabled={busy}>{$t('ruleta.reveal')}</button>
                        {/if}
                    </div>
                </form>
            </div>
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
