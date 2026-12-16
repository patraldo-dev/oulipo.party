<!-- src/lib/components/Confetti.svelte
     A shower of colour for a first place: a few dozen round drops in the
     site's pastels, falling once and gone. Nothing here takes a touch. Sent
     by announce.js, and only when the player did not ask for no movement. -->
<script>
    import { onMount } from 'svelte';
    import { CELEBRATE } from '#lib/announce.js';

    /** How many drops, and how long before they are taken off the page. */
    const DROPS = 30;
    const GONE_MS = 2300;
    const COLOURS = ['#9ec2ff', '#f7da21', '#b5e0d5', '#f0a198', '#cbb2e8'];

    /** @typedef {{ left: number, delay: number, size: number, turn: number, drift: number, colour: string }} Drop */

    /** @type {Drop[]} */
    let drops = $state([]);
    /** @type {ReturnType<typeof setTimeout>} */
    let timer;

    onMount(() => {
        const go = () => {
            clearTimeout(timer);
            drops = Array.from({ length: DROPS }, (_, i) => ({
                left: Math.random() * 100,
                delay: Math.random() * 0.45,
                size: 7 + Math.random() * 8,
                turn: (Math.random() - 0.5) * 540,
                drift: (Math.random() - 0.5) * 9,
                colour: COLOURS[i % COLOURS.length]
            }));
            timer = setTimeout(() => (drops = []), GONE_MS);
        };
        window.addEventListener(CELEBRATE, go);
        return () => {
            window.removeEventListener(CELEBRATE, go);
            clearTimeout(timer);
        };
    });
</script>

{#if drops.length}
    <div class="shower" aria-hidden="true">
        {#each drops as one, i (i)}
            <span
                style="left: {one.left}%; width: {one.size}px; height: {one.size}px; background: {one.colour}; animation-delay: {one.delay}s; --turn: {one.turn}deg; --drift: {one.drift}rem"
            ></span>
        {/each}
    </div>
{/if}

<style>
    /* Over the page, under the toasts. */
    .shower {
        position: fixed;
        inset: 0;
        z-index: 45;
        overflow: hidden;
        pointer-events: none;
    }
    span {
        position: absolute;
        top: -3vh;
        border-radius: 50%;
        opacity: 0;
        animation: drop 1.7s ease-in both;
    }
    @keyframes drop {
        0% {
            opacity: 0;
            transform: translate(0, 0) rotate(0);
        }
        8% {
            opacity: 1;
        }
        100% {
            opacity: 0;
            transform: translate(var(--drift), 108vh) rotate(var(--turn));
        }
    }
</style>
