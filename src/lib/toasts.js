// src/lib/toasts.js
// What the page says for a moment at its foot: a piece locked in the room,
// the clock stopped, a ruling of Gulliver's. One list, so that any part of
// the site may say a thing, and the layout draws it once.
import { writable } from 'svelte/store';

/** 'good' and 'bad' are for what came out well or ill for the player; 'gold' for a first place. @typedef {'info' | 'good' | 'bad' | 'gold'} Kind */
/** @typedef {{ id: number, text: string, kind: Kind, leaving: boolean }} Toast */

/** How long a toast stands before it leaves. */
export const TOAST_MS = 4200;
/** How long it takes to go. */
export const LEAVE_MS = 240;
/** How many may stand at once; the oldest makes room. */
export const AT_MOST = 3;

const { subscribe, update } = writable(/** @type {Toast[]} */ ([]));
let serial = 0;

/** The toasts on the page, oldest first. */
export const toasts = { subscribe };

/**
 * Say it at the foot of the page. The text is drawn as text, never as markup.
 * @param {string} text
 * @param {Kind} [kind]
 * @returns {number} its number, to let it go before its time; 0 for nothing said
 */
export function toast(text, kind = 'info') {
    const said = String(text ?? '').trim();
    if (!said) return 0;
    const id = ++serial;
    update((list) => [...list.slice(-(AT_MOST - 1)), { id, text: said, kind, leaving: false }]);
    setTimeout(() => leave(id), TOAST_MS);
    return id;
}

/** Let one go now; it fades and is taken off. @param {number} id */
export function leave(id) {
    update((list) => list.map((one) => (one.id === id && !one.leaving ? { ...one, leaving: true } : one)));
    setTimeout(() => update((list) => list.filter((one) => one.id !== id)), LEAVE_MS);
}
