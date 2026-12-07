<!-- src/lib/components/ReadablePiece.svelte
     Another player's piece while a Sneakle round is open for reading: every
     content word can be tapped to be picked as one of the five dealt words,
     and every form of a picked word lights up with it. -->
<script>
    import { normalizeText, tokenize } from '#lib/oulipo/engine.js';
    import { keysOverlap, smuggleKeys } from '#lib/oulipo/smuggle-rules.js';

    /**
     * `picked` holds the words picked so far, as written in the piece. `onpick`
     * is told the word tapped; whether that adds or removes it is the page's.
     * @type {{
     *   story: string,
     *   lang: import('#lib/oulipo/types.js').Lang,
     *   picked: string[],
     *   onpick: (form: string) => void,
     *   disabled?: boolean
     * }}
     */
    let { story, lang, picked, onpick, disabled = false } = $props();

    const POLICY = { verbs: /** @type {const} */ ('families') };
    const text = $derived(normalizeText(story));

    /** The piece cut into runs of text and words. */
    const parts = $derived.by(() => {
        const pickedKeys = picked.map((word) => smuggleKeys(word, lang));
        /** @type {{ text: string, word: { form: string, on: boolean } | null }[]} */
        const out = [];
        let at = 0;
        for (const tok of tokenize(text, lang, POLICY)) {
            if (tok.start > at) out.push({ text: text.slice(at, tok.start), word: null });
            const on = tok.content && pickedKeys.some((keys) => keysOverlap(keys, smuggleKeys(tok.form, lang, tok.key)));
            out.push({ text: text.slice(tok.start, tok.end), word: tok.content ? { form: tok.form, on } : null });
            at = tok.end;
        }
        if (at < text.length) out.push({ text: text.slice(at), word: null });
        return out;
    });
</script>

<p class="smuggle-prose readable">
    {#each parts as part, i (i)}{#if part.word}{@const word = part.word}<button
                type="button"
                class="word"
                class:on={word.on}
                {disabled}
                onclick={() => onpick(word.form)}
            >{part.text}</button
        >{:else}{part.text}{/if}{/each}
</p>

<style>
    .readable {
        line-height: 2.05;
    }
    .word {
        display: inline;
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        cursor: pointer;
        text-decoration: underline dotted;
        text-decoration-color: rgba(76, 125, 214, 0.55);
        text-underline-offset: 0.22em;
        border-radius: 5px;
        transition:
            background-color 120ms ease,
            color 120ms ease;
    }
    .word:hover:not(:disabled),
    .word:focus-visible {
        background: var(--accent-bg);
    }
    .word:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 1px;
    }
    .word:disabled {
        cursor: default;
    }
    .word.on {
        background: var(--bee, #f7da21);
        color: #121212;
        font-weight: 700;
        text-decoration: none;
    }
</style>
