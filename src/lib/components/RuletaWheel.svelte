<!-- src/lib/components/RuletaWheel.svelte
     The wheel of restrictions as the eye has it: nine slices, a mark upright
     over each wherever the wheel stops, a peg at the edge of each, and the
     pointer over the top — a flap the pegs strike as they pass. The server
     draws the slice (ruleta.js for the daily, ruleta-room.js for a room); the
     wheel only turns here, as the wheel of a fairground does: pushed, it
     gathers speed for a moment and then only slows (ruleta-wheel.js: SPIN),
     and each peg that passes strikes the flap, which the page hears (`onpeg`).
     `turns` is how far the wheel stands, clockwise, in degrees; `still`
     gives it a place without turning to it.
     `pop` is for a player's own spin: the wheel comes out of its place to
     the middle of the screen while the server draws, turns there, and goes
     back into its place when the page says (`caption` stands under it, big,
     once the last slices pass). While it is away its place keeps its size,
     and the wheel is on the page once only: there, or here. The daily and
     the rooms turn the same wheel. -->
<script>
    import { untrack } from 'svelte';
    import { SLICES } from '#lib/oulipo/ruleta-rules.js';
    import { SLICE_DEG, SLICE_MARKS, SPIN_MS, spinFraction } from '#lib/oulipo/ruleta-wheel.js';

    /** What the wheel says under itself while it stands out: the slice's name, its note, and the place of its colour from one. @typedef {{ name: string, note: string, colour: number }} Caption */

    /**
     * @type {{
     *   turns?: number,
     *   still?: boolean,
     *   pop?: boolean,
     *   caption?: Caption | null,
     *   onpeg?: () => void,
     *   onrest?: () => void,
     *   onleave?: () => void
     * }}
     */
    let { turns = 0, still = false, pop = false, caption = null, onpeg, onrest, onleave } = $props();

    // Nine slices from the top, clockwise, a peg at the edge of each.
    const DEG = Math.PI / 180;
    /** A point of the wheel: `deg` from the top, clockwise, and `r` from its centre. @param {number} deg @param {number} r @returns {[number, number]} */
    const pointAt = (deg, r) => [110 + r * Math.sin(deg * DEG), 110 - r * Math.cos(deg * DEG)];
    /** The slice `at` of the wheel as a path. @param {number} at */
    function wedge(at) {
        const [x0, y0] = pointAt(at * SLICE_DEG, 100);
        const [x1, y1] = pointAt((at + 1) * SLICE_DEG, 100);
        return `M110 110 L${x0} ${y0} A100 100 0 0 1 ${x1} ${y1} Z`;
    }
    /** The peg at the edge where the slice `at` begins. @param {number} at @returns {[number, number]} */
    const pegAt = (at) => pointAt(at * SLICE_DEG, 95);

    /** How far the wheel is drawn, clockwise, in degrees: on its way to `turns` while it turns. */
    let shown = $state(untrack(() => turns));
    /** The flap was struck: it gives, and springs back. */
    let struck = $state(false);
    let spring = 0;
    /** The last slices are passing: the wheel may say under itself what it came to. */
    let late = $state(false);
    /** The wheel is away from its place, in the middle of the screen, and on its way back. */
    let away = $state(false);
    let receding = $state(false);
    /** @type {HTMLElement | null} */
    let home = $state(null);
    /** @type {HTMLElement | null} */
    let stage = $state(null);

    /** How far a slice's middle stands from the top as the wheel is drawn: its mark is set over it by the same turn as the wheel's. @param {number} at */
    const markTurn = (at) => at * SLICE_DEG + SLICE_DEG / 2 + shown;

    // The turn: pushed, gathering speed, then slowing — and the flap struck by each peg that passes.
    $effect(() => {
        const target = turns;
        const atOnce = still;
        const from = untrack(() => shown);
        if (atOnce || Math.abs(target - from) < 1) {
            late = false;
            shown = target;
            return;
        }
        let pegs = Math.floor(from / SLICE_DEG);
        let frame = 0;
        late = false;
        const began = performance.now();
        const step = (/** @type {number} */ now) => {
            const u = Math.min(1, (now - began) / SPIN_MS);
            shown = from + (target - from) * spinFraction(u);
            const passed = Math.floor(shown / SLICE_DEG);
            if (passed !== pegs) {
                pegs = passed;
                struck = true;
                window.clearTimeout(spring);
                spring = window.setTimeout(() => (struck = false), 70);
                onpeg?.();
            }
            if (u >= 0.8) late = true;
            if (u < 1) frame = window.requestAnimationFrame(step);
            else onrest?.();
        };
        frame = window.requestAnimationFrame(step);
        return () => window.cancelAnimationFrame(frame);
    });

    // The wheel comes out of its place whenever the page asks for it, and was not out already.
    $effect(() => {
        if (pop && !away) {
            receding = false;
            away = true;
        }
    });

    // Out of its place: the wheel's first frame is the place it stands in, and it grows from there.
    $effect(() => {
        const big = stage;
        const place = home;
        if (!pop || !big || !place || receding) return;
        const from = place.getBoundingClientRect();
        const to = big.getBoundingClientRect();
        const dx = from.left + from.width / 2 - (to.left + to.width / 2);
        const dy = from.top + from.height / 2 - (to.top + to.height / 2);
        big.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both' });
    });

    // Back into its place when the page says so: its last frame is the place, and the wheel is drawn there again.
    $effect(() => {
        const big = stage;
        const place = home;
        if (pop || !away || receding || !big || !place) return;
        receding = true;
        const from = place.getBoundingClientRect();
        const to = big.getBoundingClientRect();
        const dx = from.left + from.width / 2 - (to.left + to.width / 2);
        const dy = from.top + from.height / 2 - (to.top + to.height / 2);
        const back = big.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }], { duration: 380, easing: 'cubic-bezier(.45,.05,.55,.95)', fill: 'both' });
        back.onfinish = () => {
            receding = false;
            away = false;
            onleave?.();
        };
    });

    /** The screen that holds the big wheel is carried to the body of the page, so that nothing above the wheel's place may hold it back. @param {HTMLElement} node */
    function portal(node) {
        document.body.appendChild(node);
        return {
            destroy() {
                node.remove();
            }
        };
    }
