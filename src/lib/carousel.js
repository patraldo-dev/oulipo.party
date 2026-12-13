// src/lib/carousel.js
// A carousel's strip: where it rests, and one step to either side. The
// arithmetic is pure, and two thin hands read a strip in the page. They touch
// nothing from this file: `restTrack` is written into a page as a script of its
// own, so that it runs before anything is painted.
//
// Nothing is left blank at either end. A strip rests at its start, unless the
// page's own thing would be cut there — then just far enough along for it to
// be seen whole — and at its end the last thing stands flush with the rest.

/**
 * Where a strip rests. `left` and `right` are where the page's own thing
 * begins and ends, counted from the edge the strip scrolls from; `view` is how
 * much of it is shown; `most` is how far it can be scrolled.
 * @param {number} left
 * @param {number} right
 * @param {number} view
 * @param {number} most
 * @returns {number}
 */
export function restScroll(left, right, view, most) {
    if (left >= 0 && right <= view + 1) return 0;
    return Math.max(0, Math.min(most, right - view));
}

/**
 * One step along a strip. `places` are the positions where each thing stands
 * first, in order; `current` is where the strip is.
 * @param {number[]} places
 * @param {number} current
 * @param {-1 | 1} direction
 * @param {number} most
 * @returns {number}
 */
export function stepScroll(places, current, direction, most) {
    const at = Math.max(0, Math.min(most, current));
    if (direction > 0) {
        const next = places.find((place) => place > at + 1);
        return next === undefined ? most : Math.min(next, most);
    }
    const before = [...places].reverse().find((place) => place < at - 1);
    return before === undefined ? 0 : Math.max(0, before);
}

/**
 * Put a strip in the page where it rests: its start, or just far enough along
 * for the page's own thing to be seen whole. It says so by marking the strip
 * placed — the stylesheet keeps a strip that is not placed yet unseen.
 *
 * It stands on its own, with nothing from this file (the same arithmetic as
 * `restScroll`, written out), because a page carries it as a script of its own
 * right after its strip: it runs while the browser is still reading the page,
 * so that the strip is never first drawn at its beginning, to jump a beat
 * later.
 * @param {HTMLElement} track
 * @param {string} active
 */
export function restTrack(track, active) {
    track.classList.add('placed');
    track.scrollLeft = 0;
    const mine = /** @type {HTMLElement | null} */ (track.querySelector(active));
    if (!mine || track.scrollWidth <= track.clientWidth + 1) return;
    // What is shown of the strip, short of the air it keeps at its end.
    const view = track.clientWidth - (parseFloat(getComputedStyle(track).paddingRight) || 0);
    // The thing's far edge, counted from the edge the strip scrolls from.
    const right = mine.getBoundingClientRect().right - track.getBoundingClientRect().left;
    const most = track.scrollWidth - track.clientWidth;
    track.scrollLeft = Math.max(0, Math.min(most, right - view));
}

/**
 * Move a strip one thing along: the next thing comes to stand where the first
 * visible one does, or the one before it comes back.
 * @param {HTMLElement} track
 * @param {string} item
 * @param {-1 | 1} direction
 */
export function stepTrack(track, item, direction) {
    const edge = track.getBoundingClientRect().left;
    const lead = parseFloat(getComputedStyle(track).paddingLeft) || 0;
    const most = track.scrollWidth - track.clientWidth;
    /** @type {number[]} */
    const places = [];
    for (const thing of /** @type {NodeListOf<HTMLElement>} */ (track.querySelectorAll(item))) {
        // Where the thing is laid down, not where it is drawn: the page's own thing stands enlarged.
        const grown = (thing.getBoundingClientRect().width - thing.offsetWidth) / 2;
        places.push(thing.getBoundingClientRect().left + grown - edge + track.scrollLeft - lead);
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: stepScroll(places, track.scrollLeft, direction, most), behavior: still ? 'auto' : 'smooth' });
}
