<!-- src/lib/components/RuletaWheel.svelte
     The wheel of restrictions as the eye has it: eight slices of forty-five
     degrees, a mark upright over each wherever the wheel stops, and the
     pointer over the top. The server draws the slice (ruleta.js for the
     daily, ruleta-room.js for a room); the wheel only turns here. `turns` is
     how far it stands, clockwise, in degrees; `still` gives it a place
     without turning to it. The daily and the rooms turn the same wheel. -->
<script>
    import { SLICES } from '#lib/oulipo/ruleta-rules.js';
    import { SLICE_MARKS } from '#lib/oulipo/ruleta-wheel.js';

    let {
        /** How far the wheel stands, clockwise, in degrees. */
        turns = 0,
        /** The wheel is given a place without turning to it. */
        still = false
    } = $props();

    // Eight slices of forty-five degrees from the top, clockwise.
    const DEG = Math.PI / 180;
    /** A point of the wheel: `deg` from the top, clockwise, and `r` from its centre. @param {number} deg @param {number} r @returns {[number, number]} */
    const pointAt = (deg, r) => [110 + r * Math.sin(deg * DEG), 110 - r * Math.cos(deg * DEG)];
    /** The slice `at` of the wheel as a path. @param {number} at */
    function wedge(at) {
        const [x0, y0] = pointAt(at * 45, 100);
        const [x1, y1] = pointAt((at + 1) * 45, 100);
        return `M110 110 L${x0} ${y0} A100 100 0 0 1 ${x1} ${y1} Z`;
    }
    /** How far a slice's middle stands from the top before the wheel turns: its mark is set over it by the same turn as the wheel's. @param {number} at */
    const markTurn = (at) => at * 45 + 22.5 + turns;
</script>

<div class="ruleta-wheel">
    <svg class="ruleta-disc" class:still viewBox="0 0 220 220" style="transform: rotate({turns}deg)" aria-hidden="true">
        {#each SLICES as one, at (one.id)}
            <path d={wedge(at)} fill={`var(--ruleta-c-${at + 1})`} />
        {/each}
        <circle class="ruleta-hub" cx="110" cy="110" r="15" />
    </svg>
    {#each SLICES as one, at (one.id)}
        <!-- Turned with its slice about the wheel's centre, carried out along it, and turned back about itself: upright wherever the wheel stops. -->
        <span class="ruleta-mark ruleta-mark-{at + 1}" class:still style="transform: rotate({markTurn(at)}deg) translateY(calc(var(--ruleta-wheel) * -0.264)) rotate({-markTurn(at)}deg)" aria-hidden="true">{SLICE_MARKS[at]}</span>
    {/each}
    <svg class="ruleta-pointer" viewBox="0 0 24 30" aria-hidden="true"><path d="M1 1H23L12 29Z" /></svg>
</div>
