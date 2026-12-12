<!-- src/lib/components/BastaRound.svelte
     Basta: the paper game of categories, once a day, in the variant the
     address names — /basta is the classic, /basta/sin-e is Sin E. Under the
     game's name stands the second wall, the variants as tiles. Each variant
     gives the day its own letter. When the player starts, the clock runs (a
     minute; thirty seconds in Relámpago) and the lines of that sheet wait for
     an answer each, by the rule of the variant. When the round closes — by
     the button, or by the clock — Gulliver reads the sheet and says what
     stands, and it is scored against the table of that variant: himself, and
     the last players to close a round of it.

     The page (/basta/[[variante]]) begins this round again for every
     variant, language and day: the loader's answer is read once, below, and a
     round that went on living from one variant to the next went on showing
     the first one. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import BastaVariants from '#lib/components/BastaVariants.svelte';
    import { post } from '#lib/api.js';
    import { BASTA, LIVE_VARIANTS, checkSheet, fullSheet, keyOf, letterCount, linesOf, namedVariant } from '#lib/oulipo/basta-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').BastaEntryView} BastaEntryView */
    /** @typedef {import('#lib/oulipo/types.js').BastaBoardRow} BastaBoardRow */
    /** @typedef {{ [variant: string]: { score: number } }} Played */

    /** The loader's answer: one variant, one language, one day. */
    let { data } = $props();

    // The loader's answer, read once to seed what the round keeps (the page
    // begins the round again whenever the variant, the language or the day
    // changes, so once is enough).
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        variant: data.variant,
        today: data.today,
        letter: String(data.letter ?? ''),
        forbidden: String(data.forbidden ?? ''),
        seconds: Number(data.seconds) || BASTA.seconds,
        entry: /** @type {BastaEntryView | null} */ (data.entry ?? null),
        board: /** @type {BastaBoardRow[]} */ (data.board ?? []),
        played: /** @type {Played} */ (data.played ?? {})
    };

    /** The variant of this page; the loader answers 404 where the address names none. */
    const variant = /** @type {import('#lib/oulipo/basta-rules.js').Variant} */ (namedVariant(initial.variant));
    /** The lines of its sheet, in their order. */
    const SHEET = linesOf(variant);
    const classic = variant.id === 'classico';

    const lang = initial.locale;
    const HERE = variant.path ?? '/basta';
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(HERE)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(HERE)}`;
    /** The most a round of this variant can score. */
    const MAX = fullSheet(variant);
    /** The letter a round here may not hold, as it is said: a capital. Empty where any letter may be held. */
    const HELD = initial.forbidden.toUpperCase();
    /** The index of the last line of the sheet. */
    const LAST = SHEET.length - 1;

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        answers_missing: 'basta.blank_sheet',
        bad_variant: 'basta.bad_variant',
        basta_limit: 'basta.limit_reached',
        referee_failed: 'basta.referee_failed',
        sheet_failed: 'basta.sheet_failed',
        no_engine: 'basta.sheet_failed',
        already_played: classic ? 'basta.already_played' : 'basta.already_played_variant',
        day_ended: 'basta.day_ended'
    };

    /** What is said under an answer that breaks a rule the code can see, by the fault. */
    const HINTS = /** @type {Record<string, string>} */ ({
        not_letter: 'basta.fault_not_letter',
        not_end: 'basta.fault_not_end',
        forbidden: 'basta.fault_forbidden',
        not_five: 'basta.fault_not_five',
        repeated: 'basta.fault_repeated'
    });

    /** A sheet with nothing on it yet. */
    function blank() {
        return /** @type {Record<string, string>} */ (Object.fromEntries(SHEET.map(({ id }) => [id, ''])));
    }

    let entry = $state(initial.entry);
    let board = $state(initial.board);
    /** What was closed today in each variant, for the wall. */
    let played = $state(initial.played);

    /**
     * Where the round stands. `ready`: the sheet waits for Start. `playing`:
     * the clock runs. `judging`: the clock has stopped and the sheet is with
     * Gulliver. `closed`: he could not read it, and it can be sent again.
     * `done`: the result is here.
     * @type {'ready' | 'playing' | 'judging' | 'closed' | 'done'}
     */
    let stage = $state(initial.entry ? 'done' : 'ready');

    /** @type {Record<string, string>} */
    let answers = $state(blank());
    /** Whole seconds left, for the eye. */
    let left = $state(initial.seconds);
    /** When the round ends, counted from the epoch. The clock is read from it rather than counted, so a tab left in the background gives back no time. */
    let deadline = 0;
    /** How long the player took, once the clock has stopped. */
    let taken = $state(0);
    /** @type {number | undefined} */
    let ticker;
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The answer boxes, in the order of the sheet. @type {(HTMLInputElement | null)[]} */
    let inputs = $state([]);
    /** The sheet with its letter and its clock, to bring to the top of the screen when a round starts. @type {HTMLElement | undefined} */
    let stageEl = $state();

    /** Line for Basta's own card in the row: how many of the variants were closed today, once one is. */
    const bastaLine = $derived.by(() => {
        const count = LIVE_VARIANTS.filter((one) => played[one.id]).length;
        return count > 0 ? fill($t('hub.basta_done'), { played: count, total: LIVE_VARIANTS.length }) : '';
    });

    /** The page's title: the game's name, and before it the variant's where there is one. */
    const title = $derived(classic ? $t('hub.basta_title') : `${$t(variant.name)} · ${$t('hub.basta_title')}`);

    /** What the variant asks of every answer, with the day's letter in it. The classic says it in its lines and in its help. */
    const ruleLine = $derived(classic ? '' : fill($t(`basta.rule_${keyOf(variant.id)}`), { letter: initial.letter, forbidden: HELD }));

    /** The sheet as the code reads it while it is typed: which rule each answer breaks, if any. */
    const live = $derived.by(() => (stage === 'playing' ? checkSheet(answers, initial.letter, variant.id, initial.forbidden) : []));

    /**
     * What is said under an answer while it is typed, when the code can see
     * that it breaks a rule. A word of fewer than five letters may still be
     * growing: it is called short once it is past five.
     * @param {string} word
     * @param {string} fault
     */
    function hintOf(word, fault) {
        if (!word.trim() || fault === '' || fault === 'blank') return '';
        if (fault === 'not_five' && letterCount(word) <= BASTA.wordLength) return '';
        return fill($t(HINTS[fault] ?? 'basta.fault_not_letter'), { letter: fault === 'forbidden' ? HELD : initial.letter });
    }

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

    /** Read the clock, and close the round when it has run out. */
    function readClock() {
        if (stage !== 'playing') return;
        const remaining = deadline - Date.now();
        left = Math.max(0, Math.ceil(remaining / 1000));
        if (remaining <= 0) void close();
    }

    function start() {
        answers = blank();
        taken = 0;
        notice = '';
        noticeIsNews = false;
        left = initial.seconds;
        deadline = Date.now() + initial.seconds * 1000;
        stage = 'playing';
        window.clearInterval(ticker);
        ticker = window.setInterval(readClock, 200);
        tick().then(() => {
            inputs[0]?.focus({ preventScroll: true });
            // Where the sheet does not fit on one screen — a phone, with its keyboard — the letter and the clock go to the top of it.
            const box = stageEl?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > window.innerHeight)) stageEl?.scrollIntoView({ block: 'start' });
        });
    }

    /** Send the closed sheet to Gulliver. */
    async function send() {
        stage = 'judging';
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/basta/submit', { answers, seconds: taken, day: initial.today, variant: variant.id });
        if (ok && payload?.entry) {
            entry = /** @type {BastaEntryView} */ (payload.entry);
            board = Array.isArray(payload.board) ? /** @type {BastaBoardRow[]} */ (payload.board) : board;
            played = { ...played, [variant.id]: { score: entry.score } };
            stage = 'done';
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        const error = String(payload?.error ?? '');
        // The day turned, or this round is already in: the page as it loads now says the truth.
        if (error === 'day_ended' || error === 'already_played') {
            location.reload();
            return;
        }
        // A round the day will not take — the address's guest rounds are spent, Gulliver is resting, or the variant is not played — is not worth sending again: the sheet waits for Start.
        const spent = error === 'basta_limit' || error === 'ai_ceiling' || error === 'bad_variant';
        stage = spent ? 'ready' : 'closed';
        notice = ERROR_KEYS[error] ?? 'basta.referee_failed';
    }

    /** Stop the clock and send what was written. A sheet with nothing on it does not count as a round. */
    async function close() {
        if (stage !== 'playing') return;
        window.clearInterval(ticker);
        ticker = undefined;
        const used = Math.round((Date.now() - (deadline - initial.seconds * 1000)) / 1000);
        // A round takes at least a second on the page, however fast the sheet was filled.
        taken = Math.max(1, Math.min(initial.seconds, used));
        if (!Object.values(answers).some((word) => word.trim())) {
            stage = 'ready';
            notice = 'basta.blank_sheet';
            noticeIsNews = false;
            return;
        }
        await send();
    }

    /** Send the same sheet again, after Gulliver could not read it. */
    function retry() {
        if (stage !== 'closed') return;
        void send();
    }

    /** @param {SubmitEvent} event */
    function onSubmit(event) {
        event.preventDefault();
        void close();
    }

    /**
     * Enter moves to the next empty line; from the last one, or when every
     * line has an answer, it closes the round as the button does.
     * @param {KeyboardEvent} event
     * @param {number} index
     */
    function onKeydown(event, index) {
        if (event.key !== 'Enter') return;
        const next = SHEET.findIndex((line, i) => i > index && !answers[line.id].trim());
        const target = next === -1 ? index + 1 : next;
        if (target > LAST) return;
        event.preventDefault();
        const box = inputs[target];
        box?.focus();
        box?.select();
    }

    /** Spoiler-free share line: the variant, the letter, the score, and a square a line. */
    function buildShareResult() {
        const squares = (entry?.rows ?? [])
            .map((row) => (row.points >= BASTA.points.alone ? '🟩' : row.points > 0 ? '🟨' : '⬜'))
            .join('');
        return [
            `oulipo.party · Basta${classic ? '' : ` · ${$t(variant.name)}`} · ${entry?.date ?? initial.today}`,
            fill($t('basta.share_score'), { letter: entry?.letter ?? initial.letter, score: entry?.score ?? 0, total: MAX }),
            squares,
            `${location.origin}${HERE}`
        ].join('\n');
    }

    /** @param {string} text @param {string} copiedKey */
    async function deliverShare(text, copiedKey) {
        if (!entry) return;
        notice = '';
        noticeIsNews = false;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · Basta · ${entry.date}`, text });
                return;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
                // Native share unavailable in this context — fall through to clipboard.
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

    function onVisibility() {
        readClock();
    }

    // The clock is read again when the tab comes back. onMount and what it
    // returns run in the browser alone; onDestroy runs on the server too.
    onMount(() => {
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            window.clearInterval(ticker);
        };
    });
