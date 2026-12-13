<!-- src/routes/vanish/+page.svelte
     Vanish: a daily three-step solo lipogram checked live in code (zero AI).
     Step 1 drops a common consonant (R, S, N, T or L), Step 2 drops a vowel
     (A, O, I or U), and Step 3 always drops E — the Perec. Every slip is
     caught as you write; clicking an offending word jumps the cursor straight
     to the banned letter. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { IMPORT_TYPES, readPieceFile } from '#lib/import-text.js';
    import { VANISH, checkVanish } from '#lib/oulipo/vanish-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').VanishEntryView} VanishEntryView */
    /** @typedef {import('#lib/oulipo/types.js').VanishBoardRow} VanishBoardRow */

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
        vanish_limit: 'vanish.limit_reached'
    };

    let entries = $state(initial.entries);
    let board = $state(initial.board);

    /** First uncleared step (1..3), or 4 when all three are cleared. */
    const nextOpenStep = $derived(entries.length < VANISH.steps ? entries.length + 1 : VANISH.steps + 1);
    const allDone = $derived(entries.length >= VANISH.steps);

    /** Which step the player is currently viewing or writing (1..3). */
    // svelte-ignore state_referenced_locally
    let activeStep = $state(initial.entries.length < VANISH.steps ? initial.entries.length + 1 : VANISH.steps);

    /** Completed entry for the active step, or null when writing it. */
    const viewedEntry = $derived(entries.find((e) => e.step === activeStep) ?? null);
    const currentLetter = $derived(initial.letters[activeStep - 1] ?? 'E');
    const totalWords = $derived(entries.reduce((sum, e) => sum + e.wordCount, 0));

    const storageKey = $derived(`oulipo.party:vanish:${lang}:${initial.today}:s${activeStep}`);

    let story = $state('');
    let live = $state(false);
    let busy = $state(false);
    let importing = $state(false);
    let dragging = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);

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

    /** Card status line for Vanish itself in the row. */
    const vanishLine = $derived(
        entries.length >= VANISH.steps
            ? $t('hub.vanish_done')
            : entries.length > 0
              ? fill($t('hub.vanish_progress'), { n: entries.length, total: VANISH.steps })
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
            const saved = window.localStorage.getItem(`oulipo.party:vanish:${lang}:${initial.today}:s${step}`);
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

    async function submit() {
        if (viewedEntry || !check.ready || busy) return;
        notice = '';
        noticeIsNews = false;
        busy = true;
        const submittedStep = activeStep;
        const { ok, payload } = await post('/api/vanish/submit', {
            step: submittedStep,
            story: story.trim()
        });
        busy = false;
        if (ok && Array.isArray(payload?.entries)) {
            entries = /** @type {VanishEntryView[]} */ (payload.entries);
            board = Array.isArray(payload.board) ? payload.board : board;
            story = '';
            try {
                window.localStorage.removeItem(`oulipo.party:vanish:${lang}:${initial.today}:s${submittedStep}`);
            } catch {}
            notice = submittedStep >= VANISH.steps ? 'vanish.all_cleared_toast' : 'vanish.step_cleared_toast';
            noticeIsNews = true;
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    /** Spoiler-free share line for today's progress (1/3, 2/3, or 3/3). */
    function buildShareResult() {
        const byStep = new Map(entries.map((e) => [e.step, e]));
        const badges = initial.letters
            .map((letter, idx) => {
                const done = byStep.get(idx + 1);
                return done ? `🟨 ${letter} (${done.wordCount}w)` : `⬜ ${letter}`;
            })
            .join('  ');
        const summary = fill($t('vanish.share_score'), {
            n: entries.length,
            total: VANISH.steps,
            words: totalWords
        });
        return [`oulipo.party · Vanish · ${initial.today}`, badges, summary, `${location.origin}/vanish`].join('\n');
    }

    /** Share the prose of every cleared step today (or the step currently viewed). */
    function buildSharePiece() {
        const list = viewedEntry ? [viewedEntry] : entries;
        const blocks = list.map(
            (item) =>
                `${fill($t('vanish.share_piece_head'), { step: item.step, letter: item.letter, words: item.wordCount })}\n${item.story.trim()}`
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

    /** @param {File} file */
    async function importFile(file) {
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

    <!-- ── Three-step escalating ladder: consonant → vowel → E ── -->
    <nav class="vanish-ladder" aria-label={$t('vanish.steps_label')}>
        {#each initial.letters as letter, idx (idx)}
            {@const step = idx + 1}
            {@const done = entries.find((e) => e.step === step)}
            {@const locked = step > nextOpenStep}
            {@const current = activeStep === step}
            <button
                type="button"
                class="vanish-step"
                class:current
                class:done={Boolean(done)}
                class:step-locked={locked}
                disabled={locked}
                aria-current={current ? 'step' : undefined}
                onclick={() => selectStep(step)}
            >
                <span class="vanish-step-num">
                    {#if done}
                        <span class="step-check" aria-hidden="true">✓</span>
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

    {#if viewedEntry}
        <!-- ── Completed step view (or full 3/3 celebration) ── -->
        <section class="glass-surface card vanish-done">
            <div class="vanish-done-head">
                <span class="vanish-tile cleared" aria-hidden="true">
                    <span>{viewedEntry.letter}</span>
                </span>
                <div>
                    <p class="vanish-done-kicker">
                        {#if allDone}
                            {fill($t('vanish.all_cleared_title'), { n: entries.length, total: VANISH.steps })}
                        {:else}
                            {fill($t('vanish.step_cleared_title'), { step: viewedEntry.step, letter: viewedEntry.letter })}
                        {/if}
                    </p>
                    <p class="vanish-done-meta">
                        {fill($t('vanish.step_word_summary'), { words: viewedEntry.wordCount, letter: viewedEntry.letter })}
                    </p>
                </div>
            </div>

            <div class="vanish-squares" aria-hidden="true">
                {#each initial.letters as letter, idx (idx)}
                    {@const done = entries.some((e) => e.step === idx + 1)}
                    <span class="vsq" class:filled={done}>{letter}</span>
                {/each}
            </div>

            <p class="smuggle-prose vanish-prose">{viewedEntry.story}</p>

            <div class="reveal-actions">
                {#if !allDone && nextOpenStep <= VANISH.steps}
                    <button
                        type="button"
                        class="btn-primary"
                        onclick={() => selectStep(nextOpenStep)}
                    >
                        {fill($t('vanish.next_step'), {
                            step: nextOpenStep,
                            letter: initial.letters[nextOpenStep - 1]
                        })}
                    </button>
                {/if}
                <button type="button" class={allDone ? 'btn-primary' : 'btn-secondary'} onclick={shareResult}>
                    {$t('smuggle.share_result')}
                </button>
                <button type="button" class="btn-secondary" onclick={sharePiece}>
                    {$t('smuggle.share_piece')}
                </button>
                <ShareDiscord game="vanish" small={false} />
                <ShareDiscord game="vanish" kind="piece" step={viewedEntry.step} small={false} />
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

            <div class="paper-sheet">
                <textarea
                    bind:this={editor}
                    bind:value={story}
                    oninput={() => {
                        notice = '';
                    }}
                    class="paper-input"
                    readonly={!live}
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
                        disabled={busy || importing}
                    >
                        {$t('smuggle.import_short')}
                    </button>
                    {#if story.length > 0}
                        <button type="button" class="text-link" onclick={clearDraft} disabled={busy}>
                            {$t('duel.clear_story')}
                        </button>
                    {/if}
                </div>

                <div class="paper-send">
                    {#if entries.length > 0}
                        <button type="button" class="btn-secondary small" onclick={shareResult}>
                            {$t('smuggle.share_result')}
                        </button>
                        <ShareDiscord game="vanish" />
                    {/if}
                    <button
                        type="button"
                        class="btn-primary"
                        disabled={!check.ready || busy}
                        onclick={submit}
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

    {#if entries.length > 0 && !data.signedIn}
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
