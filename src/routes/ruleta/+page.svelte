<!-- src/routes/ruleta/+page.svelte
     Ruleta: the wheel of restrictions. A phrase Gulliver wrote under one
     secret restriction stands with its letters hidden; a round holds eight
     turns, and each turn the wheel says what letter may be asked for. The
     phrase or the secret may be named at any moment, each for a turn: naming
     the secret is the top prize. The wheel is drawn by the server and only
     turns here for the eye; nothing asks a model once the phrase is written.
     Said, the phrase is the bronze at once, and the round goes on while it
     has turns so that the secret may still be named — or ends there, by a
     touch. While few people play, a player whose day's round is over may play
     another on another phrase of the day: kept, and counting for nothing. The
     phrase of the day is asked for from here if the night's warming did not
     write it. -->
<script>
    import { onMount } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { DAYS_OWN, KINDS, RULETA, SLICES, allowedLetters, isParam, isSlice, kindOf, parametersOf, sliceOf, trailGlyphs } from '#lib/oulipo/ruleta-rules.js';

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
        board: /** @type {RuletaBoardRow[]} */ (data.board ?? [])
    };

    const lang = initial.locale;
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
    /** What each slice of the wheel carries, upright over it; the legend under the wheel names it. */
    const SLICE_MARKS = ['A', 'Z', 'K', 'OULIPO', '≠E', '★', '×2', '?'];
    /** How long the wheel takes to come to rest, and a breath after it. */
    const SPIN_MS = 2800;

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
    /** The naming of the secret: the kind chosen and its parameter. */
    let kind = $state(/** @type {string} */ (KINDS[0].id));
    let param = $state(parametersOf(KINDS[0].id, lang)[0] ?? '');
    /** The phrase as it is typed. */
    let phrase = $state('');
    /** Whether the page is up in a browser: nothing is asked for before it is. */
    let live = $state(false);
    let busy = $state(false);
    let againBusy = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** Whether the day's phrase was asked for already, so it is not asked for twice at once. */
    let askedFor = false;

    // The wheel: eight slices of forty-five degrees from the top, clockwise, and the pointer over the top.
    const DEG = Math.PI / 180;
    /** A point of the wheel: `deg` from the top, clockwise, and `r` from its centre. @param {number} deg @param {number} r @returns {[number, number]} */
    const pointAt = (deg, r) => [110 + r * Math.sin(deg * DEG), 110 - r * Math.cos(deg * DEG)];
    /** The slice `at` of the wheel as a path. @param {number} at */
    function wedge(at) {
        const [x0, y0] = pointAt(at * 45, 100);
        const [x1, y1] = pointAt((at + 1) * 45, 100);
        return `M110 110 L${x0} ${y0} A100 100 0 0 1 ${x1} ${y1} Z`;
    }
    /** How far a slice's middle stands from the top before the wheel turns: its mark is set over it by the same turn as the wheel's. @param {number} at */
    const markTurn = (at) => at * 45 + 22.5 + wheelTurns;
    /** How far the wheel must stand for a slice to be under the pointer: its middle brought to the top. @param {string} slice */
    function angleOf(slice) {
        const at = SLICES.findIndex((one) => one.id === slice);
        return at < 0 ? 0 : 360 - (at * 45 + 22.5);
    }
    /** The same, a little off the exact middle, so that no two stops are alike. @param {string} slice */
    const angleTo = (/** @type {string} */ slice) => angleOf(slice) + Math.random() * 18 - 9;
    /** The place of a slice in the wheel, from one: its colour. @param {string} slice */
    const colourOf = (slice) => SLICES.findIndex((one) => one.id === slice) + 1;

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
    const quiet = $derived.by(() => Boolean(round && !round.over && round.left > 0) && !busy && !spinning);
    const maySpin = $derived(quiet && waiting === '' && round?.phraseSaid !== true);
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

    /** A character of a word that is no letter: an apostrophe or a hyphen, shown as it stands — and never a letter still hidden, which is a line. @param {string} ch */
    const isMark = (ch) => ch !== '_' && !/\p{L}/u.test(ch);
    /** A word of the acrostic as it is shown: OULIPO keeps its capitals; the others are ordinary words. @param {string} word */
    const shownWord = (word) => (word.toUpperCase() === 'OULIPO' ? 'OULIPO' : word.toLowerCase());
    /** The parameter of a secret as it is read: the letter, or the word. @param {string} which @param {string} value */
    const readParam = (which, value) => (which === 'acrostic' ? shownWord(value) : fill($t('ruleta.the_letter'), { letter: value }));

    /** Put a round as the server sent it among the day's, and read the table anew if it ended. @param {RuletaRoundView} sent */
    function keep(sent) {
        const before = rounds.find((one) => one.replay === sent.replay);
        rounds = [...rounds.filter((one) => one.replay !== sent.replay), sent].sort((a, b) => a.replay - b.replay);
        if (sent.over && !before?.over) void refreshBoard();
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
        notice = '';
        noticeIsNews = false;
        spinning = true;
        landed = '';
        const { ok, payload } = await post('/api/ruleta/spin', { replay: playing });
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        const given = String(sent?.slice ?? '');
        if (sent?.replay === playing && isSlice(given)) {
            if (!sameDay(sent)) return;
            keep(sent);
            // Never a shorter way back: at least two whole turns ahead of where the wheel stands.
            const target = angleTo(given);
            wheelTurns += 720 + ((((target - (wheelTurns % 360)) % 360) + 360) % 360);
            window.setTimeout(
                () => {
                    spinning = false;
                    landed = given;
                },
                window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SPIN_MS + 150
            );
            return;
        }
        spinning = false;
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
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
        notice = '';
        noticeIsNews = false;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/ask', { replay: playing, letter });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            landed = '';
            const last = sent.trail[sent.trail.length - 1];
            if (last?.type === 'hint') {
                notice = sent.hint;
                noticeIsNews = true;
            } else if (last?.type === 'letter') {
                notice = last.refunded ? fill($t('ruleta.trail_refunded'), { letter: last.letter ?? '' }) : $t(last.found ? 'ruleta.key_found' : 'ruleta.key_absent');
                noticeIsNews = Boolean(last.found);
            }
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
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
        notice = '';
        noticeIsNews = false;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, phrase });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            if (payload?.verdict === 'right') {
                phrase = '';
                standWheel(sent);
                if (!sent.over) {
                    notice = fill($t(sent.left === 1 ? 'ruleta.said_toast_one' : 'ruleta.said_toast_many'), { n: sent.left });
                    noticeIsNews = true;
                }
                return;
            }
            notice = 'ruleta.wrong_phrase';
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
    }

    /** Name the secret: the round ends on the secret; another truth of the phrase costs the turn. */
    async function nameIt() {
        if (!mayName || !paramReady) return;
        notice = '';
        noticeIsNews = false;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/guess', { replay: playing, kind, param });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            if (payload?.verdict === 'right' || sent.over) return;
            notice = payload?.verdict === 'weaker' ? 'ruleta.weaker' : 'ruleta.wrong_kind';
            // What was named and was not the secret is set aside, and the next one comes forward.
            param = firstFree(kind);
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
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

    /** The phrase said: end the round there and keep the bronze. */
    async function keepBronze() {
        if (!quiet || !round?.phraseSaid) return;
        notice = '';
        noticeIsNews = false;
        busy = true;
        const { ok, payload } = await post('/api/ruleta/finish', { replay: playing });
        busy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok ? (payload?.round ?? null) : null);
        if (sent?.replay === playing) {
            if (!sameDay(sent)) return;
            keep(sent);
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
    }

    /** Ask for another round, after the day's: kept, and counting nothing. */
    async function playAgain() {
        if (againBusy) return;
        againBusy = true;
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/ruleta/again', {});
        againBusy = false;
        const sent = /** @type {RuletaRoundView | null} */ (ok && Number.isInteger(payload?.round?.replay) ? (payload?.round ?? null) : null);
        if (sent && Array.isArray(sent.words)) {
            if (!sameDay(sent)) return;
            keep(sent);
            playing = sent.replay;
            phrase = '';
            pickKind(KINDS[0].id);
            standWheel(sent);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
    }

    /** Back from a round played again to the day's own: its result, its sharing and the way to another. */
    function backToDay() {
        playing = DAYS_OWN;
        phrase = '';
        notice = '';
        noticeIsNews = false;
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
        notice = '';
        noticeIsNews = false;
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
            notice = copiedKey;
            noticeIsNews = true;
        } catch {
            notice = 'duel.copy_failed';
            noticeIsNews = false;
        }
    }

    function shareResult() {
        const text = buildShareResult();
        if (text) return deliverShare(text, 'duel.copied');
    }

    /** A letter typed on a keyboard asks for it, as a touch on its key would. @param {KeyboardEvent} event */
    function typedKey(event) {
        if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
        const target = event.target;
        if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]')) return;
        const one = event.key.toLowerCase();
        if (/^[a-z]$/.test(one) && keyState(one) === 'free') {
            event.preventDefault();
            void ask(one);
        }
    }

    onMount(() => {
        live = true;
        window.addEventListener('keydown', typedKey);
        if (!rounds.some((one) => one.replay === DAYS_OWN)) void prepare();
        return () => window.removeEventListener('keydown', typedKey);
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
    </header>

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{$t(notice)}</p>
    {/if}

    {#if round?.over}
        <!-- ── The round as it came out: the medal, the secret, the phrase, the trail ── -->
        {@const medal = MEDALS[round.medal] ?? MEDALS[0]}
        <section class="glass-surface card ruleta-done" aria-label={$t(`ruleta.medal_title_${medal.id}`)}>
            <h2>
                {#if medal.glyph}<span class="ruleta-medal" aria-hidden="true">{medal.glyph}</span>{/if}
                <span>{$t(`ruleta.medal_title_${medal.id}`)}</span>
            </h2>
            <p class="ruleta-outcome">{fill($t(`ruleta.outcome_${round.how || 'none'}`), { n: round.turns })}</p>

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
            <p class="ruleta-words whole" style="--ruleta-longest: {longest}">
                {#each round.words as word, wi (wi)}
                    <span class="ruleta-word">
                        {#each [...word] as ch, ci (ci)}
                            {@const mark = isMark(ch)}
                            <i class="ruleta-tile" class:mark class:open={true}>{mark ? ch : ch.toUpperCase()}</i>
                        {/each}
                    </span>
                {/each}
            </p>

            <p class="ruleta-label">{$t('ruleta.trail_label')}</p>
            <ol class="ruleta-trail">
                {#each round.trail as one, ti (ti)}
                    <li><span class="ruleta-glyph" aria-hidden="true">{trailGlyphs([one])}</span>{trailText(one)}</li>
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

            <p class="ruleta-words" style="--ruleta-longest: {longest}" aria-label={$t('ruleta.phrase_label')}>
                {#each round.words as word, wi (wi)}
                    <span class="ruleta-word" aria-hidden="true">
                        {#each [...word] as ch, ci (ci)}
                            {@const mark = isMark(ch)}
                            <i class="ruleta-tile" class:mark class:open={mark || ch !== '_'}>{mark || ch !== '_' ? ch.toUpperCase() : ''}</i>
                        {/each}
                    </span>
                {/each}
            </p>

            {#if !round.phraseSaid}
                <div class="ruleta-top">
                    <div class="ruleta-wheel">
                        <svg class="ruleta-disc" class:still viewBox="0 0 220 220" style="transform: rotate({wheelTurns}deg)" aria-hidden="true">
                            {#each SLICES as one, at (one.id)}
                                <path d={wedge(at)} fill={`var(--ruleta-c-${at + 1})`} />
                            {/each}
                            <circle class="ruleta-hub" cx="110" cy="110" r="15" />
                        </svg>
                        {#each SLICES as one, at (one.id)}
                            <!-- Turned with its slice about the wheel's centre, carried out along it, and turned back about itself: upright wherever the wheel stops. -->
                            <span class="ruleta-mark ruleta-mark-{at + 1}" class:still style="transform: rotate({markTurn(at)}deg) translateY(calc(var(--ruleta-wheel) * -0.264)) rotate({-markTurn(at)}deg)" aria-hidden="true">{SLICE_MARKS[at]}</span>
                        {/each}
                        <svg class="ruleta-pointer" viewBox="0 0 24 30" aria-hidden="true"><path d="M1 1H23L12 29Z" /></svg>
                    </div>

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
                            <button type="button" class="btn-primary" onclick={spin} disabled={!maySpin}>{$t('ruleta.spin')}</button>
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
                        <p class="note">{$t('ruleta.say_note')}</p>
                        <input type="text" bind:value={phrase} placeholder={$t('ruleta.phrase_placeholder')} autocomplete="off" autocapitalize="off" spellcheck="false" disabled={!mayName} aria-label={$t('ruleta.phrase_placeholder')} />
                        <button type="submit" class="btn-secondary small" disabled={!mayName || phrase.trim() === ''}>{$t('ruleta.say_it')}</button>
                    </form>
                {/if}

                <form class="ruleta-name" class:off={!mayName} onsubmit={(event) => void submitName(event)}>
                    <h3>{$t('ruleta.name_title')}</h3>
                    <p class="note">{$t('ruleta.name_note')}</p>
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
