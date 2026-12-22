// src/lib/announce.js
// What the page does when something happens in a game, beyond its words: a
// wave that washes down when a sheet opens, the tiles of a result that come
// in turning, a shower of colour on a first place — and the sounds that go
// with the last two. The layout draws them; any part of the site may call.
// Nothing here holds a player's words. With "reduce motion" chosen in the
// system, the page stays still and only the sounds remain, muted or not.

import { ring } from './sound.js';

/** The names of the two moments the layout listens for. */
export const WAVE = 'oulipo:wave';
export const CELEBRATE = 'oulipo:celebrate';

/** A result that is on the page this soon after it was arrived at was already there: it is not announced. */
export const ARRIVE_MS = 2500;

/** Whether the player asked the system for no movement. */
export function still() {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A sheet opened: a wave of pastel goes down the page. */
export function sheetOpened() {
    if (still()) return;
    window.dispatchEvent(new Event(WAVE));
}

/** A first place: the score's tile takes the bee's gold, a shower falls, and four notes rise. @param {Element | null} [tile] */
export function celebrate(tile) {
    const gold = tile ?? document.querySelector('.game-page .tiles .tile.score');
    gold?.classList.add('won');
    if (!still()) window.dispatchEvent(new Event(CELEBRATE));
    ring('win');
}

// ── results ──────────────────────────────────────────────────────────────────
/** When the page the player is on was arrived at. */
let since = performance.now();

/** To be said by the layout each time a page is arrived at. */
export function arrivedHere() {
    since = performance.now();
}

/** Whether a result that comes now was already on the page when it was arrived at. */
export function justArrived(now = performance.now()) {
    return now - since < ARRIVE_MS;
}

/**
 * A result has come onto the page: its tiles (`dl.tiles`) turn in, one by
 * one. When the page was open already and is in view, it is heard: three
 * notes for a result, and for a first place — said by the page with
 * `data-win="true"` on the result — the gold, the shower and four. A medal
 * that is no first place — `data-win="medal"` — is a chord, and no shower.
 * A result without tiles (a table, a list of words) may carry `data-win` alone.
 * @param {Element} el what came
 * @param {number} [now]
 */
export function resultCame(el, now = performance.now()) {
    const tiles = el.matches('dl.tiles');
    if (tiles) el.classList.add('turn');
    // A page says "this is a result" with `data-win`, true for a first place, false for any other.
    const win = el.getAttribute('data-win');
    if ((!tiles && win === null) || justArrived(now) || typeof document === 'undefined' || document.hidden) return;
    if (win === 'true') celebrate(el.querySelector('.tile.score'));
    else if (win === 'medal') ring('medal');
    else ring('resolve');
}

/**
 * To be started once by the layout: watches for what a result brings. A
 * page that comes to an old result finds it still; one that is open when the
 * result comes sees it arrive.
 * @returns {() => void} to stop watching
 */
export function watchResults() {
    const seen = new WeakSet();
    const THE_RESULT = 'dl.tiles, [data-win]';
    const observer = new MutationObserver((changes) => {
        for (const change of changes) {
            for (const node of change.addedNodes) {
                if (!(node instanceof Element)) continue;
                const found = [...node.querySelectorAll(THE_RESULT)];
                // The node itself may be the result, and comes before what it holds.
                if (node.matches(THE_RESULT)) found.unshift(node);
                for (const el of found) {
                    if (seen.has(el)) continue;
                    seen.add(el);
                    resultCame(el);
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
}

// ── the room ─────────────────────────────────────────────────────────────────
/** What a page has already seen locked, in the round it is looking at. @typedef {{ round: string, ids: Set<string> }} LockedSeen */

/** A page that has seen nobody lock anything. @returns {LockedSeen} */
export function nothingLocked() {
    return { round: '', ids: new Set() };
}

/**
 * The names of the others who locked a piece since the page last looked.
 * What was already locked when the page arrived, or when the round changed,
 * is silent: only what comes while the page is open is said. The page keeps
 * the memory; this brings it up to date.
 * @param {{ userId: string, name: string, locked: boolean, mine?: boolean }[]} players
 * @param {LockedSeen} seen
 * @param {string} round
 * @param {number} [now]
 * @returns {string[]}
 */
export function newlyLocked(players, seen, round, now = performance.now()) {
    if (round !== seen.round) {
        seen.round = round;
        seen.ids.clear();
    }
    const arrived = justArrived(now);
    const said = [];
    for (const one of players) {
        if (!one.locked || seen.ids.has(one.userId)) continue;
        seen.ids.add(one.userId);
        if (!one.mine && !arrived) said.push(one.name);
    }
    return said;
}
