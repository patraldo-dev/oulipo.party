<!-- src/routes/vanish/+page.svelte
     Vanish: a daily three-step solo lipogram checked live in code (zero AI).
     Step 1 drops a common consonant (R, S, N, T or L), Step 2 drops a vowel
     (A, O, I or U), and Step 3 always drops E — the Perec. Every slip is
     caught as you write; clicking an offending word jumps the cursor straight
     to the banned letter.

     Since 2026-12-16, while few people play, a player whose day is done for
     (the three steps cleared, or one the clock did not clear) can ask for
     another pass («Jugar otra vez»): the consonant and the vowel after the
     day's, and E again. Its steps are kept and score nothing — the board,
     the card in the row and the copied line count the day's pass alone — and
     it shares nothing. The page keeps the pass on the page (its letters, its
     steps) apart from the day's own, and goes back to the day's on demand. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import ClockMark from '#lib/components/ClockMark.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import WritingClock from '#lib/components/WritingClock.svelte';
    import { post } from '#lib/api.js';
    import { IMPORT_TYPES, readPieceFile } from '#lib/import-text.js';
    import { clockReadout } from '#lib/oulipo/clock-rules.js';
    import { VANISH, checkVanish, findSlips } from '#lib/oulipo/vanish-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').VanishEntryView} VanishEntryView */
    /** @typedef {import('#lib/oulipo/types.js').VanishBoardRow} VanishBoardRow */
    /** @typedef {import('#lib/oulipo/types.js').VanishReplayPass} VanishReplayPass */

    let { data } = $props();

    // Snapshot loader data once to seed reactive client state cleanly.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        today: data.today,
        letters: /** @type {[string, string, string]} */ (data.letters),
        spark: data.spark,
        entries: /** @type {VanishEntryView[]} */ (data.entries ?? []),
        board: /** @type {VanishBoardRow[]} */ (data.board ?? [])
    };

    const lang = initial.locale;
    const LOGIN = '/sign-in?redirect=%2Fvanish';
    const SIGNUP = '/sign-up?redirect=%2Fvanish';

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        story_missing: 'vanish.too_short',
        story_too_short: 'vanish.too_short',
        story_too_long: 'vanish.too_long',
        banned_letter: 'vanish.has_slips',
        already_submitted: 'vanish.already_submitted',
        step_locked: 'vanish.step_locked',
        vanish_limit: 'vanish.limit_reached',
        again_limit: 'vanish.again_limit',
        first_pass_first: 'vanish.again_first',
        no_pass: 'vanish.again_first'
    };

    /** The steps of the pass on the page, as sent: the day's, or of one played again. */
    let entries = $state(initial.entries);
    let board = $state(initial.board);
    /** The day's own steps: the card in the row, the board and the sharing never leave them. */
    let dayEntries = $state(initial.entries);
    /** The pass on the page: 1 is the day's; from 2, one played again (kept, and scoring nothing). */
    let pass = $state(1);
    /** The three letters of the pass on the page. @type {[string, string, string]} */
    let letters = $state(initial.letters);
    const onDay = $derived(pass === 1);
    /** True while another pass is asked for. */
    let againBusy = $state(false);

    /** The steps cleared today, in order. */
    const clearedSteps = $derived(entries.filter((e) => e.cleared));
    /**
     * The step the clock ran out on and did not clear, if there is one. It is
     * kept as it stood, and the day ends there.
     */
    const missed = $derived(entries.find((e) => !e.cleared) ?? null);
    /**
     * The first step there is to write (1..3) — or 4 when there is none: the
     * three are cleared, or the day ended on one that was not, and what comes
     * after it stays locked.
     */
    const nextOpenStep = $derived(missed ? missed.step : clearedSteps.length >= VANISH.steps ? VANISH.steps + 1 : clearedSteps.length + 1);
    const allDone = $derived(clearedSteps.length >= VANISH.steps);

    /** The step to open on: the one not cleared, if there is one; else the first to write; else the last. */
    // svelte-ignore state_referenced_locally
    const firstStep = initial.entries.find((e) => !e.cleared)?.step ?? (initial.entries.length < VANISH.steps ? initial.entries.length + 1 : VANISH.steps);
    /** Which step the player is currently viewing or writing (1..3). */
    let activeStep = $state(firstStep);

    /** The active step as it was sent — cleared, or kept as an attempt that was not — or null while writing it. */
    const viewedEntry = $derived(entries.find((e) => e.step === activeStep) ?? null);
    const currentLetter = $derived(letters[activeStep - 1] ?? 'E');
    const totalWords = $derived(clearedSteps.reduce((sum, e) => sum + e.wordCount, 0));

    /** Where the draft of step `step` of the pass on the page is kept: the day's as always, a pass played again under its number. @param {number} step */
    const draftKey = (step) => `oulipo.party:vanish:${lang}:${initial.today}:${onDay ? '' : `p${pass}:`}s${step}`;
    const storageKey = $derived(draftKey(activeStep));

    let story = $state('');
    let live = $state(false);
    let busy = $state(false);
    let importing = $state(false);
    let dragging = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The step under the clock (src/lib/components/WritingClock.svelte), and the sheet held by it: the count before it opens, and after the clock has run out. */
    let clockOn = $state(false);
    let clockHeld = $state(false);
    /** The sheet the clock's count is laid over. @type {HTMLDivElement | null} */
    let sheet = $state(null);

    /** @type {HTMLTextAreaElement | null} */
    let editor = $state(null);
    /** @type {HTMLInputElement | null} */
    let fileInput = $state(null);

    /** Human-readable date for the quiet paper eyebrow. @param {string} iso */
    function formatDay(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        if (!y || !m || !d) return iso;
        try {
            return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
                new Date(Date.UTC(y, m - 1, d))
            );
        } catch {
            return iso;
        }
    }

    /** Live word count and forbidden-letter detection. */
    const check = $derived(checkVanish(story, currentLetter));

    const dayMissed = $derived(dayEntries.find((e) => !e.cleared) ?? null);
    const dayCleared = $derived(dayEntries.filter((e) => e.cleared));
    /** The day's pass is done for: its three steps cleared, or one that was not. Another may be asked for then. */
    const dayOver = $derived(dayMissed !== null || dayCleared.length >= VANISH.steps);
    /** Card status line for Vanish itself in the row. */
    const vanishLine = $derived(
        dayMissed
            ? fill($t('hub.vanish_missed'), { step: dayMissed.step })
            : dayCleared.length >= VANISH.steps
              ? $t('hub.vanish_done')
              : dayCleared.length > 0
                ? fill($t('hub.vanish_progress'), { n: dayCleared.length, total: VANISH.steps })
                : ''
    );

    /** @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            min: VANISH.minWords,
            max: VANISH.maxWords,
            letter: currentLetter,
            n: check.slips
        });
    }

    /** Auto-grow the open-page editor cleanly with every keystroke. */
    function resizeEditor() {
        if (!editor) return;
        editor.style.height = 'auto';
        editor.style.height = `${Math.max(editor.scrollHeight, 125)}px`;
    }

    $effect(() => {
        void story;
        void viewedEntry;
        tick().then(resizeEditor);
    });

    /** Load any locally saved draft when switching onto an open step. @param {number} step */
    function restoreDraft(step) {
        if (typeof window === 'undefined') return;
        try {
            const saved = window.localStorage.getItem(draftKey(step));
            story = saved ?? '';
        } catch {
            story = '';
        }
    }

    // Persist draft locally for the active open step so a reload never loses prose.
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

    /** Switch to any cleared step (to re-read) or to the currently unlocked step (to write). @param {number} step */
    function selectStep(step) {
        if (step > nextOpenStep) return;
        notice = '';
        noticeIsNews = false;
        activeStep = step;
        if (!entries.some((e) => e.step === step)) {
            restoreDraft(step);
            tick().then(() => editor?.focus());
        }
    }

    /** Select an offending letter right inside the editor so the writer can fix it on the spot.
     * @param {number} start
     * @param {number} end
     */
    function jumpToSlip(start, end) {
        if (!editor) return;
        editor.focus();
        editor.setSelectionRange(start, end);
    }

    /**
     * Send the step. Under the clock (`timed`) the rules hold until the clock
     * runs out; then the server takes the step as it stands, cleared or not.
     * @param {boolean} [timed]
     * @returns {Promise<'sent' | 'nothing' | 'error'>}
     */
    async function submit(timed = false) {
        const text = story.trim();
        if (viewedEntry || busy) return 'error';
        if (timed) {
            if (!text) return 'nothing';
        } else if (!check.ready) {
            return 'error';
        }
        notice = '';
        noticeIsNews = false;
        busy = true;
        const submittedStep = activeStep;
        const { ok, payload } = await post('/api/vanish/submit', {
            step: submittedStep,
            story: text,
            timed,
            // A pass played again is told by its number; the day's pass by none.
            pass: onDay ? 0 : pass
        });
        busy = false;
        if (ok && Array.isArray(payload?.entries)) {
            // The steps of the pass on the page. The board never leaves the day's, and the day's steps follow only its own.
            entries = /** @type {VanishEntryView[]} */ (payload.entries);
            if (onDay) {
                board = Array.isArray(payload.board) ? payload.board : board;
                dayEntries = entries;
            }
            story = '';
            try {
                window.localStorage.removeItem(draftKey(submittedStep));
            } catch {}
            const notCleared = payload.entry?.cleared === false;
            // A step not cleared says so on its own card, under the ladder; a line above would say it twice.
            notice = notCleared ? '' : submittedStep >= VANISH.steps ? 'vanish.all_cleared_toast' : 'vanish.step_cleared_toast';
            noticeIsNews = true;
            return 'sent';
        }
        notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        return 'error';
    }

    /** The clock ran out on the step: send it as it stands, and let the server say whether it clears it. */
    function sendUnderClock() {
        return submit(true);
    }

    /** Why a step was not cleared, as its view says it. @param {VanishEntryView} item */
    function missedLine(item) {
        if (item.slips > 0) return fill($t('vanish.missed_slips'), { n: item.slips, letter: item.letter });
        if (item.wordCount < VANISH.minWords) return fill($t('vanish.missed_short'), { n: item.wordCount, min: VANISH.minWords });
        return fill($t('vanish.missed_long'), { n: item.wordCount, max: VANISH.maxWords });
    }

    /** The kept text of the step that was not cleared, its banned letters marked. */
    const missedSegments = $derived.by(() => {
        const item = viewedEntry;
        if (!item || item.cleared) return [];
        const spans = findSlips(item.story, item.letter).spans;
        /** @type {{ text: string, hit: boolean }[]} */
        const parts = [];
        let cursor = 0;
        for (const span of spans) {
            if (span.start > cursor) parts.push({ text: item.story.slice(cursor, span.start), hit: false });
            parts.push({ text: item.story.slice(span.start, span.end), hit: true });
            cursor = span.end;
        }
        if (cursor < item.story.length) parts.push({ text: item.story.slice(cursor), hit: false });
        return parts;
    });

    /** Spoiler-free share line for today's progress (1/3, 2/3, or 3/3). */
    function buildShareResult() {
        const byStep = new Map(entries.map((e) => [e.step, e]));
        const badges = initial.letters
            .map((letter, idx) => {
                const sent = byStep.get(idx + 1);
                // A step the clock ran out on is kept, and said so: it is neither cleared nor untried.
                return sent ? (sent.cleared ? `🟨 ${letter} (${sent.wordCount}w)` : `❌ ${letter}`) : `⬜ ${letter}`;
            })
            .join('  ');
        const summary = fill($t('vanish.share_score'), {
            n: clearedSteps.length,
            total: VANISH.steps,
            words: totalWords
        });
        return [`oulipo.party · Vanish · ${initial.today}`, badges, summary, `${location.origin}/vanish`].join('\n');
    }

    /** Share the prose of every cleared step today (or the step currently viewed). */
    function buildSharePiece() {
        const list = viewedEntry ? [viewedEntry] : clearedSteps;
        const blocks = list.map(
            (item) =>
                `${fill($t(item.cleared ? 'vanish.share_piece_head' : 'vanish.share_missed_head'), { step: item.step, letter: item.letter, words: item.wordCount })}\n${item.story.trim()}`
        );
        blocks.push(`oulipo.party · Vanish · ${initial.today}\n${location.origin}/vanish`);
        return blocks.join('\n\n');
    }

    /** @param {string} text @param {string} copiedKey */
    async function deliverShare(text, copiedKey) {
        if (entries.length === 0) return;
        notice = '';
        noticeIsNews = false;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · Vanish · ${initial.today}`, text });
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

    function sharePiece() {
        return deliverShare(buildSharePiece(), 'smuggle.piece_copied');
    }

    /**
     * Ask for another pass: the consonant and the vowel after the day's, and
     * E again. A pass under way comes back as it stands. Its
     * steps are kept, and score nothing.
     */
    async function playAgain() {
        if (againBusy) return;
        againBusy = true;
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/vanish/again', {});
        againBusy = false;
        if (ok && payload && Number.isInteger(payload.pass) && Array.isArray(payload.letters) && Array.isArray(payload.entries)) {
            const opened = /** @type {VanishReplayPass} */ (payload);
            pass = opened.pass;
            letters = /** @type {[string, string, string]} */ (opened.letters);
            entries = opened.entries;
            // It opens on the step to write: the first of a new pass, or the one a pass under way stopped before.
            activeStep = Math.min(opened.entries.length + 1, VANISH.steps);
            clockHeld = false;
            restoreDraft(activeStep);
            tick().then(() => editor?.focus());
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
        }
    }

    /** Back from a pass played again to the day's own: its steps, its sharing and its board. */
    function backToDay() {
        pass = 1;
        letters = initial.letters;
        entries = dayEntries;
        activeStep = firstStep;
        clockHeld = false;
        notice = '';
        noticeIsNews = false;
        if (!dayEntries.some((e) => e.step === firstStep)) restoreDraft(firstStep);
        else story = '';
        tick().then(() => editor?.focus());
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /** @param {File} file */
    async function importFile(file) {
        // The clock holds the sheet: nothing comes into it.
        if (clockHeld) return;
        importing = true;
        notice = '';
        noticeIsNews = false;
        try {
            const whole = (await readPieceFile(file)).trim();
            if (!whole) {
                notice = 'duel.import_empty';
                return;
            }
            if (story && !window.confirm($t('duel.import_replace_confirm'))) return;
            story = whole.slice(0, VANISH.maxChars);
            notice = 'smuggle.imported';
            noticeIsNews = true;
        } catch {
            notice = 'duel.import_failed';
        } finally {
            importing = false;
        }
    }

    /** @param {DragEvent} event */
    const carriesFiles = (event) => Boolean(event.dataTransfer?.types?.includes('Files'));

    /** @param {DragEvent} event */
    function onDragOver(event) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        dragging = true;
    }

    /** @param {DragEvent} event */
    function onDrop(event) {
        dragging = false;
        if (!carriesFiles(event)) return;
        event.preventDefault();
        const file = event.dataTransfer?.files?.[0];
        if (file) importFile(file);
    }

    /** @param {Event} event */
    function onFileChosen(event) {
        const input = /** @type {HTMLInputElement} */ (event.currentTarget);
        const file = input.files?.[0];
        if (file) importFile(file);
        input.value = '';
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
        if (!entries.some((e) => e.step === activeStep)) {
            restoreDraft(activeStep);
        }
        live = true;
        tick().then(resizeEditor);
    });
</script>

<svelte:head>
    <title>{$t('hub.vanish_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page vanish-page">
    <GameCards active="vanish" status={{ vanish: vanishLine }} />

    <header class="head vanish-head">
        <GameIcon icon="vanish" size={64} />
        <div>
            <p class="paper-date vanish-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.vanish_title')}</h1>
            <p class="tagline">{$t('vanish.tagline')}</p>
        </div>
    </header>

    {#if !onDay}
        <!-- A pass played again: kept, scoring nothing. -->
        <p class="paper-again">{fill($t('vanish.again_line'), { n: pass })}</p>
    {/if}

    <!-- ── Three-step escalating ladder: consonant → vowel → E ── -->
    <nav class="vanish-ladder" aria-label={$t('vanish.steps_label')}>
        {#each letters as letter, idx (idx)}
            {@const step = idx + 1}
            {@const done = clearedSteps.find((e) => e.step === step)}
            {@const notCleared = missed?.step === step}
            {@const locked = step > nextOpenStep}
            {@const current = activeStep === step}
            <button
                type="button"
                class="vanish-step"
                class:current
                class:done={Boolean(done)}
                class:missed={notCleared}
                class:step-locked={locked}
                disabled={locked}
                aria-current={current ? 'step' : undefined}
                onclick={() => selectStep(step)}
            >
                <span class="vanish-step-num">
                    {#if done}
                        <span class="step-check" aria-hidden="true">✓</span>
                    {:else if notCleared}
                        <span class="step-check" aria-hidden="true">✗</span>
                    {:else}
                        {step}
                    {/if}
                </span>
                <span class="vanish-step-letter" aria-hidden="true">{letter}</span>
                <span class="vanish-step-meta">
                    <strong>{fill($t('vanish.no_letter_short'), { letter })}</strong>
                    <small>
                        {#if done}
                            {fill($t('smuggle.board_words'), { n: done.wordCount })}
                        {:else if notCleared}
                            {$t('vanish.missed_label')}
                        {:else if locked}
                            {$t('vanish.step_locked_label')}
                        {:else}
                            {$t(`vanish.tier_${step}`)}
                        {/if}
                    </small>
                </span>
            </button>
        {/each}
    </nav>

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{noticeText(notice)}</p>
    {/if}

    {#if viewedEntry?.cleared}
        <!-- ── Completed step view (or full 3/3 celebration) ── -->
        <section class="glass-surface card vanish-done">
            <div class="vanish-done-head">
                <span class="vanish-tile cleared" aria-hidden="true">
                    <span>{viewedEntry.letter}</span>
                </span>
                <div>
                    <p class="vanish-done-kicker">
                        {#if allDone}
                            {fill($t('vanish.all_cleared_title'), { n: clearedSteps.length, total: VANISH.steps })}
                        {:else}
                            {fill($t('vanish.step_cleared_title'), { step: viewedEntry.step, letter: viewedEntry.letter })}
                        {/if}
                    </p>
                    <p class="vanish-done-meta">
                        {fill($t('vanish.step_word_summary'), { words: viewedEntry.wordCount, letter: viewedEntry.letter })}
                        {#if viewedEntry.timedMinutes !== null}
                            <span class="vanish-done-clock">· {fill($t('clock.line'), { n: viewedEntry.timedMinutes, time: clockReadout(viewedEntry.clockSeconds ?? 0) })}</span>
                        {/if}
                    </p>
                </div>
            </div>

            <div class="vanish-squares" aria-hidden="true">
                {#each letters as letter, idx (idx)}
                    {@const done = clearedSteps.some((e) => e.step === idx + 1)}
                    <span class="vsq" class:filled={done} class:missed={missed?.step === idx + 1}>{letter}</span>
                {/each}
            </div>

            <p class="smuggle-prose vanish-prose">{viewedEntry.story}</p>

            <div class="reveal-actions">
                {#if !missed && !allDone && nextOpenStep <= VANISH.steps}
                    <button
                        type="button"
                        class="btn-primary"
                        onclick={() => selectStep(nextOpenStep)}
                    >
                        {fill($t('vanish.next_step'), {
                            step: nextOpenStep,
                            letter: letters[nextOpenStep - 1]
                        })}
                    </button>
                {/if}
                {#if !onDay}
                    <!-- A pass played again shares nothing. Done for, another can be asked for; and the day's own always comes back. -->
                    {#if nextOpenStep > VANISH.steps}
                        <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>{$t('vanish.again')}</button>
                    {/if}
                    <button type="button" class="btn-secondary" onclick={backToDay}>{$t('vanish.back_to_day')}</button>
                {:else}
                    <button type="button" class={allDone ? 'btn-primary' : 'btn-secondary'} onclick={shareResult}>
                        {$t('smuggle.share_result')}
                    </button>
                    <button type="button" class="btn-secondary" onclick={sharePiece}>
                        {$t('smuggle.share_piece')}
                    </button>
                    <ShareDiscord game="vanish" small={false} />
                    <ShareDiscord game="vanish" kind="piece" step={viewedEntry.step} small={false} />
                    {#if dayOver}
                        <!-- The day's pass is done for: another can be asked for, kept and not scoring. -->
                        <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>{$t('vanish.again')}</button>
                    {/if}
                {/if}
            </div>
        </section>
    {:else if viewedEntry}
        <!-- ── A step the clock ran out on: kept as it stood, and not cleared ── -->
        <section class="glass-surface card vanish-done">
            <div class="vanish-done-head">
                <span class="vanish-tile missed" aria-hidden="true">
                    <span>{viewedEntry.letter}</span>
                </span>
                <div>
                    <p class="vanish-done-kicker">{fill($t('vanish.step_missed_title'), { step: viewedEntry.step })}</p>
                    <p class="vanish-done-meta">
                        {missedLine(viewedEntry)}
                        {#if viewedEntry.timedMinutes !== null}
                            <span class="vanish-done-clock">· {fill($t('clock.line'), { n: viewedEntry.timedMinutes, time: clockReadout(viewedEntry.clockSeconds ?? 0) })}</span>
                        {/if}
                    </p>
                </div>
            </div>

            <div class="vanish-squares" aria-hidden="true">
                {#each letters as letter, idx (idx)}
                    {@const done = clearedSteps.some((e) => e.step === idx + 1)}
                    <span class="vsq" class:filled={done} class:missed={missed?.step === idx + 1}>{letter}</span>
                {/each}
            </div>

            <!-- The text as it stood, its banned letters marked. -->
            <p class="smuggle-prose vanish-prose">
                {#each missedSegments as part, i (i)}{#if part.hit}<mark class="slip-hit">{part.text}</mark>{:else}{part.text}{/if}{/each}
            </p>

            {#if onDay}
                <p class="vanish-missed-note">{$t('vanish.missed_today')}</p>
            {/if}

            <div class="reveal-actions">
                {#if !onDay}
                    <!-- A pass played again ends here too: kept, scoring nothing. -->
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>{$t('vanish.again')}</button>
                    <button type="button" class="btn-secondary" onclick={backToDay}>{$t('vanish.back_to_day')}</button>
                {:else}
                    <button type="button" class="btn-secondary" onclick={shareResult}>
                        {$t('smuggle.share_result')}
                    </button>
                    <button type="button" class="btn-secondary" onclick={sharePiece}>
                        {$t('smuggle.share_piece')}
                    </button>
                    <ShareDiscord game="vanish" small={false} />
                    <ShareDiscord game="vanish" kind="piece" step={viewedEntry.step} small={false} />
                    <!-- The day ended on this step: another pass can be asked for, kept and not scoring. -->
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>{$t('vanish.again')}</button>
                {/if}
            </div>
        </section>
    {:else}
        <!-- ── Active writing stage: banned-letter banner, optional spark, open paper ── -->
        <section
            class="paper-stage vanish-stage"
            class:dragging
            role="group"
            aria-label={fill($t('vanish.step_heading'), { step: activeStep, letter: currentLetter })}
            ondragover={onDragOver}
            ondragleave={() => (dragging = false)}
            ondrop={onDrop}
        >
            <div class="vanish-banner">
                <span class="vanish-tile" aria-hidden="true">
                    <span>{currentLetter}</span>
                </span>
                <div class="vanish-banner-text">
                    <h2>{fill($t('vanish.step_heading'), { step: activeStep, letter: currentLetter })}</h2>
                    <p class="vanish-rule-line">
                        {fill($t('vanish.step_rule'), {
                            min: VANISH.minWords,
                            max: VANISH.maxWords,
                            letter: currentLetter
                        })}
                    </p>
                </div>
            </div>

            <p class="vanish-spark">
                <span class="spark-label">{$t('vanish.spark_label')}</span>
                <em>{initial.spark}</em>
            </p>

            <WritingClock
                game="vanish"
                roundKey={`${initial.today}:${onDay ? '' : `${pass}:`}${activeStep}`}
                active={live}
                step={onDay ? activeStep : (pass - 1) * VANISH.steps + activeStep}
                writing={story}
                {sheet}
                minWords={VANISH.minWords}
                maxWords={VANISH.maxWords}
                onexpire={sendUnderClock}
                bind:on={clockOn}
                bind:blocked={clockHeld}
            />

            <div class="paper-sheet" bind:this={sheet}>
                <textarea
                    bind:this={editor}
                    bind:value={story}
                    oninput={() => {
                        notice = '';
                    }}
                    class="paper-input"
                    readonly={!live || clockHeld}
                    maxlength={VANISH.maxChars}
                    rows="5"
                    placeholder={fill($t('vanish.placeholder'), { letter: currentLetter })}
                    aria-label={fill($t('vanish.step_heading'), { step: activeStep, letter: currentLetter })}
                    disabled={busy || importing}
                ></textarea>
                {#if dragging}
                    <p class="paper-drop">{$t('duel.drop_here')}</p>
                {/if}
            </div>

            {#if check.slips > 0}
                <div class="vanish-slips" role="status" aria-live="polite">
                    <p class="vanish-slips-head">
                        {fill($t(check.slips === 1 ? 'vanish.slips_one' : 'vanish.slips_many'), {
                            n: check.slips,
                            letter: currentLetter
                        })}
                    </p>
                    <div class="slip-list">
                        {#each check.words.slice(0, 18) as item, i (`${item.start}-${i}`)}
                            <button
                                type="button"
                                class="slip-chip"
                                onclick={() => jumpToSlip(item.firstHitStart, item.firstHitEnd)}
                                title={$t('vanish.jump_hint')}
                            >
                                {#each item.parts as part, j (j)}
                                    {#if part.hit}<mark class="slip-hit">{part.text}</mark>{:else}{part.text}{/if}
                                {/each}
                            </button>
                        {/each}
                        {#if check.words.length > 18}
                            <span class="slip-more">+{check.words.length - 18}</span>
                        {/if}
                    </div>
                </div>
            {/if}

            <div class="paper-foot" class:quiet={story.length === 0}>
                <div class="paper-stats">
                    <span
                        class="word-tally"
                        class:good={!check.tooShort && !check.tooLong}
                        class:over={check.tooLong}
                    >
                        {fill($t('smuggle.count'), {
                            n: check.wordCount,
                            min: VANISH.minWords,
                            max: VANISH.maxWords
                        })}
                    </span>

                    {#if story.trim().length > 0}
                        <span class="vanish-clean-pill" class:clean={check.clean} class:dirty={!check.clean}>
                            {#if check.clean}
                                ✓ {fill($t('vanish.clean_pill'), { letter: currentLetter })}
                            {:else}
                                {fill($t(check.slips === 1 ? 'vanish.slips_badge_one' : 'vanish.slips_badge_many'), {
                                    n: check.slips,
                                    letter: currentLetter
                                })}
                            {/if}
                        </span>
                    {/if}

                    <input
                        bind:this={fileInput}
                        type="file"
                        accept={IMPORT_TYPES}
                        onchange={onFileChosen}
                        hidden
                    />
                    <button
                        type="button"
                        class="text-link"
                        onclick={() => fileInput?.click()}
                        disabled={busy || importing || clockHeld}
                    >
                        {$t('smuggle.import_short')}
                    </button>
                    {#if story.length > 0}
                        <button type="button" class="text-link" onclick={clearDraft} disabled={busy || clockHeld}>
                            {$t('duel.clear_story')}
                        </button>
                    {/if}
                </div>

                <div class="paper-send">
                    {#if !onDay}
                        <!-- A pass played again shares nothing: only the way back to the day's. -->
                        <button type="button" class="btn-secondary small" onclick={backToDay}>{$t('vanish.back_to_day')}</button>
                    {:else if entries.length > 0}
                        <button type="button" class="btn-secondary small" onclick={shareResult}>
                            {$t('smuggle.share_result')}
                        </button>
                        <ShareDiscord game="vanish" />
                    {/if}
                    <button
                        type="button"
                        class="btn-primary"
                        disabled={!check.ready || busy}
                        onclick={() => submit(clockOn)}
                    >
                        {#if busy}
                            {$t('vanish.locking')}
                        {:else if activeStep >= VANISH.steps}
                            {$t('vanish.submit_final')}
                        {:else}
                            {fill($t('vanish.submit_step'), { step: activeStep })}
                        {/if}
                    </button>
                </div>
            </div>
        </section>
    {/if}

    <!-- A pass played again scores nothing: the nudge waits for the day's own. -->
    {#if onDay && clearedSteps.length > 0 && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('vanish.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}

    <section class="glass-surface card board-card">
        <h2><GameIcon icon="board" size={32} />{$t('duel.board_title')}</h2>
        <p class="note">{$t('vanish.board_note')}</p>
        {#if board.length === 0}
            <p class="note">{$t('vanish.board_empty')}</p>
        {:else}
            <ol class="board by-smuggle">
                {#each board as row, idx (row.id)}
                    <li class:mine={row.mine}>
                        <span class="rank">{idx + 1}</span>
                        <span class="name">
                            {row.name}
                            {#if row.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                            <ClockMark marks={row.clocks} numbered />
                        </span>
                        <span class="smuggle-standing">
                            <b class:ahead={row.steps === VANISH.steps}>{row.steps}/{VANISH.steps}</b>
                            <small>{fill($t('smuggle.board_words'), { n: row.totalWords })}</small>
                        </span>
                    </li>
                {/each}
            </ol>
        {/if}
    </section>
</div>
