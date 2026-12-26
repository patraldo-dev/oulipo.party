<!-- src/routes/customs/+page.svelte
     The Aduana (Customs), a memory game: a text anybody may half remember
     stands with five words changed — two that ring false at once, two of the
     same field a little off, one that slips by. The player reads, marks the
     five words they think were changed and inspects: each changed word they
     marked counts, and the five are shown with what they said. Before the
     inspection the page holds every word in one shape and never learns which
     five were changed, nor the title nor the author: a text of the bank may
     give three hints, taken one at a time from the server, which counts them.
     Nothing is asked of a model. Every move is said by a toast (toasts.js).
     The page imports the small rules alone (customs-rules.js): the bank that
     holds every answer stays on the server.
-->
<script>
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { toast } from '#lib/toasts.js';
    import { note, ring } from '#lib/sound.js';
    import { CUSTOMS, roman } from '#lib/oulipo/customs-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
    /** @typedef {import('#lib/oulipo/types.js').CustomsDayView} CustomsDayView */
    /** @typedef {import('#lib/oulipo/types.js').CustomsRoundView} CustomsRoundView */
    /** @typedef {import('#lib/oulipo/types.js').CustomsBoardRow} CustomsBoardRow */
    /** @typedef {import('#lib/oulipo/types.js').CustomsSourceView} CustomsSourceView */
    /** @typedef {import('#lib/oulipo/types.js').CustomsHint} CustomsHint */
    /** @typedef {import('#lib/oulipo/types.js').CustomsPiece} CustomsPiece */

    let { data } = $props();

    // Snapshot loader data once to seed reactive client state cleanly.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: /** @type {Lang} */ (data.locale),
        today: data.today,
        day: /** @type {CustomsDayView} */ (data.day),
        round: /** @type {CustomsRoundView | null} */ (data.round ?? null),
        source: /** @type {CustomsSourceView | null} */ (data.source ?? null),
        hintsTaken: /** @type {CustomsHint[]} */ (data.hintsTaken ?? []),
        board: /** @type {CustomsBoardRow[]} */ (data.board ?? [])
    };
    const lang = initial.locale;
    const LOGIN = '/sign-in?redirect=%2Fcustoms';
    const SIGNUP = '/sign-up?redirect=%2Fcustoms';
    /** What a page says when an inspection did not go. @type {Record<string, string>} */
    const INSPECT_ERRORS = {
        bad_marks: 'customs.mark_five'
    };

    /** The player's inspection of the day; null before it is made. */
    let round = $state(initial.round);
    /** Where the text comes from; null before the inspection. */
    let source = $state(initial.source);
    /** The hints taken so far, each with what it says. */
    let hints = $state(initial.hintsTaken);
    /** The day's table. */
    let board = $state(initial.board);
    /** The words marked, in the order they were marked: their keys (`the line:the word's number in it`). */
    let marks = $state(/** @type {string[]} */ ([]));
    /** A hint is on its way. */
    let asking = $state(false);
    /** The inspection is on its way. */
    let busy = $state(false);

    /** The changed word at a key, once the bag is open. */
    const fakeOf = $derived.by(() => {
        /** @type {Map<string, import('#lib/oulipo/types.js').CustomsFake>} */
        const map = new Map();
        for (const one of round?.fakes ?? []) map.set(one.k, one);
        return map;
    });
    const ready = $derived(marks.length === CUSTOMS.wordCount);
    /** Whether another hint may be asked for. */
    const mayHint = $derived(Boolean(data.day) && data.day.hints > 0 && !round && hints.length < data.day.hints);
    /** The lines that say something, with the number of the line of the bank they come from (an empty line is a gap between stanzas). */
    const lines = $derived(initial.day.lines.map((line, at) => ({ line, at })).filter((one) => one.line.length));
    /** What each hint taken says. */
    const said = $derived(hints.map((hint) => hintSay(hint)));

    /**
     * What a hint says, in the page's language.
     * @param {CustomsHint} hint
     */
    function hintSay(hint) {
        if (hint.n === 1) {
            const when = hint.year ? fill($t('customs.hint_year'), { year: hint.year }) : hint.century ? fill($t('customs.hint_century'), { century: roman(hint.century) }) : '';
            return fill($t('customs.hint_what'), { what: $t(`customs.kind.${hint.kind ?? ''}`) === `customs.kind.${hint.kind ?? ''}` ? $t('customs.kind_text') : $t(`customs.kind.${hint.kind ?? ''}`), when });
        }
        if (hint.n === 2) return fill($t('customs.hint_title'), { title: hint.title ?? '' });
        return hint.anonymous ? $t('customs.hint_anonymous') : fill($t('customs.hint_author'), { author: hint.author ?? '' });
    }

    /** @param {string} iso */
    function formatDay(iso) {
        const [y, m, d] = String(iso).split('-').map(Number);
        if (!y || !m || !d) return String(iso);
        try {
            return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
        } catch {
            return String(iso);
        }
    }

    /** Mark a word, or unmark it; five at most. @param {string} key */
    function toggle(key) {
        if (round || busy) return;
        if (marks.includes(key)) {
            marks = marks.filter((one) => one !== key);
            return;
        }
        if (marks.length >= CUSTOMS.wordCount) return;
        marks = [...marks, key];
        note(marks.length - 1);
        if (ready) ring('pop');
    }

    /** Ask for the next hint; the server keeps the count. */
    async function takeHint() {
        if (asking || !mayHint) return;
        asking = true;
        // A body, were it empty: the helper sends a GET to a road called without one, and this road writes.
        const { ok, payload } = await post('/api/customs/hint', { n: hints.length + 1 });
        asking = false;
        if (!ok) {
            toast($t('customs.hint_failed'), 'bad');
            return;
        }
        if (payload?.hint) hints = [...hints, /** @type {CustomsHint} */ (payload.hint)];
        if (payload?.round) {
            round = /** @type {CustomsRoundView} */ (payload.round);
            note(4);
        }
    }

    /** Inspect with the five words marked. */
    async function inspect() {
        if (busy || !ready) return;
        busy = true;
        const { ok, payload } = await post('/api/customs/inspect', { marks });
        busy = false;
        if (ok && payload?.round) {
            round = /** @type {CustomsRoundView} */ (payload.round);
            if (payload?.source) source = /** @type {CustomsSourceView} */ (payload.source);
            if (Array.isArray(payload?.hintsTaken)) hints = /** @type {CustomsHint[]} */ (payload.hintsTaken);
            // A member's table rises to their inspection from this moment; a guest's is left as it was read.
            if (Array.isArray(payload?.board)) board = /** @type {CustomsBoardRow[]} */ (payload.board);
            for (let at = 0; at < Math.min(round.count, 10); at++) window.setTimeout(() => note(at), 260 + at * 110);
            return;
        }
        toast($t(INSPECT_ERRORS[String(/** @type {{ error?: unknown }} */ (payload)?.error ?? '')] ?? 'customs.inspect_failed'), 'bad');
    }

    /** The line a result is shared as: the game, the day, the count with the hints, and the five squares, which name nothing. */
    function shareLine() {
        const hintsSaid = round?.hints ? ` · ${fill($t(round.hints === 1 ? 'customs.hint_one' : 'customs.hints_many'), { n: round.hints })}` : ` · ${$t('customs.no_hints')}`;
        return `${$t('hub.customs_title')} · ${formatDay(initial.today)} · ${round?.count ?? 0} ${$t('customs.of_five')}${hintsSaid}\n${round?.squares ?? ''}\n${location.origin}/customs`;
    }

    /** @param {string} text */
    async function deliverShare(text) {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · ${$t('hub.customs_title')} · ${initial.today}`, text });
                return;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(text);
            toast($t('duel.copied'), 'good');
        } catch {
            toast($t('duel.copy_failed'), 'bad');
        }
    }
</script>

<svelte:head>
    <title>{$t('hub.customs_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page customs-page">
    <GameBar game="customs" />

    <header class="head customs-head">
        <GameIcon icon="customs" size={64} />
        <div>
            <p class="paper-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.customs_title')}</h1>
            <p class="tagline">{$t('customs.lede')}</p>
        </div>
    </header>

    <!-- ── The text: every word a touch; open, it shows what was changed ── -->
    <article class="glass-surface card customs-text" class:open={Boolean(round)} class:prose={initial.day.flow === 'sentences'} aria-label={$t('customs.text_label')}>
        {#if initial.day.flow === 'sentences'}
            <!-- A lead's sentences run on in a paragraph, a space between them. -->
            <p class="customs-line">
                {#each lines as { line, at }, at2 (at)}{#if at2 > 0}{' '}{/if}{#each line as piece, at3 (at3)}{#if typeof piece === 'string'}{piece}{:else}<button type="button" class="w" class:on={!round && marks.includes(piece.k)} class:found={Boolean(round && fakeOf.get(piece.k)?.found)} class:missed={Boolean(round && fakeOf.has(piece.k) && !fakeOf.get(piece.k)?.found)} class:wrong={Boolean(round && marks.includes(piece.k) && !fakeOf.has(piece.k))} aria-pressed={!round && marks.includes(piece.k)} disabled={busy || Boolean(round)} onclick={() => toggle(piece.k)}>{piece.w}{#if round && fakeOf.has(piece.k)}<small>← {fakeOf.get(piece.k)?.word}</small>{/if}</button>{/if}{/each}{/each}
            </p>
        {:else}
            <!-- A verse or a paragraph on each line; where the text has a gap, a gap. -->
            {#each lines as { line, at }, at2 (at)}
                <p class="customs-line" class:after-gap={at2 > 0 && initial.day.lines[at - 1]?.length === 0}>
                    {#each line as piece, at3 (at3)}{#if typeof piece === 'string'}{piece}{:else}<button type="button" class="w" class:on={!round && marks.includes(piece.k)} class:found={Boolean(round && fakeOf.get(piece.k)?.found)} class:missed={Boolean(round && fakeOf.has(piece.k) && !fakeOf.get(piece.k)?.found)} class:wrong={Boolean(round && marks.includes(piece.k) && !fakeOf.has(piece.k))} aria-pressed={!round && marks.includes(piece.k)} disabled={busy || Boolean(round)} onclick={() => toggle(piece.k)}>{piece.w}{#if round && fakeOf.has(piece.k)}<small>← {fakeOf.get(piece.k)?.word}</small>{/if}</button>{/if}{/each}
                </p>
            {/each}
        {/if}
        {#if initial.day.credit}
            <!-- A lead of Wikipedia says where it comes from, as its license asks. -->
            <p class="customs-credit"><a href={initial.day.credit.link} target="_blank" rel="noopener noreferrer">{fill($t('customs.credit'), { title: initial.day.credit.title })}</a></p>
        {/if}
    </article>

    {#if !round}
        <!-- ── The hints and the counter ── -->
        <section class="glass-surface card customs-counter" aria-labelledby="customs-ask">
            {#if initial.day.hints > 0}
                <div class="customs-hints">
                    {#if said.length}
                        <ul class="customs-hints-said" aria-label={$t('customs.hints_label')}>
                            {#each said as one, at (at)}
                                <li><b>{fill($t('customs.hint_number'), { n: at + 1 })}</b>{one}</li>
                            {/each}
                        </ul>
                    {/if}
                    {#if mayHint}
                        <button type="button" class="btn-secondary small" onclick={takeHint} disabled={asking}>{$t(asking ? 'customs.hint_asking' : 'customs.hint')}</button>
                        <p class="note">{$t('customs.hint_note')}</p>
                    {/if}
                </div>
            {/if}
            <h2 id="customs-ask">{$t('customs.ask')}</h2>
            <p class="customs-count" aria-live="polite">{fill($t('customs.marked'), { n: marks.length, total: CUSTOMS.wordCount })}</p>
            <button type="button" class="btn-primary btn-block customs-inspect" disabled={!ready || busy} onclick={inspect}>{$t(busy ? 'customs.inspecting' : 'customs.inspect')}</button>
        </section>
    {:else}
        <!-- ── The inspection as it came out ── -->
        <section class="glass-surface card customs-done" aria-label={$t('customs.result_title')}>
            <h2>{$t('customs.result_title')}</h2>
            <p class="customs-score"><b>{round.count}</b> {$t('customs.of_five')}{#if round.hints}<span class="customs-with-hints">{' · '}{fill($t(round.hints === 1 ? 'customs.hint_one' : 'customs.hints_many'), { n: round.hints })}</span>{/if}</p>
            <p class="customs-squares" aria-hidden="true">
                {#each round.squares as square, at (at)}<span class="sq" class:green={square === '🟩'}></span>{/each}
            </p>
            <p class="customs-said">{$t(`customs.said_${round.count}`)}</p>
            <ul class="customs-five" aria-label={$t('customs.five_label')}>
                {#each round.fakes as one (one.k)}
                    <li class:found={one.found}>
                        <span class="mark" aria-hidden="true">{one.found ? '✓' : '·'}</span>
                        <span class="pair"><s>{one.with}</s><span class="arrow" aria-hidden="true">←</span><b>{one.word}</b></span>
                        <span class="state">{$t(one.found ? 'customs.state_found' : 'customs.state_missed')}</span>
                    </li>
                {/each}
            </ul>
            {#if round.wrong.length}
                <p class="note">{$t(round.wrong.length === 1 ? 'customs.your_wrong_one' : 'customs.your_wrong')}</p>
            {/if}
            {#if source}
                <div class="customs-source">
                    <p class="customs-where">{$t('customs.from_where')}</p>
                    <p class="customs-cite">«{source.title}»{#if source.register === 'text'}{#if source.anonymous} · {$t('customs.hint_anonymous')}{:else} · {source.author}{/if}{#if source.year} · {source.year}{:else if source.century} · {fill($t('customs.century'), { century: roman(source.century) })}{/if}{/if}</p>
                    <p><a class="customs-link" href={source.link} target="_blank" rel="noopener noreferrer">{$t(source.register === 'encyclopedia' ? 'customs.see_article' : 'customs.see_source')}</a></p>
                </div>
            {/if}
            <div class="reveal-actions">
                <button type="button" class="btn-primary" onclick={() => deliverShare(shareLine())}>{$t('smuggle.share_result')}</button>
                <ShareDiscord game="customs" resetKey={round.id} small={false} />
            </div>
        </section>
    {/if}

    {#if round && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('customs.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}

    <section class="glass-surface card board-card">
        <h2><GameIcon icon="board" size={32} />{$t('customs.table_title')}</h2>
        <p class="note">{$t('customs.table_note')}</p>
        {#if board.length === 0}
            <p class="note">{$t('customs.table_empty')}</p>
        {:else}
            <ol class="board customs-table">
                {#each board as row (row.id)}
                    <li class:mine={row.mine}>
                        <span class="rank">{row.place}</span>
                        <span class="name">
                            {row.name}
                            {#if row.mine}<span class="you">· {$t('ruleta.you')}</span>{/if}
                        </span>
                        <span class="customs-standing"><b>{row.found} {$t('customs.of_five')}</b><span class="hints">{row.hints === 0 ? $t('customs.no_hints') : fill($t(row.hints === 1 ? 'customs.hint_one' : 'customs.hints_many'), { n: row.hints })}</span></span>
                    </li>
                {/each}
            </ol>
        {/if}
    </section>
</div>

<style>
    /* The text: a sheet with the day's words, each a touch. Open, it shows what was changed. */
    .customs-text {
        padding: 1.5rem 1.6rem 1.6rem;
    }
    .customs-line {
        margin: 0;
        font-family: var(--font-reading);
        font-size: 1.17rem;
        line-height: 1.85;
        color: var(--text);
    }
    .customs-line.after-gap {
        margin-top: 1rem;
    }
    .customs-text.prose .customs-line {
        line-height: 1.95;
        text-align: left;
    }
    /* A word of the text: its own ground, the text's own spacing kept around it. */
    .w {
        font: inherit;
        line-height: inherit;
        color: inherit;
        background: none;
        border: 0;
        border-radius: 4px;
        padding: 0 0.08em;
        margin: 0 -0.06em;
        cursor: pointer;
        transition:
            background 0.14s ease,
            color 0.14s ease;
        -webkit-tap-highlight-color: transparent;
    }
    .w:hover:not(:disabled) {
        background: var(--customs-soft);
    }
    .w:active:not(:disabled) {
        background: var(--customs);
        color: var(--contrast-text);
    }
    /* A word marked keeps its ground under the pointer too: the pair that always contrasts on the ochre, white by day, ink on the kraft by night. */
    .w.on,
    .w.on:hover:not(:disabled) {
        background: var(--customs);
        color: var(--contrast-text);
    }
    /* Open: a changed word caught, one that slipped past, a mark that fell on the text's own word. */
    .w.found {
        background: var(--hit-bg);
        color: var(--hit);
        font-weight: 700;
    }
    .w.missed {
        color: var(--miss);
        text-decoration: underline;
        text-decoration-style: dashed;
        text-underline-offset: 0.18em;
        text-decoration-thickness: 2px;
    }
    .w.wrong {
        color: var(--text-dim);
        text-decoration: line-through;
        text-decoration-thickness: 2px;
    }
    .w:disabled {
        cursor: default;
    }
    .w small {
        font-family: var(--font-body);
        font-size: 0.74em;
        font-weight: 600;
        white-space: nowrap;
        margin-left: 0.28em;
    }
    .w.found small {
        color: var(--hit);
    }
    .w.missed small {
        color: var(--miss);
    }
    .customs-credit {
        margin: 1.2rem 0 0;
        font-size: 0.84rem;
        color: var(--text-dim);
    }
    .customs-credit a {
        color: inherit;
    }

    /* The counter: the hints, how many are marked, the inspection. */
    .customs-hints {
        margin: 0 0 1.1rem;
        padding-bottom: 1rem;
        border-bottom: 1px solid var(--border);
    }
    .customs-hints-said {
        list-style: none;
        margin: 0 0 0.8rem;
        padding: 0;
        display: grid;
        gap: 0.45rem;
    }
    .customs-hints-said li {
        margin: 0;
        padding: 0.6rem 0.9rem;
        border-left: 3px solid var(--customs);
        border-radius: 0 8px 8px 0;
        background: var(--customs-soft);
        font-family: var(--font-reading);
        font-size: 1rem;
        line-height: 1.5;
        color: var(--text);
    }
    .customs-hints-said b {
        margin-right: 0.35rem;
        font-family: var(--font-body);
        font-size: 0.84rem;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--customs);
    }
    .customs-hints .note {
        margin: 0.6rem 0 0;
    }
    .customs-counter h2 {
        margin: 0 0 0.8rem;
    }
    .customs-count {
        margin: 0 0 0.9rem;
        text-align: center;
        font-size: 0.95rem;
        font-weight: 600;
        color: var(--text-dim);
    }

    /* The inspection as it came out. */
    .customs-done h2 {
        margin: 0 0 0.6rem;
    }
    .customs-score {
        margin: 0;
        font-family: var(--font-heading);
        font-size: 2.6rem;
        font-weight: 900;
        letter-spacing: -0.03em;
        line-height: 1.05;
        color: var(--customs);
    }
    .customs-score b {
        font-size: 3.6rem;
    }
    .customs-with-hints {
        font-family: var(--font-body);
        font-size: 1rem;
        font-weight: 600;
        letter-spacing: 0;
        color: var(--text-dim);
    }
    .customs-squares {
        display: flex;
        gap: 0.3rem;
        margin: 0.8rem 0 1rem;
    }
    .sq {
        width: 1.35rem;
        height: 1.35rem;
        border-radius: 0.2rem;
        border: 1.5px solid var(--border);
        background: var(--surface);
    }
    .sq.green {
        border-color: var(--hit);
        background: var(--hit);
    }
    .customs-said {
        margin: 0 0 1.1rem;
        font-family: var(--font-reading);
        font-style: italic;
        font-size: 1.12rem;
        line-height: 1.5;
        color: var(--text-dim);
    }
    .customs-five {
        list-style: none;
        margin: 0 0 1rem;
        padding: 0;
        display: grid;
        gap: 0.5rem;
    }
    .customs-five li {
        display: flex;
        align-items: baseline;
        gap: 0.6rem;
        font-size: 1.02rem;
        font-weight: 600;
        color: var(--text-dim);
    }
    .customs-five li.found {
        color: var(--text);
    }
    .customs-five .mark {
        width: 1.1rem;
        text-align: center;
        color: var(--miss);
        font-weight: 800;
    }
    .customs-five li.found .mark {
        color: var(--hit);
    }
    .customs-five .pair {
        display: inline-flex;
        align-items: baseline;
        gap: 0.45rem;
    }
    .customs-five .pair s {
        color: var(--miss);
    }
    .customs-five li.found .pair s {
        color: var(--text);
    }
    .customs-five .arrow {
        color: var(--text-dim);
        font-weight: 400;
    }
    .customs-five .pair b {
        color: var(--hit);
    }
    .customs-five .state {
        margin-left: auto;
        font-size: 0.86rem;
        font-weight: 500;
    }
    li.found .state {
        color: var(--hit);
    }
    .customs-source {
        margin: 0 0 1.1rem;
        padding: 0.85rem 1rem;
        border-radius: 10px;
        background: var(--customs-soft);
    }
    .customs-where {
        margin: 0 0 0.25rem;
        font-size: 0.72rem;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: var(--customs);
    }
    .customs-cite {
        margin: 0;
        font-family: var(--font-reading);
        font-size: 1.05rem;
        line-height: 1.5;
        color: var(--text);
    }
    .customs-source p:last-child {
        margin: 0.4rem 0 0;
    }
    .customs-link {
        font-size: 0.9rem;
        font-weight: 600;
    }
    .reveal-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.75rem;
    }
    .customs-standing {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 0.1rem;
    }
    .customs-standing b {
        font-variant-numeric: tabular-nums;
    }
    .customs-standing .hints {
        font-size: 0.8rem;
        font-weight: 500;
        color: var(--text-dim);
    }

    @media (max-width: 560px) {
        .customs-text {
            padding: 1.2rem 1.15rem 1.3rem;
        }
        .customs-line {
            font-size: 1.08rem;
        }
        .w {
            padding: 0.12em 0.1em;
            margin: 0 -0.08em;
        }
    }
</style>
