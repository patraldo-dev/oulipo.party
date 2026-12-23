<!-- src/lib/components/InkHand.svelte
     The page's name, written by hand: a word in a cursive face that writes
     itself from left to right, with a wet edge where the pen is. On the front
     page it is written while the prompt beneath is still being inked.
     It begins only once the hand's own face is there, so that no other hand
     shows first, and after two animation frames (the SSR paint-race guard).
     Once written, the mask that wrote it is taken away, so the letters stand
     as crisply as any others. Shown whole at once where movement is not
     wanted, and to a browser without scripts (a <noscript> style beside it). -->
<script>
    import { onMount } from 'svelte';

    /**
     * `text` is the name. `tag` is the element it is written in: the page's
     * heading, or a plain line where the page has another heading. `write`
     * false shows it already written. `onwritten` is told when the pen lifts.
     * `duration` is the whole writing: a hundred and fifty milliseconds a
     * letter, the word's length in any language, unless it is given.
     * @type {{
     *   text: string,
     *   tag?: 'h1' | 'p',
     *   delay?: number,
     *   duration?: number,
     *   write?: boolean,
     *   onwritten?: () => void
     * }}
     */
    let { text, tag = 'h1', delay = 150, duration = 150 * text.length, write = true, onwritten } = $props();

    let go = $state(false);
    let written = $state(false);

    onMount(() => {
        if (!write || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        let alive = true;
        let raf = 0;
        /** @type {number | undefined} */
        let timer;
        // The hand's face. If it is not known yet (the stylesheet still on its
        // way), wait instead for every face the page uses.
        const face = document.fonts?.load('400 1rem "La Belle Aurore"').catch(() => []) ?? Promise.resolve([]);
        face
            .then((faces) => (faces.length ? undefined : document.fonts?.ready))
            .finally(() => {
                if (!alive) return;
                raf = requestAnimationFrame(() => {
                    raf = requestAnimationFrame(() => {
                        timer = window.setTimeout(() => (go = true), delay);
                    });
                });
            });
        return () => {
            alive = false;
            cancelAnimationFrame(raf);
            window.clearTimeout(timer);
        };
    });

    /** The last letter is down: the pen lifts. */
    function lift() {
        written = true;
        onwritten?.();
    }
</script>

<svelte:element this={tag} class="paper-hand" class:go class:written class:still={!write} style="--hand-ms: {duration}ms">
    <span class="hand" onanimationend={lift}>{text}</span><i class="nib" aria-hidden="true"></i>
</svelte:element>
{@html '<noscript><style>.paper-hand .hand { -webkit-mask-image: none; mask-image: none; }</style></noscript>'}
