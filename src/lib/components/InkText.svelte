<!-- src/lib/components/InkText.svelte
     Letter-by-letter ink reveal, carried over from patrouch.ca: each glyph
     settles out of soft blur on its own beat, as if ink were drying on paper.
     Started only after two animation frames (the SSR paint-race guard).
     Letters live inside inline-block word spans so lines break only between
     words, and each glyph strips its compositing layer onanimationend so
     accented es/fr letters stay crisp in Chromium. -->
<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   text?: string,
     *   delay?: number,
     *   step?: number,
     *   maxCascadeMs?: number,
     *   trailingEllipsis?: boolean,
     *   ondone?: () => void
     * }}
     */
    let { text = '', delay = 0, step = 18, maxCascadeMs = 1400, trailingEllipsis = false, ondone } = $props();

    let go = $state(false);
    /** How many marks have settled; the last one tells the page. */
    let settled = 0;

    /** @param {AnimationEvent} event */
    function settle(event) {
        const el = /** @type {HTMLElement} */ (event.currentTarget);
        el.style.animation = 'none';
        el.style.filter = 'none';
        el.style.transform = 'none';
        el.style.opacity = '1';
        settled += 1;
        if (settled >= parsed.total + (trailingEllipsis ? 1 : 0)) ondone?.();
    }

    // Words with each one's starting letter index, so the cascade flows evenly
    // across word boundaries without breaking words mid-line.
    const parsed = $derived.by(() => {
        const groups = [];
        let offset = 0;
        const words = String(text).trim().split(/\s+/).filter(Boolean);
        for (const word of words) {
            groups.push({ word, offset });
            offset += Array.from(word).length;
        }
        return { groups, total: offset };
    });

    // A new text counts its marks from the start again.
    $effect(() => {
        void text;
        settled = 0;
    });

    // Cap the total stagger so even a 240-character two-sentence stimulus
    // settles cleanly in ~1.8 seconds rather than dragging across the page.
    const effectiveStep = $derived(
        Math.min(step, Math.max(5, Math.round(maxCascadeMs / Math.max(1, parsed.total))))
    );

    onMount(() => {
        /** @type {number | undefined} */
        let timer;
        /** @type {number} */
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
                timer = window.setTimeout(() => {
                    go = true;
                }, delay);
            });
        });
        return () => {
            cancelAnimationFrame(raf1);
            cancelAnimationFrame(raf2);
            if (timer !== undefined) window.clearTimeout(timer);
        };
    });
</script>

<span class="ink-text" class:go style="--step: {effectiveStep}ms" aria-label={trailingEllipsis ? `${text}…` : text}>
    {#key text}
        {#each parsed.groups as g, wi}
            <span class="word" aria-hidden="true">
                {#each Array.from(g.word) as ch, i}
                    <span class="lt" style="--i: {g.offset + i}" onanimationend={settle}>{ch}</span>
                {/each}
            </span>{#if wi < parsed.groups.length - 1}{' '}{/if}
        {/each}
        {#if trailingEllipsis}
            <span class="word tail" aria-hidden="true">
                <span class="lt" style="--i: {parsed.total + 2}" onanimationend={settle}>…</span>
            </span>
        {/if}
    {/key}
</span>

<style>
    .ink-text {
        display: inline;
    }
    .word {
        display: inline-block;
        white-space: nowrap;
    }
    .tail {
        color: var(--text-muted);
        margin-left: 0.08em;
    }
    .lt {
        display: inline-block;
        opacity: 0;
        filter: blur(3.5px);
        transform: translateY(0.1em);
    }
    .go .lt {
        animation: letter-ink 0.45s cubic-bezier(0.3, 0.7, 0.4, 1) forwards;
        animation-delay: calc(var(--i) * var(--step, 18ms));
    }
    @keyframes letter-ink {
        0% {
            opacity: 0;
            filter: blur(3.5px);
            transform: translateY(0.1em);
        }
        60% {
            opacity: 1;
            filter: blur(0.4px);
        }
        100% {
            opacity: 1;
            filter: blur(0);
            transform: translateY(0);
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .lt {
            opacity: 1;
            filter: none;
            transform: none;
            animation: none;
        }
    }
</style>
