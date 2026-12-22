<!-- src/lib/components/MiroirRoomLines.svelte
     The three lines a player writes in a round of Miroir in a room, each held
     to the round's mirror as it is typed: the code says at once why a line
     does not hold — too long, not six words, not begun with the day's word,
     the day's letter in it, a word out of the dictionary — and two lines of
     one player that differ only in case or accents are one. The server holds
     them to the same rule again. Nothing leaves the browser until the player
     sends them. -->
<script>
    import { untrack } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import { MIROIR, checkLine, lettersOf } from '#lib/oulipo/miroir-rules.js';
    import { ROOM } from '#lib/oulipo/miroir-room-rules.js';
    import { wordsOf } from '#lib/oulipo/snowball-rules.js';
    import { loadWordTable, unknownWords } from '#lib/words.js';

    /**
     * `mirror` is the round's mirror, `terms` the day's word and letter, and
     * `lang` the room's language. `kept` is the draft as it was left. What is
     * written is given back as it changes, with whether all three hold.
     * `refused` is a line the server did not let pass, with why it said so.
     * @type {{
     *   mirror: string,
     *   terms: { first: string, forbidden: string },
     *   lang: import('#lib/oulipo/types.js').Lang,
     *   kept?: string[],
     *   onchange?: (lines: string[], ready: boolean) => void,
     *   busy?: boolean,
     *   refused?: { at: number, said: string } | null
     * }}
     */
    let { mirror, terms, lang, kept = [], onchange, busy = false, refused = null } = $props();

    let lines = $state(Array.from({ length: ROOM.linesEach }, (_, at) => String(kept[at] ?? '')));
    /** The language's words, for the letter left out: null until they come, and then nothing is refused over a word. */
    let table = $state(/** @type {import('#lib/words.js').WordTable | null} */ (null));
    /** How long the page holds the lines for the language's words (the French table is 4.6 MB): past it they are judged by the code alone, as the server then judges them with its own table. */
    const WORDS_WAIT_MS = 8000;
    /** Whether the words are still on their way for ●●● No letter: until they come — or are known not to come, or the page has waited long enough — the lines are not ready. */
    let waiting = $state(false);

    // Only ●●● No letter reads the dictionary, and it is read once. The mirror and the language
    // are read untracked: they are the round's (the page makes this component anew for each round),
    // while the page takes the room again every few seconds — read tracked, they would begin the
    // wait anew on each reading, and it would never end.
    $effect(() => {
        if (untrack(() => mirror) !== 'lipogram') return;
        const words = untrack(() => lang);
        let live = true;
        waiting = true;
        const held = setTimeout(() => {
            if (live) waiting = false;
        }, WORDS_WAIT_MS);
        void loadWordTable(words).then((loaded) => {
            if (!live) return;
            clearTimeout(held);
            table = loaded;
            waiting = false;
        });
        return () => {
            live = false;
            clearTimeout(held);
        };
    });

    /**
     * Why a line does not hold, in words; nothing for a line that holds, and
     * nothing for ● Six words, whose count is always shown.
     * @param {string} reason
     */
    function why(reason) {
        if (reason === 'long') return fill($t('miroir.room_why_long'), { n: MIROIR.maxLineChars });
        if (reason === 'first') return fill($t('miroir.room_why_first'), { word: terms.first });
        if (reason === 'letter') return fill($t('miroir.room_why_letter'), { letter: terms.forbidden.toUpperCase() });
        if (reason === 'unknown') return $t('miroir.room_why_unknown');
        if (reason === 'again') return $t('miroir.room_why_again');
        return '';
    }

    /** Each line as the mirror sees it now: whether it holds, and what is said under it. */
    const verdicts = $derived.by(() => {
        const unknownOf = table ? (/** @type {string} */ text) => unknownWords(table, text, { lang }) : null;
        /** The lines read as letters, each with the place it was first written in. @type {Map<string, number>} */
        const seen = new Map();
        return lines.map((raw, at) => {
            const text = raw.replace(/\s+/g, ' ').trim();
            if (!text) return { ok: false, said: '' };
            const verdict = checkLine(text, mirror, terms, unknownOf);
            const key = lettersOf(text);
            const first = seen.get(key);
            seen.set(key, first ?? at);
            if (verdict.ok && first !== undefined) return { ok: false, said: why('again') };
            return { ok: verdict.ok, said: verdict.ok ? '' : why(verdict.reason) };
        });
    });

    // The server reads the words before it says a line holds; so does the page, before it says all three are ready.
    const ready = $derived(!waiting && verdicts.every((one) => one.ok));

    /** @param {number} at @param {Event} event */
    function write(at, event) {
        const box = /** @type {HTMLTextAreaElement} */ (event.currentTarget);
        // A line is one line: a break becomes a space.
        lines[at] = box.value.replace(/[\r\n]+/g, ' ');
    }

    // What is written is the page's as it changes; nothing of it is sent from here.
    $effect(() => {
        onchange?.(lines, ready);
    });
