<!-- src/lib/components/Carousel.svelte
     A row of things too many to show at once, as a carousel. The strip shows
     what fits and moves one thing at a time: by an arrow at each end, or by a
     hand. Nothing is left blank at either end — the strip rests at its start,
     and the last thing stands flush at the end — and the arrows stand beside
     the strip, in a lead of their own, over no thing.

     The page's own thing is never cut: where it would be at the start, the
     strip rests just far enough along for it to be seen whole. A strip that
     fits is left as it is, with no arrows.

     The page carries `restTrack` as a script right after its strip (see
     BastaVariants.svelte, the one strip left), so that the strip is where it
     rests from the first paint. This only reads it again for the arrows, and places it again when
     its width changes, when the fonts settle, or when the page's own thing
     changes — never when a thing in it changes size, so that a strip moved by
     hand stays where it was put. -->
<script>
    import { t } from '#lib/i18n/index.js';
    import { restTrack, stepTrack } from '#lib/carousel.js';

    /**
     * `active` is a selector for the thing the page is about, and `item` one
     * for the things that step.
     * @type {{
     *   active: string,
     *   item: string,
     *   class?: string,
     *   children: import('svelte').Snippet
     * }}
     */
    let { active, item, class: klass = '', children } = $props();

    /** The strip. @type {HTMLElement | undefined} */
    let track = $state(undefined);
    /** Whether the strip is too long to show at once: only then are there arrows. */
    let carries = $state(false);
    let canBack = $state(false);
    let canForward = $state(false);

    /**
     * Read where the strip is, for its arrows.
     * @param {HTMLElement} node
     */
    function read(node) {
        const most = node.scrollWidth - node.clientWidth;
        carries = most > 1;
        canBack = node.scrollLeft > 1;
        canForward = node.scrollLeft < most - 1;
    }

    /**
     * The strip, once it is in the page.
     * @param {HTMLElement} node
     * @param {string} current
     */
    function strip(node, current) {
        /** True for as long as the strip is in the page. */
        let alive = true;
        let selector = current;
        let width = node.clientWidth;

        const settle = () => {
            restTrack(node, selector);
            read(node);
        };
        settle();
        const moved = () => read(node);
        node.addEventListener('scroll', moved, { passive: true });
        const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
            if (node.clientWidth === width) return read(node);
            width = node.clientWidth;
            settle();
        });
        watcher?.observe(node);
        document.fonts?.ready.then(() => {
            if (alive) settle();
        });
        return {
            /** @param {string} next */
            update(next) {
                selector = next;
                window.requestAnimationFrame(() => {
                    if (alive) settle();
                });
            },
            destroy() {
                alive = false;
                watcher?.disconnect();
                node.removeEventListener('scroll', moved);
            }
        };
    }

    /**
     * One step, for the arrows.
     * @param {-1 | 1} direction
     */
    function step(direction) {
        if (track) stepTrack(track, item, direction);
    }
</script>

<div class="carousel {klass}">
    <div class="carousel-track" bind:this={track} use:strip={active}>
        {@render children()}
    </div>
    {#if carries}
        <!-- A button is wider than its mark, to be a mark for a finger as well as for an eye. -->
        <button class="carousel-arrow back" type="button" onclick={() => step(-1)} disabled={!canBack} aria-label={$t('carousel.back')} title={$t('carousel.back')}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                <path d="M9.75 3.25 5 8l4.75 4.75" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        </button>
        <button class="carousel-arrow forward" type="button" onclick={() => step(1)} disabled={!canForward} aria-label={$t('carousel.forward')} title={$t('carousel.forward')}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                <path d="M6.25 3.25 11 8l-4.75 4.75" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        </button>
    {/if}
</div>
