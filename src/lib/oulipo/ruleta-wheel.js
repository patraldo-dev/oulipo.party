// src/lib/oulipo/ruleta-wheel.js
// The wheel as the pages draw it: eight slices of forty-five degrees from the
// top, clockwise, and the pointer over the top. The server draws the slice
// (ruleta.js for the daily, ruleta-room.js for a room); the wheel only turns
// here, for the eye. Pure, and shared by both pages (RuletaWheel.svelte).

import { SLICES } from './ruleta-rules.js';

/** What each slice of the wheel carries, upright over it; the legend under the wheel names it. */
export const SLICE_MARKS = Object.freeze(['A', 'Z', 'K', 'OULIPO', '≠E', '★', '×2', '?']);

/** How long the wheel takes to come to rest, and a breath after it. */
export const SPIN_MS = 2800;

/** How far the wheel must stand for a slice to be under the pointer: its middle brought to the top. @param {string} slice */
export function angleOf(slice) {
    const at = SLICES.findIndex((one) => one.id === slice);
    return at < 0 ? 0 : 360 - (at * 45 + 22.5);
}

/** The same, a little off the exact middle, so that no two stops are alike. @param {string} slice */
export const angleTo = (slice) => angleOf(slice) + Math.random() * 18 - 9;

/** The place of a slice in the wheel, from one: its colour. @param {string} slice */
export const colourOf = (slice) => SLICES.findIndex((one) => one.id === slice) + 1;

/**
 * How far the wheel must stand to come to `target` from where it stands:
 * never a shorter way back — at least two whole turns ahead.
 * @param {number} standing
 * @param {number} target
 */
export const turnTo = (standing, target) => standing + 720 + ((((target - (standing % 360)) % 360) + 360) % 360);
