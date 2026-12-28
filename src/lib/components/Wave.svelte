<!-- src/lib/components/Wave.svelte
     A wave of pastel that washes down the page when a sheet opens. It covers
     nothing for long, it takes no touch, and it is not there at all when the
     player asked the system for no movement. Sent by announce.js. -->
<script>
    import { onMount } from 'svelte';
    import { WAVE } from '#lib/announce.js';

    /** How long the wave takes to go down the page. */
    const DOWN_MS = 1250;

    let playing = $state(false);
    /** @type {ReturnType<typeof setTimeout>} */
    let timer;

    onMount(() => {
        /** The frame the wave is drawn again on, to be let go with the page. @type {number} */
        let frame = 0;
        /** Once more, from the top. */
        const go = () => {
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            playing = false;
            // Drawn again on the next frame, so that the wave starts over.
            frame = requestAnimationFrame(() => {
                playing = true;
                timer = setTimeout(() => (playing = false), DOWN_MS + 100);
            });
        };
        window.addEventListener(WAVE, go);
        return () => {
            window.removeEventListener(WAVE, go);
            cancelAnimationFrame(frame);
            clearTimeout(timer);
        };
    });
</script>

{#if playing}
    <div class="wave-layer" aria-hidden="true">
        <div class="crest"></div>
        <div class="wave"></div>
    </div>
{/if}

<style>
    /* Over the page, under the clock's veil, and never in the way of a touch. */
    .wave-layer {
        position: fixed;
        inset: 0;
        z-index: 35;
        overflow: hidden;
        pointer-events: none;
    }
    /* Two lenses of colour, the thinner one ahead: the front of a wave going down. */
    .crest,
    .wave {
        position: absolute;
        left: -20%;
        width: 140%;
        animation: wave-down 1.25s cubic-bezier(0.45, 0.05, 0.35, 1) both;
    }
    .crest {
        top: 0;
        height: 12vh;
        border-radius: 50% / 100%;
        background: rgba(247, 218, 33, 0.3);
    }
    .wave {
        top: 0;
        height: 44vh;
        border-radius: 50% / 26%;
        background: linear-gradient(180deg, rgba(158, 194, 255, 0) 0%, rgba(158, 194, 255, 0.5) 26%, rgba(181, 224, 213, 0.55) 58%, rgba(203, 178, 232, 0.4) 84%, rgba(203, 178, 232, 0) 100%);
    }
    @keyframes wave-down {
        from {
            transform: translateY(-14vh);
        }
        to {
            transform: translateY(114vh);
        }
    }
</style>