</script>

<div class="miroir-room-lines" role="group" aria-label={$t('miroir.room_write_title')}>
    {#each lines as _, at (at)}
        {@const verdict = verdicts[at]}
        <div class="one" class:holds={verdict.ok} class:quiet={!lines[at].trim()}>
            <label class="visually-hidden" for={`miroir-room-line-${at + 1}`}>{fill($t('miroir.line_n'), { n: at + 1 })}</label>
            <b class="n" aria-hidden="true">{at + 1}</b>
            <textarea
                id={`miroir-room-line-${at + 1}`}
                rows="2"
                maxlength="200"
                value={lines[at]}
                oninput={(event) => write(at, event)}
                disabled={busy}
                autocomplete="off"
            ></textarea>
            {#if verdict.ok}
                <span class="ok" aria-hidden="true">✓</span>
            {/if}
            <p class="said" aria-live="polite">
                {#if mirror === 'count'}{fill($t('miroir.room_words_count'), { n: wordsOf(lines[at].replace(/\s+/g, ' ').trim()).length })}{/if}
                {#if verdict.said}{verdict.said}{/if}
                {#if refused && refused.at === at + 1}{refused.said}{/if}
            </p>
        </div>
    {/each}
    {#if waiting}
        <p class="words-loading" aria-live="polite">{$t('miroir.room_words_loading')}</p>
    {/if}
</div>

<style>
    .miroir-room-lines {
        display: grid;
        gap: 0.7rem;
    }
    .one {
        position: relative;
        display: grid;
        grid-template-columns: 1.6rem minmax(0, 1fr);
        column-gap: 0.6rem;
        align-items: start;
    }
    .n {
        grid-row: 1;
        padding-top: 0.62rem;
        font-family: var(--font-display);
        font-size: 0.95rem;
        font-weight: 800;
        color: var(--text-dim);
        text-align: center;
    }
    textarea {
        grid-row: 1;
        width: 100%;
        min-height: 3.5rem;
        padding: 0.55rem 2rem 0.55rem 0.75rem;
        border: 1.5px solid var(--border);
        border-radius: 10px;
        background: var(--surface-raised);
        color: var(--text);
        font: inherit;
        font-size: 1.02rem;
        line-height: 1.45;
        resize: vertical;
    }
    textarea:focus-visible {
        outline: none;
        border-color: var(--miroir);
        box-shadow: 0 0 0 3px var(--miroir-soft);
    }
    .one.holds textarea {
        border-color: color-mix(in srgb, var(--miroir) 65%, var(--border));
    }
    .ok {
        position: absolute;
        top: 0.5rem;
        right: 0.6rem;
        color: var(--miroir);
        font-weight: 800;
    }
    .said {
        grid-column: 2;
        min-height: 1.2em;
        margin: 0.25rem 0 0;
        font-size: 0.84rem;
        color: var(--text-muted);
        font-weight: 600;
    }
    /* A line that has something and does not hold is a miss; a line that has nothing yet says its count quietly. */
    .one:not(.holds):not(.quiet) .said:not(:empty) {
        color: var(--miss);
    }
    .one.quiet .said {
        opacity: 0.7;
    }
    .words-loading {
        margin: 0;
        font-size: 0.84rem;
        color: var(--text-muted);
        font-weight: 600;
    }
</style>
