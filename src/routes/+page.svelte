<!-- src/routes/+page.svelte
     Writing-first landing page powered by Smuggle: the game's name is written
     by hand above the page while today's stimulus inks onto it in large
     editorial serif ending in an ellipsis, five target words sit quietly below
     it and light up green live as you weave them into an open paper-like
     editor, and Gulliver reads your finished piece blind to spot which words
     were planted. The other games sit as cards across the top of the page.
     Once the day's page is handed in, another can be asked for: written for
     the player alone, kept and not scoring — the day's board, card and copied
     line count the first page alone. -->
<script>
    import { onMount, tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import ClockMark from '#lib/components/ClockMark.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import InkText from '#lib/components/InkText.svelte';
    import InkHand from '#lib/components/InkHand.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import SmugglePiece from '#lib/components/SmugglePiece.svelte';
    import WritingClock from '#lib/components/WritingClock.svelte';
    import { clockReadout } from '#lib/oulipo/clock-rules.js';
    import { post } from '#lib/api.js';
    import { IMPORT_TYPES, readPieceFile } from '#lib/import-text.js';
    import { archOfInk } from '#lib/oulipo/arch.js';
    import {
        SMUGGLE,
        checkSubmission,
        gulliverPieceSegments,
        smuggleSegments
    } from '#lib/oulipo/smuggle-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').SmuggleDayView} SmuggleDayView */
    /** @typedef {import('#lib/oulipo/types.js').SmuggleEntryView} SmuggleEntryView */
    /** @typedef {import('#lib/oulipo/types.js').SmuggleBoardRow} SmuggleBoardRow */
    /** @typedef {import('#lib/oulipo/types.js').SmuggleReplayPage} SmuggleReplayPage */

    let { data } = $props();

    // Reading the loader snapshot once to seed client state.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        today: data.today,
        smuggle: /** @type {SmuggleDayView | null} */ (data.smuggle ?? null),
        entry: /** @type {SmuggleEntryView | null} */ (data.entry ?? null),
        board: /** @type {SmuggleBoardRow[]} */ (data.board ?? [])
    };

    const lang = initial.locale;
    const LOGIN = '/sign-in?redirect=%2F';
    const SIGNUP = '/sign-up?redirect=%2F';

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        story_missing: 'smuggle.too_short',
        story_too_short: 'smuggle.too_short',
        story_too_long: 'smuggle.too_long',
        words_missing: 'smuggle.words_missing',
        already_submitted: 'smuggle.already_submitted',
        again_limit: 'smuggle.again_limit',
        no_page: 'smuggle.submit_failed',
        prompt_failed: 'smuggle.prepare_failed',
        draft_failed: 'smuggle.prepare_failed',
        no_engine: 'smuggle.prepare_failed',
        detective_failed: 'smuggle.submit_failed'
    };

    /** The page being written: the day's, or one played again. */
    let day = $state(initial.smuggle);
    /** What the reveal shows: the day's piece, or one played again. */
    let entry = $state(initial.entry);
    /** The day's own page, as it was loaded or written: a page played again comes back to it. @type {SmuggleDayView | null} */
    let firstPage = $state(initial.smuggle);
    /** The day's own piece, once handed in: a page played again comes back to it. @type {SmuggleEntryView | null} */
    let firstEntry = $state(initial.entry);
    /** The page played again under way; null on the day's page. @type {SmuggleReplayPage | null} */
    let again = $state(null);

    /** What is going on in each game today; empty where nothing is. */
    const lines = $derived({
        smuggle: firstEntry ? $t('hub.smuggle_done') : '',
        duel: data.duel?.decided
            ? fill($t(data.duel.winner === 'you' ? 'hub.duel_verdict_you' : 'hub.duel_verdict_him'), {
                  mine: data.duel.mine,
                  his: data.duel.his
              })
            : data.duel
              ? fill($t('hub.duel_ongoing'), { mine: data.duel.mine, his: data.duel.his })
              : '',
        siege: data.siege && data.siege.open > 0 ? fill($t('hub.siege_open'), { n: data.siege.open }) : '',
        sneak:
            data.sneak && data.sneak.waiting > 0
                ? fill($t('hub.sneak_waiting'), { n: data.sneak.waiting })
                : data.sneak && data.sneak.open > 0
                  ? fill($t('hub.sneak_open'), { n: data.sneak.open })
                  : '',
        vanish:
            data.vanish && data.vanish.cleared >= data.vanish.total
                ? $t('hub.vanish_done')
                : data.vanish && data.vanish.cleared > 0
                  ? fill($t('hub.vanish_progress'), { n: data.vanish.cleared, total: data.vanish.total })
                  : '',
        basta: data.basta ? fill($t('hub.basta_done'), { played: data.basta.played, total: data.basta.total }) : '',
        snowball:
            data.snowball && data.snowball.medals >= data.snowball.total
                ? $t('hub.snowball_done')
                : data.snowball && data.snowball.medals > 0
                  ? fill($t('hub.snowball_progress'), { n: data.snowball.medals, total: data.snowball.total })
                  : '',
        miroir:
            data.miroir && data.miroir.played >= data.miroir.total
                ? $t('hub.miroir_done')
                : data.miroir && data.miroir.played > 0
                  ? fill($t('hub.miroir_progress'), { n: data.miroir.played, total: data.miroir.total })
                  : '',
        ruleta:
            data.ruleta && data.ruleta.medal >= 3
                ? $t('hub.ruleta_gold')
                : data.ruleta && data.ruleta.medal === 2
                  ? $t('hub.ruleta_silver')
                  : data.ruleta && data.ruleta.medal === 1
                    ? $t('hub.ruleta_bronze')
                    : data.ruleta
                      ? $t('hub.ruleta_none')
                      : ''
    });

    /** The page, over which the arch of ink is drawn. @type {HTMLElement | null} */
    let stage = $state(null);
    /**
     * How much ink the arch carries along its length, measured from the last
     * mark of the stimulus to the card: a spark where it leaves the text, a
     * faint trail across the lines, and a full stroke in the open. A bow has
     * no open margin to run in: it crosses the lines all the way, and a trail
     * as faint as that would vanish before it had shown its curve. So its
     * trail keeps ink in proportion to how much of the shape is the bow.
     * @param {number} bow
     * @returns {{ at: number, opacity: number }[]}
     */
    function inkFade(bow) {
        return [
            { at: 0, opacity: 0.6 },
            { at: 0.06, opacity: 0.12 + 0.18 * bow },
            { at: 0.4, opacity: 0.08 + 0.34 * bow },
            { at: 0.9, opacity: 0.9 },
            { at: 1, opacity: 0.94 }
        ];
    }
    /** The same fade for the ink and for its light. @type {{ id: string, tone: string }[]} */
    const GRADS = [
        { id: 'smuggle-ink', tone: 'grad-ink' },
        { id: 'smuggle-glow', tone: 'grad-glow' }
    ];
    /**
     * The arch of ink, once the name is written and the stimulus has finished
     * inking: where it goes and how much ink it carries, in the page's own
     * measures. Null when none is drawn.
     * @type {{
     *   d: string,
     *   w: number,
     *   h: number,
     *   from: [number, number],
     *   to: [number, number],
     *   fade: { at: number, opacity: number }[]
     * } | null}
     */
    let swoosh = $state(null);
    /** True once the ink has landed in the page's own card. */
    let landed = $state(false);
    /** True once the game's name has been written on this visit to the page. */
    let nameSeen = $state(false);

    /**
     * Once the game's name is written and the stimulus has finished inking,
     * the ink leaves the last stroke of the name and goes up into the card
     * of the game being played: along under the cards and into the card from
     * below. It never crosses the prompt. The shape is worked out in
     * `archOfInk`; this only measures the page.
     */
    function inkLanded() {
        const card = stage?.querySelector('.quiet-game.active');
        const hand = stage?.querySelector('.paper-hand .hand');
        if (!stage || !card || !hand) return;
        const box = stage.getBoundingClientRect();
        const from = hand.getBoundingClientRect();
        const to = card.getBoundingClientRect();
        const w = box.width;
        const h = box.height;
        // The end of the last stroke: just inside the right edge of the
        // written name, at the height of its small letters.
        const sx = from.right - box.left - from.width * 0.04;
        const sy = from.top - box.top + from.height * 0.58;
        const arch = archOfInk({
            mark: [sx, sy],
            card: { left: to.left - box.left, width: to.width, bottom: to.bottom - box.top },
            stageWidth: w,
            // How much of the window lies free to each side of the mark, short
            // of a 24 px margin: a bow opens into it.
            room: {
                left: box.left + sx - 24,
                right: document.documentElement.clientWidth - (box.left + sx) - 24
            }
        });
        swoosh = { d: arch.d, w, h, from: [sx, sy], to: arch.lands, fade: inkFade(arch.bow) };
        landed = false;
    }

    // The name has been written on this visit to the page: the writing stage
    // then shows it as it stands instead of writing it a second time.
    function nameWritten() {
        nameSeen = true;
        inkLanded();
    }

    // The arch draws itself once, lands, and fades.
    $effect(() => {
        if (!swoosh || !stage) return;
        const svg = stage.querySelector('.ink-swoosh');
        if (!svg) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            landed = true;
            swoosh = null;
            return;
        }
        const paths = [...svg.querySelectorAll('path')];
        const draw = paths.map((path) => path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 780, easing: 'cubic-bezier(0.55, 0.06, 0.35, 1)', fill: 'forwards' }));
        const glow = svg.querySelector('.glow')?.animate([{ opacity: 0 }, { opacity: 0.5 }], { duration: 520, fill: 'forwards' });
        const fade = paths.map((path) => path.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 560, delay: 960, easing: 'ease-out', fill: 'forwards' }));
        const land = window.setTimeout(() => (landed = true), 720);
        const gone = window.setTimeout(() => (swoosh = null), 1560);
        return () => {
            for (const animation of [...draw, ...fade]) animation.cancel();
            glow?.cancel();
            window.clearTimeout(land);
            window.clearTimeout(gone);
        };
    });
    let board = $state(initial.board);

    const storageKey = $derived(`oulipo.party:smuggle:${lang}:${day?.date ?? initial.today}`);

    let story = $state('');
    let live = $state(false);
    let busy = $state(/** @type {'' | 'prepare' | 'submit'} */ (''));
    let importing = $state(false);
    let dragging = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The round under the clock (src/lib/components/WritingClock.svelte), and the sheet held by it: the count before it opens, and after the clock has run out. */
    let clockOn = $state(false);
    let clockHeld = $state(false);
    /** The sheet the clock's count is laid over. @type {HTMLDivElement | null} */
    let sheet = $state(null);

    /** @type {HTMLTextAreaElement | null} */
    let editor = $state(null);
    /** @type {HTMLInputElement | null} */
    let fileInput = $state(null);

    /** Strip a trailing full stop so the ink-revealed prompt flows naturally into "…". @param {string} text */
    function leadPrompt(text) {
        return text.trim().replace(/\.\s*$/, '');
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

    /** Live word count and 5-word completion status as the writer types. */
    const check = $derived(checkSubmission(story, day?.words ?? [], lang));
    const missingCount = $derived(check.missing.length);

    /** Segments for the annotated reveal and Gulliver's hidden piece drawer. */
    const resultSegments = $derived(
        entry ? smuggleSegments(entry.story, entry.smuggledWords, entry.spotted, entry.decoys, lang) : []
    );
    const gulliverSegments = $derived(
        entry ? gulliverPieceSegments(entry.gulliverPiece, entry.words, lang) : []
    );

    /** Formatted error/info line. @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            min: SMUGGLE.minWords,
            max: SMUGGLE.maxWords,
            n: key === 'smuggle.again_limit' ? SMUGGLE.replaysPerDay : missingCount
        });
    }

    /** Auto-grow the open-page editor cleanly with every keystroke. */
    function resizeEditor() {
        if (!editor) return;
        editor.style.height = 'auto';
        editor.style.height = `${Math.max(editor.scrollHeight, 170)}px`;
    }

    $effect(() => {
        void story;
        tick().then(resizeEditor);
    });

    // Save draft locally once hydrated so a refresh or sign-in redirect never loses prose.
    $effect(() => {
        if (!live || entry) return;
        const key = storageKey;
        const text = story;
        try {
            if (text) window.localStorage.setItem(key, text);
            else window.localStorage.removeItem(key);
        } catch {
            // Storage unavailable — continue without local persistence.
        }
    });

    async function prepare() {
        busy = 'prepare';
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/smuggle/prepare', {});
        busy = '';
        if (ok && payload?.prompt && Array.isArray(payload.words)) {
            day = /** @type {SmuggleDayView} */ (payload);
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'smuggle.prepare_failed';
        }
    }

    /** What became of a piece the clock sent: sent; nothing to send; there, but not a piece's length; refused, which the line below says. @typedef {'sent' | 'nothing' | 'length' | 'error'} Outcome */

    /**
     * Send the piece. Under the clock (`timed`) the five words are not
     * required: the server keeps the clock, and gives way only to a round it
     * has one open for.
     * @param {boolean} [timed]
     * @returns {Promise<Outcome>}
     */
    async function submit(timed = false) {
        const text = story.trim();
        if (!day || busy) return 'error';
        if (timed) {
            if (!text) return 'nothing';
            if (!check.fits) return 'length';
        } else if (!check.ready) {
            return 'error';
        }
        notice = '';
        noticeIsNews = false;
        busy = 'submit';
        // A page played again is told by its number.
        const { ok, payload } = await post('/api/smuggle/submit', { story: text, timed, replay: again?.replay ?? 0 });
        busy = '';
        if (ok && payload?.entry) {
            entry = /** @type {SmuggleEntryView} */ (payload.entry);
            if (again) {
                // Kept, scoring nothing: the day's board and its piece stand as they were.
                again = null;
                day = firstPage;
            } else {
                firstEntry = entry;
                board = Array.isArray(payload.board) ? payload.board : board;
            }
            try {
                window.localStorage.removeItem(storageKey);
            } catch {}
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return 'sent';
        }
        notice = ERROR_KEYS[payload?.error] ?? 'smuggle.submit_failed';
        return 'error';
    }

    /** The clock ran out: send what there is, as it stands. */
    function sendUnderClock() {
        return submit(true);
    }

    /** @param {SmuggleEntryView} item */
    function scoreLine(item) {
        // A dealt word the piece does not hold is an empty square: neither caught nor smuggled.
        const squares = item.words.map((w) => (item.spotted.includes(w) ? '🟥' : item.absent.includes(w) ? '⬜' : '🟩')).join('');
        return `${squares} ${fill($t('smuggle.share_score'), { n: item.smuggled, total: SMUGGLE.wordCount })}`;
    }

    /**
     * Send `text` through the device's native share sheet when available,
     * falling back cleanly to clipboard copy on desktop browsers.
     * @param {string} text
     * @param {string} copiedKey
     */
    async function deliverShare(text, copiedKey) {
        if (!entry) return;
        notice = '';
        noticeIsNews = false;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · ${entry.date}`, text });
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
        if (!entry) return;
        const lines = [`oulipo.party · ${entry.date}`, scoreLine(entry)];
        if (entry.decoys.length > 0) {
            lines.push(fill($t('smuggle.share_decoy'), { word: entry.decoys[0] }));
        }
        lines.push(location.origin);
        return deliverShare(lines.join('\n'), 'duel.copied');
    }

    function sharePiece() {
        if (!entry) return;
        const blocks = [
            `${leadPrompt(entry.prompt)}…`,
            entry.story.trim(),
            `${scoreLine(entry)}\n${location.origin}`
        ];
        return deliverShare(blocks.join('\n\n'), 'smuggle.piece_copied');
    }

    /**
     * Ask for another page, written for this player alone: its opening line
     * inks in over a blank sheet. Kept, and scoring nothing.
     */
    async function playAgain() {
        if (busy) return;
        busy = 'prepare';
        notice = '';
        noticeIsNews = false;
        const { ok, payload } = await post('/api/smuggle/again', {});
        busy = '';
        if (ok && payload?.prompt && Array.isArray(payload.words) && typeof payload.replay === 'number') {
            again = /** @type {SmuggleReplayPage} */ (payload);
            day = /** @type {SmuggleDayView} */ (payload);
            entry = null;
            story = '';
            // The name stands as written, and no arch of ink is drawn this time.
            nameSeen = true;
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'smuggle.prepare_failed';
        }
    }

    /** Back from a page played again to the day's own: its reveal, its sharing and the board. */
    function backToDay() {
        if (!firstEntry) return;
        again = null;
        day = firstPage;
        entry = firstEntry;
        notice = '';
        noticeIsNews = false;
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
            story = whole.slice(0, SMUGGLE.maxChars);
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
        // The clock holds the sheet: nothing leaves it.
        if (clockHeld) return;
        if (window.confirm($t('duel.clear_story_confirm'))) {
            story = '';
            notice = '';
        }
    }

    onMount(() => {
        if (!entry) {
            try {
                const kept = window.localStorage.getItem(storageKey);
                if (kept) story = kept;
            } catch {}
        }
        tick().then(() => {
            live = true;
            resizeEditor();
        });
        if (!day && !entry) prepare();
    });
</script>

<svelte:head>
    <title>oulipo.party — {$t('smuggle.title')}</title>
</svelte:head>

<div class="front-stage" bind:this={stage}>
    <GameCards active="smuggle" status={lines} landing={landed} />

    {#if swoosh}
        <svg class="ink-swoosh" viewBox="0 0 {swoosh.w} {swoosh.h}" preserveAspectRatio="xMinYMin meet" aria-hidden="true">
            <defs>
                {#each GRADS as grad (grad.id)}
                    <linearGradient
                        id={grad.id}
                        class={grad.tone}
                        gradientUnits="userSpaceOnUse"
                        x1={swoosh.from[0]}
                        y1={swoosh.from[1]}
                        x2={swoosh.to[0]}
                        y2={swoosh.to[1]}
                    >
                        {#each swoosh.fade as stop (stop.at)}
                            <stop offset={stop.at} stop-color="currentColor" stop-opacity={stop.opacity} />
                        {/each}
                    </linearGradient>
                {/each}
            </defs>
            <path class="glow" d={swoosh.d} pathLength="1" stroke="url(#smuggle-glow)" />
            <path class="ink" d={swoosh.d} pathLength="1" stroke="url(#smuggle-ink)" />
        </svg>
    {/if}
    {#if entry}
        <!-- ── Reveal stage: today's Smuggle is scored ── -->
        <section class="smuggle-reveal" data-win={entry.smuggled === SMUGGLE.wordCount ? 'true' : 'false'}>
            <InkHand text="Smuggle" tag="p" write={false} />

            <p class="paper-date">{formatDay(entry.date)}</p>

            <header class="reveal-hero">
                <h1 class:clean={entry.smuggled === SMUGGLE.wordCount}>
                    {#if entry.smuggled === SMUGGLE.wordCount}
                        {fill($t('smuggle.verdict_sweep'), { n: entry.smuggled, total: SMUGGLE.wordCount })}
                    {:else if entry.smuggled === 0}
                        {#if entry.absent.length > 0}
                            {$t('smuggle.verdict_zero')}
                        {:else}
                            {fill($t('smuggle.verdict_none'), { total: SMUGGLE.wordCount })}
                        {/if}
                    {:else}
                        {fill($t('smuggle.verdict_some'), { n: entry.smuggled, total: SMUGGLE.wordCount })}
                    {/if}
                </h1>
                <ul class="reveal-words" aria-label={$t('smuggle.words_label')}>
                    {#each entry.words as word (word)}
                        {@const caught = entry.spotted.includes(word)}
                        {@const gone = entry.absent.includes(word)}
                        <li class="word-pill" class:caught class:smuggled={!caught && !gone} class:absent={gone}>
                            <span class="pill-mark" aria-hidden="true">{caught ? '✗' : gone ? '–' : '✓'}</span>
                            {word}
                        </li>
                    {/each}
                </ul>
            </header>

            {#if entry.note}
                <blockquote class="gulliver-note">
                    <p>“{entry.note}”</p>
                    <footer>— Gulliver</footer>
                </blockquote>
            {/if}

            <div class="glass-surface reveal-card">
                <p class="reveal-prompt">{entry.prompt}</p>
                <SmugglePiece segments={resultSegments} />

                <ul class="smuggle-legend" aria-label={$t('smuggle.legend_label')}>
                    <li><span class="swatch sm-smuggled"></span>{$t('smuggle.legend_smuggled')}</li>
                    <li><span class="swatch sm-caught"></span>{$t('smuggle.legend_caught')}</li>
                    <li><span class="swatch sm-decoy"></span>{$t('smuggle.legend_decoy')}</li>
                    {#if entry.absent.length > 0}<li><span class="swatch sm-absent"></span>{$t('smuggle.legend_absent')}</li>{/if}
                </ul>

                {#if entry.decoys.length > 0}
                    <p class="decoy-line">
                        {fill($t('smuggle.decoys_line'), { words: entry.decoys.join(', ') })}
                    </p>
                {/if}

                <div class="reveal-actions">
                    {#if entry.replay}
                        <!-- A page played again: kept, scoring nothing. The day's is the one shared. -->
                        <span class="reveal-meta">{fill($t('smuggle.again_line'), { n: entry.replay })}</span>
                        <button class="btn-primary small" type="button" onclick={playAgain} disabled={busy !== ''}>
                            {busy === 'prepare' ? $t('smuggle.again_preparing') : $t('smuggle.again')}
                        </button>
                        <button class="btn-secondary small" type="button" onclick={backToDay}>{$t('smuggle.back_to_day')}</button>
                    {:else}
                        <!-- The day's page is in: another can be asked for, kept and not scoring. -->
                        <button class="btn-primary small" type="button" onclick={playAgain} disabled={busy !== ''}>
                            {busy === 'prepare' ? $t('smuggle.again_preparing') : $t('smuggle.again')}
                        </button>
                        <button class="btn-secondary small" type="button" onclick={shareResult}>{$t('smuggle.share_result')}</button>
                        <button class="btn-secondary small" type="button" onclick={sharePiece}>{$t('smuggle.share_piece')}</button>
                        <ShareDiscord game="smuggle" />
                        <ShareDiscord game="smuggle" kind="piece" />
                    {/if}
                    <span class="reveal-meta">{fill($t('duel.words'), { n: entry.wordCount })}</span>
                    {#if entry.timedMinutes !== null}
                        <span class="reveal-meta">{fill($t('clock.line'), { n: entry.timedMinutes, time: clockReadout(entry.clockSeconds ?? 0) })}</span>
                    {/if}
                    {#if notice}
                        <span class="inline-notice" class:news={noticeIsNews} aria-live="polite">{noticeText(notice)}</span>
                    {/if}
                </div>
            </div>

            <details class="gulliver-drawer glass-surface">
                <summary>{$t('smuggle.read_gulliver')}</summary>
                <p class="drawer-note">{$t(entry.replay ? 'smuggle.gulliver_note_again' : 'smuggle.gulliver_note')}</p>
                <SmugglePiece segments={gulliverSegments} />
            </details>

            {#if !data.signedIn}
                <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                    <p>{$t('smuggle.guest_nudge')}</p>
                    <div class="signin-links">
                        <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                        <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                    </div>
                </div>
            {/if}

            {#if !entry.replay}
                <!-- The board is the day's: a page played again is not on it. -->
                <section class="glass-surface card board-card">                    <h2><GameIcon icon="board" size={32} />{$t('duel.board_title')}</h2>
                    <p class="note">{$t('smuggle.board_note')}</p>
                    {#if board.length === 0}
                        <p class="note">{$t('smuggle.board_empty')}</p>
                    {:else}
                        <ol class="board by-smuggle">
                            {#each board as row, idx (row.id)}
                                <li class:mine={row.mine}>
                                    <span class="rank">{idx + 1}</span>
                                    <span class="name">
                                        {row.name}
                                        {#if row.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                                        <ClockMark marks={[row]} />
                                    </span>
                                    <span class="smuggle-standing">
                                        <b class:ahead={row.smuggled >= 3}>{row.smuggled}/{SMUGGLE.wordCount}</b>
                                        <small>{fill($t('smuggle.board_words'), { n: row.wordCount })}</small>
                                    </span>
                                </li>
                            {/each}
                        </ol>
                    {/if}
                </section>
            {/if}
        </section>
    {:else if !day}
        <!-- ── First visitor of a fresh day: the name is written while Gulliver sets the page ── -->
        <section class="paper-stage paper-loading">
            <InkHand text="Smuggle" onwritten={nameWritten} />

            <p class="paper-date">{formatDay(initial.today)}</p>
            {#if busy === 'prepare'}
                <p class="paper-waiting"><span class="dot" aria-hidden="true"></span>{$t('smuggle.preparing')}</p>
            {:else}
                <p class="paper-waiting">{notice ? noticeText(notice) : $t('smuggle.prepare_failed')}</p>
                <button class="btn-primary small" type="button" onclick={prepare}>{$t('duel.retry')}</button>
            {/if}
        </section>
    {:else}
        <!-- ── Writing stage: open paper, ink-revealed prompt, live 5-word pills ── -->
        <section
            class="paper-stage"
            class:dragging
            role="group"
            aria-label={$t('smuggle.title')}
            ondragover={onDragOver}
            ondragleave={() => (dragging = false)}
            ondrop={onDrop}
        >
            <!-- The page's name is written while the opening line inks in beneath it. -->
            <InkHand text="Smuggle" write={!nameSeen} />

            <p class="paper-date">{formatDay(day.date)}</p>
            {#if again}<p class="paper-again">{fill($t('smuggle.again_line'), { n: again.replay })}</p>{/if}

            <!-- Clicking the opening line puts the pen straight onto the page below. -->
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
            <p class="paper-prompt" onclick={() => editor?.focus()}>
                <InkText text={leadPrompt(day.prompt)} step={18} trailingEllipsis ondone={again ? undefined : inkLanded} />
            </p>

            <div class="smuggle-bar">
                <p class="smuggle-cue">{$t('smuggle.cue')}</p>
                <ul class="smuggle-words" aria-label={$t('smuggle.words_label')}>
                    {#each check.matches as item (item.word)}
                        <li class="word-pill" class:found={item.found}>
                            {#if item.found}<span class="pill-mark" aria-hidden="true">✓</span>{/if}
                            {item.word}
                        </li>
                    {/each}
                </ul>
            </div>

            <WritingClock
                game="smuggle"
                roundKey={again ? `${day.date}#${again.replay}` : day.date}
                step={again?.replay ?? 0}
                active={live}
                writing={story}
                {sheet}
                minWords={SMUGGLE.minWords}
                maxWords={SMUGGLE.maxWords}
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
                    maxlength={SMUGGLE.maxChars}
                    rows="7"
                    placeholder={$t('smuggle.placeholder')}
                    aria-label={$t('smuggle.editor_label')}
                    disabled={busy === 'submit' || importing}
                ></textarea>
                {#if dragging}
                    <p class="paper-drop">{$t('duel.drop_here')}</p>
                {/if}
            </div>

            <div class="paper-foot" class:quiet={story.length === 0}>
                <div class="paper-stats">
                    <span
                        class="word-tally"
                        class:good={check.fits}
                        class:over={check.wordCount > SMUGGLE.maxWords}
                    >
                        {fill($t('smuggle.count'), {
                            n: check.wordCount,
                            min: SMUGGLE.minWords,
                            max: SMUGGLE.maxWords
                        })}
                    </span>
                    {#if story.length > 0}
                        <span class="saved-dot" title={$t('duel.autosave_hint')}>· {$t('smuggle.saved')}</span>
                        <button
                            class="text-link"
                            type="button"
                            onclick={clearDraft}
                            disabled={busy === 'submit' || importing || clockHeld}
                        >
                            {$t('duel.clear_story')}
                        </button>
                    {/if}
                    <button
                        class="text-link"
                        type="button"
                        onclick={() => fileInput?.click()}
                        disabled={busy === 'submit' || importing || clockHeld}
                    >
                        {$t('smuggle.import_short')}
                    </button>
                </div>

                <div class="paper-send">
                    <span class="send-hint">
                        {#if check.wordCount > SMUGGLE.maxWords}
                            {fill($t('smuggle.over_max'), { max: SMUGGLE.maxWords })}
                        {:else if check.wordCount > 0 && check.wordCount < SMUGGLE.minWords}
                            {fill($t('smuggle.need_words'), { min: SMUGGLE.minWords })}
                        {:else if check.wordCount >= SMUGGLE.minWords && missingCount > 0}
                            {clockOn
                                ? $t('clock.no_five')
                                : fill($t(missingCount === 1 ? 'smuggle.left_one' : 'smuggle.left_many'), { n: missingCount })}
                        {/if}
                    </span>
                    <button
                        class="btn-primary"
                        type="button"
                        onclick={() => submit(clockOn)}
                        disabled={!(clockOn ? check.fits && story.trim().length > 0 : check.ready) || busy === 'submit' || importing}
                    >
                        {busy === 'submit' ? $t('smuggle.checking') : $t('smuggle.submit')}
                    </button>
                </div>
            </div>

            {#if notice}
                <p class="paper-notice" class:news={noticeIsNews} aria-live="polite">{noticeText(notice)}</p>
            {/if}

            <input
                bind:this={fileInput}
                class="sr-file"
                type="file"
                accept={IMPORT_TYPES}
                onchange={onFileChosen}
                aria-hidden="true"
                tabindex="-1"
            />
        </section>
    {/if}
</div>
