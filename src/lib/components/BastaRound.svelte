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

     The sheet itself — its lines, what the code says of an answer while
     it is typed, and the button that stops the clock — is BastaSheet.svelte,
     which a room's round writes on too. The door of the rooms, BastaRoomDoor.svelte, stands in the
     header: a touch starts a room, a code joins one.

     The page (/basta/[[variante]]) begins this round again for every
     variant, language and day: the loader's answer is read once, below, and a
     round that went on living from one variant to the next went on showing
     the first one.

     Since 2026-12-16, while few people play, a player who closed the day's
     round can ask for another («Jugar otra vez»): another letter, drawn for
     them, with a sheet of Gulliver's written for it. It is kept and scores
     nothing — the day's board, card and copied line count the first round
     alone — and Gulliver sits at its table alone.

     The letter waits behind a question mark until Start is pressed — since
     2026-12-26, at the user's word, so that nobody thinks of words before the
     clock runs — and Start stands on the line of the letter, to its right. -->
<script>
    import { onMount, tick } from 'svelte';
    import { page } from '$app/state';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import BastaSheet from '#lib/components/BastaSheet.svelte';
    import BastaVariants from '#lib/components/BastaVariants.svelte';
    import BastaRoomDoor from '#lib/components/BastaRoomDoor.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { ring } from '#lib/sound.js';
    import { sheetOpened } from '#lib/announce.js';
    import { BASTA, fullSheet, keyOf, linesOf, namedVariant } from '#lib/oulipo/basta-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').BastaEntryView} BastaEntryView */
    /** @typedef {import('#lib/oulipo/types.js').BastaBoardRow} BastaBoardRow */
    /** @typedef {import('#lib/oulipo/types.js').BastaRoomRow} BastaRoomRow */
    /** @typedef {{ [variant: string]: { score: number } }} Played */
    /** @typedef {import('#lib/oulipo/types.js').BastaReplayRound} BastaReplayRound */

    /** The loader's answer: one variant, one language, one day. */
    let { data } = $props();

    /** Reached from a room the player has just left: the page says so, and the door in the header no longer holds that room. */
    const justLeft = $derived(page.state?.left === true);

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
        played: /** @type {Played} */ (data.played ?? {}),
        rooms: /** @type {BastaRoomRow[]} */ (data.rooms ?? [])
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
    /** The index of the last line of the sheet. */
    const LAST = SHEET.length - 1;

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        answers_missing: 'basta.blank_sheet',
        bad_variant: 'basta.bad_variant',
        basta_limit: 'basta.limit_reached',
        again_limit: 'basta.again_limit',
        no_round: 'basta.referee_failed',
        referee_failed: 'basta.referee_failed',
        sheet_failed: 'basta.sheet_failed',
        no_engine: 'basta.sheet_failed',
        already_played: classic ? 'basta.already_played' : 'basta.already_played_variant',
        day_ended: 'basta.day_ended'
    };

    /** The closed round on the page: the day's, or one played again. */
    let entry = $state(initial.entry);
    let board = $state(initial.board);
    /** What was closed today in each variant, for the wall. */
    let played = $state(initial.played);
    /** The day's own round, once closed: a round played again comes back to it. */
    let dayEntry = $state(initial.entry);
    /** The round played again under way, from its letter; null on the day's round. @type {BastaReplayRound | null} */
    let again = $state(null);
    /** The letter of the round on the page, and the one it may not hold: the day's, or one played again. */
    let letter = $state(initial.letter);
    let forbidden = $state(initial.forbidden);
    /** True once the letter has been shown: it waits behind a question mark until Start is pressed, and stays shown for a sheet that comes back empty. */
    let shown = $state(false);
    /** The letter a round here may not hold, as it is said: a capital. Empty where any letter may be held. */
    const HELD = $derived(forbidden.toUpperCase());
    /** True while another round is asked for: its letter is drawn and Gulliver writes a sheet for it. */
    let busy = $state(false);

    /**
     * Where the round stands. `ready`: the sheet waits for Start. `playing`:
     * the clock runs. `judging`: the clock has stopped and the sheet is with
     * Gulliver. `closed`: he could not read it, and it can be sent again.
     * `done`: the result is here.
     * @type {'ready' | 'playing' | 'judging' | 'closed' | 'done'}
     */
    let stage = $state(initial.entry ? 'done' : 'ready');

    /** The sheet as it was closed, to send it again should Gulliver fail to read it. */
    let written = $state(/** @type {Record<string, string>} */ ({}));
    /** The sheet on the page, to put the cursor on its first line when the clock starts. @type {BastaSheet | undefined} */
    let sheet = $state();
    /** Whole seconds left, for the eye. */
    let left = $state(initial.seconds);
    /** When the round ends, counted from the epoch. The clock is read from it rather than counted, so a tab left in the background gives back no time. */
    let deadline = 0;
    /** How long the player took, once the clock has stopped. */
    let taken = $state(0);
    /** @type {number | undefined} */
    let ticker;
    /** True once the clock has rung that it ran out, so that it rings once. */
    let rangOut = false;
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The sheet with its letter and its clock, to bring to the top of the screen when a round starts. @type {HTMLElement | undefined} */
    let stageEl = $state();

    /** The page's title: the game's name, and before it the variant's where there is one. */
    const title = $derived(classic ? $t('hub.basta_title') : `${$t(variant.name)} · ${$t('hub.basta_title')}`);

    /** What the variant asks of every answer, with the day's letter in it once it is shown and a question mark until then. The classic says it in its lines and in its help. */
    const ruleLine = $derived(classic ? '' : fill($t(`basta.rule_${keyOf(variant.id)}`), { letter: shown ? letter : '?', forbidden: HELD }));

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
        if (remaining > 0) return;
        if (!rangOut) {
            rangOut = true;
            ring('end');
        }
        sheet?.shut();
    }

    function start() {
        taken = 0;
        notice = '';
        noticeIsNews = false;
        left = initial.seconds;
        deadline = Date.now() + initial.seconds * 1000;
        rangOut = false;
        shown = true;
        stage = 'playing';
        window.clearInterval(ticker);
        ticker = window.setInterval(readClock, 200);
        ring('open');
        sheetOpened();
        void sheet?.begin();
        tick().then(() => {
            // Where the sheet does not fit on one screen — a phone, with its keyboard — the letter and the clock go to the top of it.
            const box = stageEl?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > window.innerHeight)) stageEl?.scrollIntoView({ block: 'start' });
        });
    }

    /** Send the closed sheet to Gulliver. @param {Record<string, string>} sent */
    async function send(sent) {
        stage = 'judging';
        notice = '';
        noticeIsNews = false;
        // A round played again is told by its number.
        const { ok, payload } = await post('/api/basta/submit', { answers: sent, seconds: taken, day: initial.today, variant: variant.id, replay: again?.replay ?? 0 });
        if (ok && payload?.entry) {
            entry = /** @type {BastaEntryView} */ (payload.entry);
            if (again) {
                // Kept, scoring nothing: the day's board, the wall and the day's round stand as they were.
                again = null;
            } else {
                board = Array.isArray(payload.board) ? /** @type {BastaBoardRow[]} */ (payload.board) : board;
                played = { ...played, [variant.id]: { score: entry.score } };
                dayEntry = entry;
            }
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
        // A round played again that is no longer there — it went with the account it was asked on — leaves the page on the day's own.
        if (error === 'no_round' && again) {
            backToDay();
            notice = ERROR_KEYS[error] ?? 'basta.referee_failed';
            return;
        }
        // A round the day will not take — the address's guest rounds are spent, Gulliver is resting, or the variant is not played — is not worth sending again: the sheet waits for Start.
        const spent = error === 'basta_limit' || error === 'ai_ceiling' || error === 'bad_variant';
        stage = spent ? 'ready' : 'closed';
        notice = ERROR_KEYS[error] ?? 'basta.referee_failed';
    }

    /**
     * Stop the clock and send what was written. A sheet with nothing on it
     * does not count as a round.
     * @param {Record<string, string>} sent
     */
    async function close(sent) {
        if (stage !== 'playing') return;
        window.clearInterval(ticker);
        ticker = undefined;
        const used = Math.round((Date.now() - (deadline - initial.seconds * 1000)) / 1000);
        // A round takes at least a second on the page, however fast the sheet was filled.
        taken = Math.max(1, Math.min(initial.seconds, used));
        if (!Object.values(sent).some((word) => word.trim())) {
            stage = 'ready';
            notice = 'basta.blank_sheet';
            noticeIsNews = false;
            return;
        }
        written = sent;
        await send(sent);
    }

    /**
     * Ask for another round: another letter, and a sheet of Gulliver's written
     * for it. The sheet then waits for Start, under that letter. Kept, and
     * scoring nothing.
     */
    async function playAgain() {
        if (busy) return;
        busy = true;
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/basta/again', { day: initial.today, variant: variant.id });
        busy = false;
        if (ok && payload && typeof payload.letter === 'string' && typeof payload.replay === 'number') {
            again = /** @type {BastaReplayRound} */ (payload);
            letter = payload.letter;
            forbidden = String(payload.forbidden ?? '');
            shown = false;
            entry = null;
            taken = 0;
            left = Number(payload.seconds) || initial.seconds;
            stage = 'ready';
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'basta.sheet_failed';
        }
    }

    /** Back from a round played again to the day's own: its result, its sharing and the board. */
    function backToDay() {
        if (!dayEntry) return;
        again = null;
        letter = initial.letter;
        forbidden = initial.forbidden;
        entry = dayEntry;
        left = initial.seconds;
        notice = '';
        stage = 'done';
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /** Send the same sheet again, after Gulliver could not read it. */
    function retry() {
        if (stage !== 'closed') return;
        void send(written);
    }

    /** Spoiler-free share line: the variant, the letter, the score, and a square a line. */
    function buildShareResult() {
        const squares = (entry?.rows ?? [])
            .map((row) => (row.points >= BASTA.points.alone ? '🟩' : row.points > 0 ? '🟨' : '⬜'))
            .join('');
        return [
            `oulipo.party · ${$t('hub.basta_title')}${classic ? '' : ` · ${$t(variant.name)}`} · ${entry?.date ?? initial.today}`,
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
                await navigator.share({ title: `oulipo.party · ${$t('hub.basta_title')} · ${entry.date}`, text });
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
    <GameBar game="basta" />

    <header class="head basta-head">
        <GameIcon icon="basta" size={64} />
        <div>
            <p class="paper-date basta-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.basta_title')}</h1>
            <p class="tagline">{$t('basta.tagline')}</p>
        </div>
        <!-- The door to the rooms: a touch starts one, a code joins one, and the rooms this player is in are the way back. -->
        <BastaRoomDoor rooms={initial.rooms} news={justLeft ? 'siege.left' : ''} />
    </header>

    <!-- The second wall: the variants of the game, this page's own lit. -->
    <BastaVariants active={variant.id} {played} />

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{$t(notice)}</p>
    {/if}

    {#if stage === 'done' && entry}
        <!-- ── The closed round: what stood, what the table wrote, the points ── -->
        <section class="glass-surface card basta-result" aria-label={$t('basta.total')} data-win="false">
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

            {#if entry.replay}
                <p class="basta-rule-line">{fill($t('basta.again_line'), { n: entry.replay })}</p>
            {/if}
            <div class="reveal-actions">
                {#if entry.replay}
                    <!-- A round played again: kept, scoring nothing. The day's is the one shared. -->
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={busy}>{busy ? $t('basta.again_preparing') : $t('basta.again')}</button>
                    <button type="button" class="btn-secondary" onclick={backToDay}>{$t('basta.back_to_day')}</button>
                {:else}
                    <!-- The day's round is closed: another can be asked for, kept and not scoring. -->
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={busy}>{busy ? $t('basta.again_preparing') : $t('basta.again')}</button>
                    <button type="button" class="btn-secondary" onclick={shareResult}>{$t('smuggle.share_result')}</button>
                    <ShareDiscord game="basta" variant={variant.id} small={false} />
                {/if}
            </div>
        </section>
    {:else}
        <!-- ── The sheet: waiting, or with the clock running ── -->
        <section class="paper-stage basta-stage" class:live={stage === 'playing'} bind:this={stageEl} aria-label={again ? $t('basta.room_letter_label') : $t('basta.letter_label')}>
            {#if again}
                <p class="basta-rule-line basta-again">{fill($t('basta.again_line'), { n: again.replay })}</p>
            {/if}
            <div class="basta-banner">
                <span class="basta-tile" class:hidden={!shown} class:reveal={shown} aria-hidden="true"><span>{shown ? letter : '?'}</span></span>
                <div class="basta-banner-text">
                    <div class="basta-banner-top">
                        {#if stage === 'playing' && ruleLine}
                            <!-- While the clock runs, the rule stands where the letter's name was: the tile says the letter. -->
                            <h2 class="basta-rule-title">{ruleLine}</h2>
                        {:else}
                            <h2>{again ? $t('basta.room_letter_label') : $t('basta.letter_label')}</h2>
                        {/if}
                        {#if stage === 'ready'}
                            <!-- Start stands on the line of the letter, to its right: the letter is shown when it is pressed, and the clock runs from then. -->
                            <button type="button" class="btn-primary basta-start" onclick={start}>{$t('basta.start')}</button>
                        {/if}
                    </div>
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

            <BastaSheet bind:this={sheet} {variant} letter={shown ? letter : ''} {forbidden} disabled={stage !== 'playing'} onclose={close} />

            {#if stage === 'closed'}
                <button type="button" class="btn-primary" onclick={retry}>{$t('basta.try_again')}</button>
            {:else if stage === 'judging'}
                <p class="basta-waiting" aria-live="polite">{$t('basta.judging')}</p>
            {/if}
        </section>
    {/if}

    <!-- A round played again scores nothing: the nudge waits for the day's result. -->
    {#if entry && !data.signedIn && !entry.replay}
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
