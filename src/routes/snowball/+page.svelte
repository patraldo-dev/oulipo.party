<!-- src/routes/snowball/+page.svelte
     Snowball: a daily snowball in three forms — ● words, ●● letters, ●●● one
     word a line — checked live in code (zero AI). A day holds one ball in each
     form: it earns its medals at 5, 7 and 10 lines, and may roll on to
     fourteen. The three forms stand side by side under the name, with no
     heading over them: a touch changes form without loading the page again.
     The stairs over the sheet say live which line holds; tapping a slip jumps
     the cursor to its line. In ●●● Una palabra each word is asked of the
     language's table of words (src/lib/words.js), the same the server holds.
     Each form has its own board of the day. While few people play, a player
     whose day's ball is sent may roll another: kept, and scoring nothing. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import ClockMark from '#lib/components/ClockMark.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import WritingClock from '#lib/components/WritingClock.svelte';
    import { post } from '#lib/api.js';
    import { clockReadout } from '#lib/oulipo/clock-rules.js';
    import { FORMS, SNOWBALL, checkSnowball } from '#lib/oulipo/snowball-rules.js';
    import { loadWordTable } from '#lib/words.js';

    /** @typedef {import('#lib/oulipo/types.js').SnowballEntryView} SnowballEntryView */
    /** @typedef {import('#lib/oulipo/types.js').SnowballBoardRow} SnowballBoardRow */
    /** @typedef {{ readonly id: string, readonly name: string, readonly rule: string }} Form */
    /** @typedef {import('#lib/oulipo/snowball-rules.js').SnowballLine} Line */
    /** @typedef {import('#lib/words.js').WordTable} WordTable */

    let { data } = $props();

    // Snapshot loader data once to seed reactive client state cleanly.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        today: data.today,
        open: String(data.open ?? ''),
        sparks: /** @type {Record<string, string>} */ (data.sparks ?? {}),
        entries: /** @type {SnowballEntryView[]} */ (data.entries ?? []),
        boards: /** @type {Record<string, SnowballBoardRow[]>} */ (data.boards ?? {})
    };

    const lang = initial.locale;
    const LOGIN = '/sign-in?redirect=%2Fsnowball';
    const SIGNUP = '/sign-up?redirect=%2Fsnowball';
    const forms = /** @type {readonly Form[]} */ (FORMS);
    /** A day's medals, in its three forms: nine. */
    const TOTAL = SNOWBALL.medals.length * forms.length;
    /** What a medal of each form is worth on a shared line. @type {Record<string, string>} */
    const SQUARE = Object.freeze({ words: '🟩', letters: '🟦', single: '🟪' });
    /** The day's ball is the first; another is told by its number, from 2. */
    const DAYS_OWN = 1;
    const REMEMBER_FORM = 'oulipo.party:snowball:form';
    const REMEMBER_SPARK = 'oulipo.party:snowball:spark';
    const MOST_SLIPS_SHOWN = 14;

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        story_missing: 'snowball.too_short',
        snowball_short: 'snowball.too_short',
        story_too_long: 'snowball.too_long',
        already_submitted: 'snowball.already_submitted',
        no_ball: 'snowball.no_ball',
        first_ball_first: 'snowball.first_ball_first',
        snowball_limit: 'snowball.limit_reached',
        again_limit: 'snowball.again_limit'
    };

    /** The player's balls of the day: the one that counts in each form. */
    let entries = $state(initial.entries);
    let boards = $state(initial.boards);
    /** The form the page is on. */
    let form = $state(initial.open || forms[0].id);
    /** The number of the ball rolled again being played in a form, by form; none while it is not there. */
    let playing = $state(/** @type {Record<string, number>} */ ({}));
    /** The ball rolled again as it was last sent, in the form it was sent in. */
    let againEntry = $state(/** @type {SnowballEntryView | null} */ (null));
    let story = $state('');
    let live = $state(false);
    let busy = $state(false);
    let againBusy = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The ball under the clock (src/lib/components/WritingClock.svelte), and the sheet held by it: the count before it opens, and after the clock has run out. */
    let clockOn = $state(false);
    let clockHeld = $state(false);
    /** The sheet the clock's count is laid over. @type {HTMLDivElement | null} */
    let sheet = $state(null);
    /** Whether the optional spark is shown: off until asked for, and remembered. */
    let sparkOn = $state(false);
    /** The language's words: for ●●● Una palabra's rule, and a hint in the other forms. Null until they come — and for good when they cannot be had. */
    let table = $state(/** @type {WordTable | null} */ (null));
    let tableAsked = false;
    let tableFailed = $state(false);
    /** Whether the pen rests at the very end of the text, on a word no space has ended: that word is still being written, and the dictionary's hint waits for it. */
    let caretAtEnd = $state(false);

    /** @type {HTMLTextAreaElement | null} */
    let editor = $state(null);

    /** The form's own row of texts. @param {string} which */
    const formOf = (which) => forms.find((one) => one.id === which) ?? forms[0];
    /** The name of a form, as the page's language says it. @param {string} which */
    const formName = (which) => $t(formOf(which).name);
    /** The day's ball of a form, once it is sent. @param {string} which */
    const dayBallOf = (which) => entries.find((one) => one.form === which) ?? null;
    /** What a line is held to in a form: its words in ● Palabras, its letters in the other two. @param {string} which @param {{ words: number, letters: number }} line */
    const holdsOf = (which, line) => (which === 'words' ? line.words : line.letters);
    /** A ball's medals as pips: won, and to win. @param {number} medals */
    const medalPips = (medals) => '●'.repeat(medals) + '○'.repeat(Math.max(0, SNOWBALL.medals.length - medals));

    const thisForm = $derived(formOf(form));
    /** The day's ball of this form. */
    const dayBall = $derived(dayBallOf(form));
    /** The ball rolled again being played here: 1 is none. */
    const replay = $derived(playing[form] ?? DAYS_OWN);
    const onDay = $derived(replay <= DAYS_OWN);
    /** The ball being seen as it was sent — the day's, or one rolled again — or null while one is being written. */
    const viewedEntry = $derived(onDay ? dayBall : againEntry?.form === form && againEntry.replay === replay ? againEntry : null);
    /** The medals the day's balls have earned, of the nine a day holds. */
    const totalMedals = $derived(entries.reduce((sum, one) => sum + one.medals, 0));
    /** A form that still has its day's ball to roll, other than this one. */
    const otherOpen = $derived(forms.find((one) => one.id !== form && !dayBallOf(one.id)) ?? null);
    const unitKey = $derived(form === 'words' ? 'snowball.unit_words' : 'snowball.unit_letters');
    /** The key naming what a form counts: one word, or many. @param {string} which @param {number} n */
    const unitKeyOf = (which, n) => (which === 'words' ? (n === 1 ? 'snowball.unit_words_one' : 'snowball.unit_words') : n === 1 ? 'snowball.unit_letters_one' : 'snowball.unit_letters');
    /** Where this ball's draft is kept: the day's, or one rolled again by its number. */
    const storageKey = $derived(`oulipo.party:snowball:${lang}:${initial.today}:${form}${onDay ? '' : `:again:${replay}`}`);
    /** The clock's round: the form, and the ball's number in its day. */
    const clockRound = $derived(`${initial.today}:${form}:${replay}`);

    /** Live count, line by line: the words asked of the language's table once it has come. */
    const check = $derived(checkSnowball(story, form, table, { writing: caretAtEnd }));
    /** What the form counts in the ball being written: its words, or its letters. */
    const counted = $derived(form === 'words' ? check.wordCount : check.letterCount);
    /** What the form counts in the ball as it was sent. */
    const viewedCount = $derived(viewedEntry ? holdsOf(viewedEntry.form, { words: viewedEntry.wordCount, letters: viewedEntry.letterCount }) : 0);
    /** ●●● Una palabra waits for the language's words before it may be sent: the page says which lines hold. When they cannot be had, the server's table decides. */
    const waitingForWords = $derived(live && form === 'single' && !table && !tableFailed);
    /** The lines of the ball as it was sent, for the kept text. */
    const keptLines = $derived.by(() => (viewedEntry ? checkSnowball(viewedEntry.story, viewedEntry.form, table).lines : []));
    /** The title of a ball by its medals. @param {number} medals */
    const medalTitle = (medals) => $t(medals >= 3 ? 'snowball.medals_three' : medals === 2 ? 'snowball.medals_two' : medals === 1 ? 'snowball.medals_one' : 'snowball.medals_none');

    /** Card status line for Snowball itself in the row. */
    const snowballLine = $derived(totalMedals >= TOTAL ? $t('hub.snowball_done') : totalMedals > 0 ? fill($t('hub.snowball_progress'), { n: totalMedals, total: TOTAL }) : '');

    /** Human-readable date for the quiet paper eyebrow. @param {string} iso */
    function formatDay(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        if (!y || !m || !d) return iso;
        try {
            return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
        } catch {
            return iso;
        }
    }

    /** @param {string} key */
    function noticeText(key) {
        return fill($t(key), { n: SNOWBALL.medals[0], lines: SNOWBALL.mostLines, max: SNOWBALL.maxChars });
    }

    /** Auto-grow the open-page editor cleanly with every keystroke. */
    function resizeEditor() {
        if (!editor) return;
        editor.style.height = 'auto';
        editor.style.height = `${Math.max(editor.scrollHeight, 190)}px`;
    }

    $effect(() => {
        void story;
        void viewedEntry;
        tick().then(resizeEditor);
    });

    /** Bring back the draft of the ball being written. */
    function restoreDraft() {
        if (typeof window === 'undefined') return;
        try {
            story = window.localStorage.getItem(storageKey) ?? '';
        } catch {
            story = '';
        }
    }

    // Persist the draft of the ball being written, so a reload never loses it.
    $effect(() => {
        if (!live || viewedEntry) return;
        const key = storageKey;
        const text = story;
        try {
            if (text) window.localStorage.setItem(key, text);
            else window.localStorage.removeItem(key);
        } catch {
            // Storage unavailable — continue without local persistence.
        }
    });

    /** The language's words are asked for once: at once for ●●● Una palabra, and for the other forms' hint once the page has settled. */
    function askTable() {
        if (tableAsked) return;
        tableAsked = true;
        void loadWordTable(lang).then((loaded) => {
            table = loaded;
            tableFailed = loaded === null;
        });
    }

    /**
     * Open a form: its day's ball as it stands, or the sheet to roll it. The
     * form is remembered in the browser, and the page's address names it, so a
     * link can open on it.
     * @param {string} which
     */
    function openForm(which) {
        if (which === form) return;
        notice = '';
        noticeIsNews = false;
        form = which;
        try {
            window.localStorage.setItem(REMEMBER_FORM, which);
            window.history.replaceState(window.history.state, '', `/snowball?form=${which}`);
        } catch {
            // No storage, or no address to change.
        }
        if (which === 'single') askTable();
        if (!dayBallOf(which)) {
            restoreDraft();
            tick().then(() => editor?.focus());
        }
    }

    /** Select a line right inside the editor so the writer can fix it on the spot. @param {number} start @param {number} end */
    function jumpToSlip(start, end) {
        if (!editor) return;
        editor.focus();
        editor.setSelectionRange(start, end);
        trackCaret();
    }

    /** Read where the pen rests: the dictionary's hint says nothing of a word until the pen has left it. */
    function trackCaret() {
        caretAtEnd = Boolean(editor && document.activeElement === editor && editor.selectionStart === story.length && /\S$/u.test(story));
    }

    /**
     * Send the ball, the day's or one rolled again. When the clock runs out
     * it is sent as it stands, and the server counts the lines that held.
     * @param {boolean} [underTheClock]
     * @returns {Promise<'sent' | 'nothing' | 'error'>}
     */
    async function submit(underTheClock = false) {
        const text = story.trim();
        if (viewedEntry || busy) return 'error';
        if (underTheClock) {
            if (!text) return 'nothing';
        } else if (!check.ready || waitingForWords) {
            return 'error';
        }
        notice = '';
        noticeIsNews = false;
        busy = true;
        const sentForm = form;
        const sentReplay = replay;
        const sentKey = storageKey;
        const { ok, payload } = await post('/api/snowball/submit', { form: sentForm, story: text, replay: onDay ? 0 : sentReplay });
        busy = false;
        if (ok && Array.isArray(payload?.days) && payload?.entry?.form === sentForm) {
            // A ball sent after midnight belongs to the new day: the page opens on it.
            if (payload.day && payload.day !== initial.today) {
                window.location.reload();
                return 'sent';
            }
            entries = /** @type {SnowballEntryView[]} */ (payload.days);
            if (payload.boards && typeof payload.boards === 'object') boards = /** @type {Record<string, SnowballBoardRow[]>} */ (payload.boards);
            if (!onDay) againEntry = /** @type {SnowballEntryView} */ (payload.entry);
            story = '';
            try {
                window.localStorage.removeItem(sentKey);
            } catch {
                // Storage unavailable.
            }
            // A ball the clock took as it stood says so on its own card; a line above would say it twice.
            notice = payload.entry.slips > 0 ? '' : onDay ? fill($t('snowball.sent_toast'), { n: Number(payload.entry.medals) }) : 'snowball.again_sent_toast';
            noticeIsNews = true;
            return 'sent';
        }
        const reason = String(payload?.error ?? '');
        notice =
            reason === 'snowball_words'
                ? fill($t('snowball.words_unknown'), { word: String(payload?.detail ?? '') })
                : reason === 'snowball_slips'
                  ? fill($t(check.slips.length === 1 ? 'snowball.has_slips_one' : 'snowball.has_slips_many'), { n: check.slips.length })
                  : ERROR_KEYS[reason] ?? 'duel.error';
        return 'error';
    }

    /** The clock ran out on the ball: send it as it stands, and let the server count what held. */
    function sendUnderClock() {
        return submit(true);
    }

    /** Ask for another ball in this form, after the day's: kept, and scoring nothing. */
    async function playAgain() {
        if (againBusy) return;
        againBusy = true;
        notice = '';
        noticeIsNews = false;
        const which = form;
        const { ok, payload } = await post('/api/snowball/again', { form: which });
        againBusy = false;
        if (ok && payload?.form === which && Number.isInteger(payload.replay)) {
            playing = { ...playing, [which]: Number(payload.replay) };
            againEntry = null;
            clockHeld = false;
            restoreDraft();
            tick().then(() => editor?.focus());
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
        }
    }

    /** Back from a ball rolled again to the day's own: its result, its sharing and its board. */
    function backToDay() {
        const rest = { ...playing };
        delete rest[form];
        playing = rest;
        againEntry = null;
        clockHeld = false;
        notice = '';
        noticeIsNews = false;
        if (!dayBall) restoreDraft();
        else story = '';
        tick().then(() => editor?.focus());
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /** A day's ball on a shared line: its colour for each medal won, a white square for each to win. @param {SnowballEntryView} one */
    const squaresOf = (one) => (SQUARE[one.form] ?? '🟩').repeat(one.medals) + '⬜'.repeat(Math.max(0, SNOWBALL.medals.length - one.medals));

    /** Spoiler-free share line for today: the day's balls alone, each with its medals and how far it rolled. */
    function buildShareResult() {
        return [
            `oulipo.party · Snowball · ${initial.today}`,
            ...entries.map((one) => `${squaresOf(one)} ${formName(one.form)} · ${one.reached}${one.timedMinutes !== null ? ` ⏱${clockReadout(one.clockSeconds ?? 0)}` : ''}`),
            fill($t('snowball.share_score'), { n: totalMedals, total: TOTAL }),
            `${location.origin}/snowball`
        ].join('\n');
    }

    /** @param {string} text @param {string} copiedKey */
    async function deliverShare(text, copiedKey) {
        if (entries.length === 0) return;
        notice = '';
        noticeIsNews = false;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · Snowball · ${initial.today}`, text });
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
        return deliverShare(buildShareResult(), 'duel.copied');
    }

    function showSpark() {
        sparkOn = true;
        try {
            window.localStorage.setItem(REMEMBER_SPARK, '1');
        } catch {
            // Storage unavailable.
        }
    }

    function hideSpark() {
        sparkOn = false;
        try {
            window.localStorage.removeItem(REMEMBER_SPARK);
        } catch {
            // Storage unavailable.
        }
    }

    function clearDraft() {
        if (!story) return;
        // The clock holds the sheet: nothing leaves it.
        if (clockHeld) return;
        if (!window.confirm($t('duel.clear_story_confirm'))) return;
        story = '';
        notice = '';
        editor?.focus();
    }

    onMount(() => {
        // The address names the form to open on; without one, the one the browser remembers.
        if (!initial.open) {
            try {
                const remembered = window.localStorage.getItem(REMEMBER_FORM);
                if (remembered && forms.some((one) => one.id === remembered)) form = remembered;
            } catch {
                // Storage unavailable.
            }
        }
        try {
            if (window.localStorage.getItem(REMEMBER_SPARK) === '1') sparkOn = true;
        } catch {
            // Storage unavailable.
        }
        if (!dayBallOf(form)) restoreDraft();
        live = true;
        if (form === 'single') askTable();
        else window.setTimeout(askTable, 2500);
        tick().then(resizeEditor);
    });
</script>

<svelte:head>
    <title>{$t('hub.snowball_title')} — oulipo.party</title>
    <meta name="description" content={$t('snowball.tagline')} />
</svelte:head>

<div class="game-page snowball-page">
    <GameCards active="snowball" status={{ snowball: snowballLine }} />

    <header class="head snowball-head">
        <GameIcon icon="snowball" size={64} />
        <div>
            <p class="paper-date snowball-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.snowball_title')}</h1>
            <p class="tagline">{$t('snowball.tagline')}</p>
        </div>
    </header>

    <!-- ── The three forms, side by side; no heading over them ── -->
    <nav class="snowball-forms" aria-label={$t('snowball.forms_label')}>
        {#each forms as one, idx (one.id)}
            {@const chosen = one.id === form}
            {@const ball = dayBallOf(one.id)}
            <button type="button" class="snowball-form" class:active={chosen} aria-pressed={chosen} onclick={() => openForm(one.id)}>
                <span class="pips" aria-hidden="true">{'●'.repeat(idx + 1)}</span>
                <span class="visually-hidden">{$t(`snowball.pips_${['one', 'two', 'three'][idx]}`)} — </span>
                <strong>{$t(one.name)}</strong>
                <small class="rule">{$t(one.rule)}</small>
                {#if ball}
                    <small class="won">{medalPips(ball.medals)} · {fill($t('snowball.reached'), { n: ball.reached })}</small>
                {/if}
            </button>
        {/each}
    </nav>

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{noticeText(notice)}</p>
    {/if}

    {#if viewedEntry}
        <!-- ── The ball as it was sent: the day's, or one rolled again ── -->
        <section class="glass-surface card snowball-done">
            <div class="snowball-done-head">
                <span class="snowball-tile" class:cleared={viewedEntry.medals > 0} class:missed={viewedEntry.slips > 0} aria-hidden="true">
                    <span>{viewedEntry.reached}</span>
                </span>
                <div>
                    {#if onDay}
                        <p class="snowball-done-kicker">{viewedEntry.slips > 0 ? $t('snowball.clock_out_title') : medalTitle(viewedEntry.medals)}</p>
                        <p class="snowball-done-meta">
                            {fill($t('snowball.summary'), { lines: viewedEntry.reached, n: viewedCount, unit: $t(unitKeyOf(viewedEntry.form, viewedCount)) })}
                            {#if viewedEntry.timedMinutes !== null}
                                <span class="snowball-done-clock">· {fill($t('clock.line'), { n: viewedEntry.timedMinutes, time: clockReadout(viewedEntry.clockSeconds ?? 0) })}</span>
                            {/if}
                        </p>
                    {:else}
                        <p class="snowball-done-kicker">{fill($t('snowball.again_title'), { n: replay })}</p>
                        <p class="snowball-done-meta">
                            {$t('snowball.again_line')}
                            {#if viewedEntry.timedMinutes !== null}
                                <span class="snowball-done-clock">· {fill($t('clock.line'), { n: viewedEntry.timedMinutes, time: clockReadout(viewedEntry.clockSeconds ?? 0) })}</span>
                            {/if}
                        </p>
                    {/if}
                </div>
            </div>

            {#if onDay}
                <!-- The day as it stands: three medals to a form. -->
                <div class="snowball-medals-day" aria-label={$t('snowball.medals_day_label')}>
                    {#each forms as one (one.id)}
                        {@const ball = dayBallOf(one.id)}
                        <span class="md-row">
                            <i class="md-form {one.id}" aria-hidden="true"></i>
                            <span class="md-pips" class:idle={!ball}>{ball ? medalPips(ball.medals) : '○○○'}</span>
                        </span>
                    {/each}
                </div>
            {/if}

            <div class="snowball-prose">
                {#each keptLines as line, i (i)}
                    <div class="snowball-prose-line" class:off={!line.ok}>
                        <b class="n">{line.n}</b>
                        <span>{viewedEntry.story.slice(line.start, line.end)}</span>
                        <small>{holdsOf(viewedEntry.form, line)}</small>
                    </div>
                {/each}
            </div>

            {#if onDay && viewedEntry.slips > 0}
                <p class="snowball-missed-note">{$t('snowball.clock_out_note')}</p>
            {/if}

            <div class="reveal-actions">
                {#if onDay}
                    {#if otherOpen}
                        <button type="button" class="btn-primary" onclick={() => openForm(otherOpen.id)}>
                            {fill($t('snowball.next_form'), { form: $t(otherOpen.name) })}
                        </button>
                    {/if}
                    <button type="button" class={otherOpen ? 'btn-secondary' : 'btn-primary'} onclick={shareResult}>
                        {$t('smuggle.share_result')}
                    </button>
                    <ShareDiscord game="snowball" resetKey={entries.map((one) => one.id).join('|')} small={false} />
                    <button type="button" class="btn-secondary" onclick={playAgain} disabled={againBusy}>
                        {$t('snowball.again')}
                    </button>
                {:else}
                    <!-- A ball rolled again shares nothing: only the way back to the day's. -->
                    <button type="button" class="btn-secondary" onclick={backToDay}>{$t('snowball.back_to_day')}</button>
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>
                        {$t('snowball.again')}
                    </button>
                {/if}
            </div>
        </section>
    {:else}
        <!-- ── The writing stage: the ball's banner, its medals, the optional spark, the open paper ── -->
        <section
            class="paper-stage snowball-stage"
            role="group"
            aria-label={onDay ? fill($t('snowball.day_heading'), { form: formName(form) }) : fill($t('snowball.again_heading'), { n: replay, form: formName(form) })}
        >
            <div class="snowball-banner">
                <span class="snowball-tile small" aria-hidden="true">
                    <span class="pips">{'●'.repeat(forms.findIndex((one) => one.id === form) + 1)}</span>
                </span>
                <div class="snowball-banner-text">
                    <h2>
                        {#if onDay}
                            {fill($t('snowball.day_heading'), { form: formName(form) })}
                        {:else}
                            {fill($t('snowball.again_heading'), { n: replay, form: formName(form) })}
                        {/if}
                    </h2>
                    <p class="snowball-rule-line">
                        {$t(thisForm.rule)}
                        {#if !onDay}
                            <span class="snowball-again">{$t('snowball.again_line')}</span>
                        {/if}
                    </p>
                </div>
            </div>

            <!-- The medals the ball earns as it rolls: the small ball, the middle one, the big one. -->
            <div class="snowball-medals" role="group" aria-label={$t('snowball.medals_label')}>
                {#each SNOWBALL.medals as lines, idx (idx)}
                    {@const won = check.reached >= lines}
                    <span class="medal" class:won title={fill($t('snowball.medal_title'), { n: idx + 1, lines })}>
                        <span class="pips" aria-hidden="true">{'●'.repeat(idx + 1)}</span>
                        <b>{lines}</b>
                    </span>
                {/each}
                <span class="medal more" title={fill($t('snowball.medals_more'), { lines: SNOWBALL.mostLines })}>+{SNOWBALL.mostLines - SNOWBALL.medals[SNOWBALL.medals.length - 1]}</span>
            </div>

            {#if sparkOn}
                <p class="snowball-spark">
                    <span class="spark-label">{$t('vanish.spark_label')}</span>
                    <em>{initial.sparks[form] ?? ''}</em>
                    <button type="button" class="text-link" onclick={hideSpark}>{$t('snowball.spark_hide')}</button>
                </p>
            {:else}
                <p class="snowball-spark-link">
                    <button type="button" class="text-link" onclick={showSpark}>{$t('snowball.spark_show')}</button>
                </p>
            {/if}

            <WritingClock
                game="snowball"
                code={form}
                step={replay}
                roundKey={clockRound}
                active={live}
                writing={story}
                {sheet}
                onexpire={sendUnderClock}
                bind:on={clockOn}
                bind:blocked={clockHeld}
            />

            <div class="paper-sheet" bind:this={sheet}>
                <!-- The stairs over the sheet: a step for every line, mint where it holds and coral where it does not; the medals' steps are marked. A touch carries the cursor to its line. -->
                <div class="paper-stairs" role="group" aria-label={$t('snowball.stairs_label')}>
                    {#each check.lines as line, i (i)}
                        {@const got = holdsOf(form, line)}
                        {@const medal = SNOWBALL.medals.indexOf(line.n)}
                        <button
                            type="button"
                            class="stair"
                            class:ok={line.ok}
                            class:off={!line.ok}
                            class:medal={medal >= 0}
                            title={fill($t(line.ok ? 'snowball.stair_ok' : 'snowball.stair_off'), { n: line.n, got, want: line.n })}
                            onclick={() => jumpToSlip(line.start, line.end)}
                        >
                            <b>{line.n}</b>
                            <small>{got}</small>
                        </button>
                    {/each}
                    {#each Array(Math.max(0, SNOWBALL.medals[SNOWBALL.medals.length - 1] - check.lines.length)) as _, i (i)}
                        {@const n = check.lines.length + i + 1}
                        <span class="stair hollow" class:medal={SNOWBALL.medals.includes(n)} aria-hidden="true"><b>{n}</b></span>
                    {/each}
                </div>
                <textarea
                    bind:this={editor}
                    bind:value={story}
                    oninput={() => {
                        notice = '';
                        trackCaret();
                    }}
                    onkeyup={trackCaret}
                    onclick={trackCaret}
                    onblur={() => (caretAtEnd = false)}
                    class="paper-input"
                    readonly={!live || clockHeld}
                    maxlength={SNOWBALL.maxChars}
                    rows="7"
                    placeholder={$t('snowball.placeholder')}
                    aria-label={onDay ? fill($t('snowball.day_heading'), { form: formName(form) }) : fill($t('snowball.again_heading'), { n: replay, form: formName(form) })}
                    disabled={busy}
                ></textarea>
            </div>

            {#if form === 'single' && !table}
                <p class="snowball-words-note" aria-live="polite">{$t(tableFailed ? 'snowball.words_failed' : 'snowball.words_loading')}</p>
            {:else if check.strange.length > 0}
                <!-- A hint for the forms that take any words: never a refusal. -->
                <p class="snowball-words-note">{fill($t('snowball.strange_words'), { words: check.strange.slice(0, 6).join(', ') })}</p>
            {/if}

            {#if check.slips.length > 0}
                <div class="snowball-slips" role="status" aria-live="polite">
                    <p class="snowball-slips-head">
                        {fill($t(check.slips.length === 1 ? 'snowball.slips_one' : 'snowball.slips_many'), { n: check.slips.length })}
                    </p>
                    <div class="slip-list">
                        {#each check.slips.slice(0, MOST_SLIPS_SHOWN) as slip, i (`${slip.start}-${i}`)}
                            <button type="button" class="slip-chip" onclick={() => jumpToSlip(slip.start, slip.end)} title={$t('snowball.jump_hint')}>
                                {#if slip.unknown}
                                    {fill($t('snowball.slip_unknown'), { n: slip.n, word: story.slice(slip.start, slip.end).trim() })}
                                {:else if form === 'single' && slip.words !== 1}
                                    {fill($t('snowball.slip_single'), { n: slip.n, got: slip.words })}
                                {:else}
                                    {fill($t('snowball.slip'), { n: slip.n, got: holdsOf(form, slip), want: slip.n, unit: $t(unitKey) })}
                                {/if}
                            </button>
                        {/each}
                        {#if check.slips.length > MOST_SLIPS_SHOWN}
                            <span class="slip-more">+{check.slips.length - MOST_SLIPS_SHOWN}</span>
                        {/if}
                    </div>
                </div>
            {/if}

            <div class="paper-foot" class:quiet={story.length === 0}>
                <div class="paper-stats">
                    <span class="word-tally" class:good={check.ready} class:over={check.tooLong}>
                        {fill($t(check.lineCount === 1 ? 'snowball.tally_one' : 'snowball.tally'), { lines: check.lineCount, n: counted, unit: $t(unitKeyOf(form, counted)) })}
                    </span>

                    {#if story.trim().length > 0}
                        <!-- Coral is for a line that breaks the rule; a ball that is clean and only short waits in a quieter colour. -->
                        <span class="snowball-pill" class:clean={check.ready} class:short={check.clean && !check.ready && !check.tooLong} class:dirty={!check.ready && !(check.clean && !check.tooLong)}>
                            {#if check.ready}
                                {fill($t('snowball.clean_pill'), { n: check.reached, medals: check.medals })}
                            {:else if check.tooLong}
                                {fill($t('snowball.too_long'), { lines: SNOWBALL.mostLines, max: SNOWBALL.maxChars })}
                            {:else if check.clean}
                                {fill($t(SNOWBALL.medals[0] - check.reached === 1 ? 'snowball.short_pill_one' : 'snowball.short_pill_many'), { n: SNOWBALL.medals[0] - check.reached })}
                            {:else}
                                {fill($t(check.slips.length === 1 ? 'snowball.slips_badge_one' : 'snowball.slips_badge_many'), { n: check.slips.length })}
                            {/if}
                        </span>
                    {/if}

                    {#if story.length > 0}
                        <button type="button" class="text-link" onclick={clearDraft} disabled={busy || clockHeld}>
                            {$t('duel.clear_story')}
                        </button>
                    {/if}
                </div>

                <div class="paper-send">
                    {#if !onDay}
                        <!-- A ball rolled again shares nothing: only the way back to the day's. -->
                        <button type="button" class="btn-secondary small" onclick={backToDay}>{$t('snowball.back_to_day')}</button>
                    {:else if entries.length > 0}
                        <button type="button" class="btn-secondary small" onclick={shareResult}>
                            {$t('smuggle.share_result')}
                        </button>
                        <ShareDiscord game="snowball" resetKey={entries.map((one) => one.id).join('|')} />
                    {/if}
                    <button
                        type="button"
                        class="btn-primary"
                        disabled={!check.ready || busy || waitingForWords}
                        onclick={() => submit(false)}
                    >
                        {#if busy}
                            {$t('vanish.locking')}
                        {:else if waitingForWords}
                            {$t('snowball.words_waiting')}
                        {:else}
                            {$t('snowball.send')}
                        {/if}
                    </button>
                </div>
            </div>
        </section>
    {/if}

    <!-- A ball rolled again scores nothing: the nudge waits for the day's own. -->
    {#if onDay && entries.length > 0 && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('snowball.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}

    <section class="glass-surface card board-card">
        <h2><GameIcon icon="board" size={32} />{$t('duel.board_title')}<span class="snowball-board-form">{$t(thisForm.name)}</span></h2>
        <p class="note">{$t('snowball.board_note')}</p>
        {#if (boards[form] ?? []).length === 0}
            <p class="note">{$t('snowball.board_empty')}</p>
        {:else}
            <ol class="board by-smuggle snowball-board">
                {#each boards[form] ?? [] as row (row.id)}
                    <li class:mine={row.mine}>
                        <span class="rank">{row.place}</span>
                        <span class="name">
                            {row.name}
                            {#if row.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                            <ClockMark marks={row.clocks} />
                        </span>
                        <span class="smuggle-standing">
                            <b class:ahead={row.medals >= SNOWBALL.medals.length}>{medalPips(row.medals)}</b>
                            <small>{fill($t('snowball.reached'), { n: row.reached })}</small>
                        </span>
                    </li>
                {/each}
            </ol>
        {/if}
    </section>
</div>