</script>

{#snippet disc()}
    <svg class="ruleta-disc" class:still viewBox="0 0 220 220" style="transform: rotate({shown}deg)" aria-hidden="true">
        {#each SLICES as one, at (one.id)}
            <path d={wedge(at)} fill={`var(--ruleta-c-${at + 1})`} />
        {/each}
        {#each SLICES as one, at (one.id)}
            {@const [x, y] = pegAt(at)}
            <circle class="ruleta-peg" cx={x} cy={y} r="3.2" />
        {/each}
        <circle class="ruleta-hub" cx="110" cy="110" r="15" />
    </svg>
    {#each SLICES as one, at (one.id)}
        <!-- Turned with its slice about the wheel's centre, carried out along it, and turned back about itself: upright wherever the wheel stops. -->
        <span class="ruleta-mark ruleta-mark-{at + 1}" class:still style="transform: rotate({markTurn(at)}deg) translateY(calc(var(--ruleta-wheel) * -0.264)) rotate({-markTurn(at)}deg)" aria-hidden="true">{SLICE_MARKS[at]}</span>
    {/each}
    <!-- The flap: struck by each peg that passes, it gives and springs back. -->
    <svg class="ruleta-pointer" class:struck viewBox="0 0 24 30" aria-hidden="true"><path d="M1 1H23L12 29Z" /></svg>
{/snippet}

<!-- The wheel's place: it keeps its size while the wheel is away. -->
<div class="ruleta-wheel" class:away bind:this={home}>
    {#if !away}{@render disc()}{/if}
</div>

{#if away}
    <!-- A player's own spin: the wheel stands out over the whole screen, and says under itself what it came to. The page's own line says it too, for whoever does not see. -->
    <div class="ruleta-pop" class:receding use:portal aria-hidden="true">
        <div class="ruleta-wheel-big" bind:this={stage}>
            {@render disc()}
            {#if caption && (late || receding)}
                <p class="ruleta-pop-says">
                    <i style="background: var(--ruleta-c-{caption.colour})" aria-hidden="true"></i><strong>{caption.name}</strong>
                    <span>{caption.note}</span>
                </p>
            {/if}
        </div>
    </div>
{/if}
