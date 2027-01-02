// src/lib/oulipo/ruleta-wheel.js
// The wheel as the pages draw it: nine slices of forty degrees from the top,
// clockwise, a peg at the edge of each, and the pointer over the top — a flap
// the pegs strike as they pass. The server draws the slice (ruleta.js for the
// daily, ruleta-room.js for a room); the wheel only turns here, for the eye —
// as the wheel of a fairground does: pushed, it gathers speed for a moment and
// then only slows, a long way through its last slices. Pure, and shared by
// both pages (RuletaWheel.svelte turns it by spinFraction).

import { SLICES } from './ruleta-rules.js';

/** What each slice of the wheel carries, upright over it; the legend under the wheel names it. */
export const SLICE_MARKS = Object.freeze(['A', 'Z', 'K', 'OULIPO', '≠E', '★', '×2', '?', '∅']);

/** The degrees of a slice, and from one peg to the next. */
export const SLICE_DEG = 360 / SLICES.length;

/**
 * How the wheel turns. `ms`: how long it takes from the push to its rest.
 * `push`: the part of that time the push lasts — the wheel gathers speed,
 * then only slows. `drag`: how it slows — its speed falls with the time
 * left raised to this; 1 is an even slowing to a stop, and more is a longer
 * way through the last slices. `turns`: the whole turns it makes at the very
 * least, so that no two stops look alike and the slowing may be seen.
 * (Until 2027-01-01: 2.8 seconds, two turns, and ticks of their own on a
 * timer; since then the ticks are the pegs passing, and the wheel is a
 * player's own spin come out to the middle of the screen.)
 */
export const SPIN = Object.freeze({ ms: 4600, push: 0.06, drag: 1.3, turns: 4 });

/** How long the wheel takes to come to rest: the pages wait for it. */
export const SPIN_MS = SPIN.ms;

/** How long the wheel stands out, big, once it has come to rest, before it goes back into its place. */
export const REST_MS = 650;

/** The wheel's speed at a moment of its turn, as it is before it is scaled: nothing before the push has taken, then what the drag leaves. @param {number} u */
const speed = (u) => (u < SPIN.push ? (u / SPIN.push) ** 2 : 1) * (1 - u) ** SPIN.drag;

/** How far the wheel has gone at moments of its turn, in a table of so many steps, so that a page asks nothing hard sixty times a second. */
const STEPS = 2400;
const GONE = (() => {
    /** @type {number[]} */
    const gone = [0];
    for (let at = 1; at <= STEPS; at++) gone[at] = gone[at - 1] + speed((at - 0.5) / STEPS);
    const whole = gone[STEPS];
    return gone.map((one) => one / whole);
})();

/**
 * How far the wheel has gone of its whole turn, from 0 to 1, at the `u`th
 * part of its time: the push, then the slowing. Pure.
 * @param {number} u
 * @returns {number}
 */
export function spinFraction(u) {
    if (!(u > 0)) return 0;
    if (u >= 1) return 1;
    const at = u * STEPS;
    const floor = Math.floor(at);
    return GONE[floor] + (GONE[floor + 1] - GONE[floor]) * (at - floor);
}

/**
 * The pegs the wheel has passed from where it stood to where it is drawn:
 * one at the edge of every slice. A page strikes the flap once for each.
 * @param {number} from
 * @param {number} drawn
 * @returns {number}
 */
export const pegsPassed = (from, drawn) => Math.floor(drawn / SLICE_DEG) - Math.floor(from / SLICE_DEG);

/** How far the wheel must stand for a slice to be under the pointer: its middle brought to the top. @param {string} slice */
export function angleOf(slice) {
    const at = SLICES.findIndex((one) => one.id === slice);
    return at < 0 ? 0 : (360 - (at * SLICE_DEG + SLICE_DEG / 2)) % 360;
}

/** The same, a little off the exact middle, so that no two stops are alike. @param {string} slice */
export const angleTo = (slice) => angleOf(slice) + Math.random() * 18 - 9;

/** The place of a slice in the wheel, from one: its colour. @param {string} slice */
export const colourOf = (slice) => SLICES.findIndex((one) => one.id === slice) + 1;

/**
 * How far the wheel must stand to come to `target` from where it stands:
 * never a shorter way back — SPIN.turns whole turns ahead at the least.
 * @param {number} standing
 * @param {number} target
 */
export const turnTo = (standing, target) => standing + 360 * SPIN.turns + ((((target - (standing % 360)) % 360) + 360) % 360);