</script>

<svelte:head>
    <title>{title} — oulipo.party</title>
</svelte:head>

<div class="game-page basta-page">
    <GameCards active="basta" status={{ basta: bastaLine }} />

    <header class="head basta-head">
        <GameIcon icon="basta" size={64} />
        <div>
            <p class="paper-date basta-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.basta_title')}</h1>
            <p class="tagline">{$t('basta.tagline')}</p>
        </div>
    </header>

    <!-- The second wall: the variants of the game, this page's own lit. -->
    <BastaVariants active={variant.id} {played} />

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{$t(notice)}</p>
    {/if}

    {#if stage === 'done' && entry}
        <!-- ── The closed round: what stood, what the table wrote, the points ── -->
        <section class="glass-surface card basta-result" aria-label={$t('basta.total')}>
            <div class="basta-result-head">
                <span class="basta-tile" aria-hidden="true"><span>{entry.letter}</span></span>
                <div>
                    {#if !classic}
                        <p class="basta-variant-name">{$t(variant.name)}</p>
                    {/if}
                    <p class="basta-score">{fill($t('basta.total'), { score: entry.score, total: MAX })}</p>
                    <p class="basta-meta">
                        {#if entry.table <= 1}
                            {$t('basta.table_alone')}
                        {:else}
                            {fill($t(entry.table === 2 ? 'basta.table_one' : 'basta.table_many'), { n: entry.table - 1 })}
                        {/if}
                        {' · '}
                        {fill($t(entry.seconds === 1 ? 'basta.in_second' : 'basta.in_seconds'), { n: entry.seconds })}
                    </p>
                </div>
            </div>

            <ol class="basta-lines">
                {#each entry.rows as row, index (row.id)}
                    <li class:basta-stands={row.valid} class:basta-fails={!row.valid}>
                        <span class="basta-line-category">{$t(SHEET[index]?.label ?? '')}</span>
                        <span class="basta-line-word">{row.word || $t('basta.blank')}</span>
                        <span class="basta-line-said">
                            <b class="basta-chip" class:stands={row.valid} class:fails={!row.valid}>
                                {row.valid ? $t('basta.valid') : $t('basta.invalid')}
                            </b>
                            {#if row.fault === 'not_letter'}
                                <span>{fill($t('basta.fault_not_letter'), { letter: entry.letter })}</span>
                            {:else if row.fault === 'not_end'}
                                <span>{fill($t('basta.fault_not_end'), { letter: entry.letter })}</span>
                            {:else if row.fault === 'forbidden'}
                                <span>{fill($t('basta.fault_forbidden'), { letter: entry.forbidden.toUpperCase() })}</span>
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
                            {#if row.gulliver}
                                {fill($t('basta.gulliver_wrote'), { word: row.gulliver })}
                            {:else}
                                {$t('basta.gulliver_none')}
                            {/if}
                            {#if row.valid}
                                {' '}
                                {#if row.others === 0}
                                    {$t('basta.others_none')}
                                {:else}
                                    {fill($t(row.others === 1 ? 'basta.others_one' : 'basta.others_many'), { n: row.others })}
                                {/if}
                            {/if}
                        </span>
                        <b class="basta-line-points" class:alone={row.points >= BASTA.points.alone}>
                            {fill($t(row.points === 1 ? 'basta.points_one' : 'basta.points_many'), { n: row.points })}
                        </b>
                    </li>
                {/each}
            </ol>

            <div class="reveal-actions">
                <button type="button" class="btn-primary" onclick={shareResult}>{$t('smuggle.share_result')}</button>
            </div>
        </section>
    {:else}
        <!-- ── The sheet: waiting, or with the clock running ── -->
        <section class="paper-stage basta-stage" class:live={stage === 'playing'} bind:this={stageEl} aria-label={$t('basta.letter_label')}>
            <div class="basta-banner">
                <span class="basta-tile" aria-hidden="true"><span>{initial.letter}</span></span>
                <div class="basta-banner-text">
                    {#if stage === 'playing' && ruleLine}
                        <!-- While the clock runs, the rule stands where the letter's name was: the tile says the letter. -->
                        <h2 class="basta-rule-title">{ruleLine}</h2>
                    {:else}
                        <h2>{$t('basta.letter_label')}</h2>
                    {/if}
                    {#if stage === 'playing'}
                        <p class="basta-clock" class:low={left <= 10} role="timer" aria-live="off">
                            {fill($t(left === 1 ? 'basta.clock_label_one' : 'basta.clock_label'), { n: left })}
                        </p>
                    {:else if stage === 'closed'}
                        <p class="basta-rule-line">{$t('basta.retry_line')}</p>
                    {:else if stage !== 'judging'}
                        <p class="basta-rule-line">{fill($t(LAST === 2 ? 'basta.ready_line_three' : 'basta.ready_line'), { seconds: initial.seconds })}</p>
                        {#if ruleLine}
                            <p class="basta-rule-line">{ruleLine}</p>
                        {/if}
                    {/if}
                </div>
            </div>

            <form class="basta-sheet" onsubmit={onSubmit}>
                {#each SHEET as line, index (line.id)}
                    {@const word = answers[line.id] ?? ''}
                    {@const hint = hintOf(word, live[index]?.fault ?? '')}
                    <label class="basta-line" class:off={hint !== ''}>
                        <span class="basta-letter" aria-hidden="true">{index + 1}</span>
                        <span class="basta-category">{$t(line.label)}</span>
                        <input
                            bind:this={inputs[index]}
                            bind:value={answers[line.id]}
                            type="text"
                            class="basta-input"
                            class:off={hint !== ''}
                            placeholder={variant.rule === 'end' ? `…${initial.letter}` : `${initial.letter}…`}
                            maxlength={BASTA.maxChars}
                            autocomplete="off"
                            autocorrect="off"
                            autocapitalize="off"
                            spellcheck="false"
                            enterkeyhint={index === LAST ? 'done' : 'next'}
                            disabled={stage !== 'playing'}
                            aria-label={$t(line.label)}
                            onkeydown={(event) => onKeydown(event, index)}
                        />
                        {#if hint}
                            <small class="basta-hint">{hint}</small>
                        {/if}
                    </label>
                {/each}
                {#if stage === 'playing'}
                    <button type="submit" class="btn-primary basta-stop">{$t('basta.stop')}</button>
                {/if}
            </form>

            {#if stage === 'ready'}
                <button type="button" class="btn-primary" onclick={start}>{$t('basta.start')}</button>
            {:else if stage === 'closed'}
                <button type="button" class="btn-primary" onclick={retry}>{$t('basta.try_again')}</button>
            {:else if stage === 'judging'}
                <p class="basta-waiting" aria-live="polite">{$t('basta.judging')}</p>
            {/if}
        </section>
    {/if}

    {#if entry && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('basta.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}

    <section class="glass-surface card board-card">
        <h2><GameIcon icon="board" size={32} />{$t('duel.board_title')}</h2>
        <p class="note">{classic ? $t('basta.board_note') : fill($t('basta.board_note_variant'), { variant: $t(variant.name) })}</p>
        {#if board.length === 0}
            <p class="note">{$t('basta.board_empty')}</p>
        {:else}
            <ol class="board by-basta">
                {#each board as row, idx (row.id)}
                    <li class:mine={row.mine}>
                        <span class="rank">{idx + 1}</span>
                        <span class="name">
                            {row.name}
                            {#if row.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                        </span>
                        <span class="smuggle-standing">
                            <b class:ahead={row.score >= MAX}>{row.score}/{MAX}</b>
                            <small>{fill($t('basta.seconds_short'), { n: row.seconds })}</small>
                        </span>
                    </li>
                {/each}
            </ol>
        {/if}
    </section>
</div>
