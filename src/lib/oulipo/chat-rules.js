// src/lib/oulipo/chat-rules.js
// The rules of a room's chat: how long a message may be, how it is kept as
// plain text, how fast one may write, and how long a quiet room's chat stays.
// Pure, like the engine: the server (src/lib/server/chat.js) and the page
// both draw on them.
export const CHAT = Object.freeze({
    /** How long a message may be, in characters. */
    maxChars: 240,
    /** The least time between two messages of one player, in milliseconds. */
    paceMs: 1500,
    /** The most one player may write in a minute. */
    perMinute: 30,
    /** How long a room may go unasked before its chat is taken to be over, in minutes. */
    quietMinutes: 15,
    /** How often a page asks after the chat, in milliseconds. */
    pollMs: 3000,
    /** Messages a page is given at a time. */
    page: 50,
    /** How many a page keeps on the screen. */
    kept: 120,
    /** How often the server writes down that a room was asked after, in milliseconds. */
    touchedMs: 30000
});

/**
 * A message as it is kept: letters, digits, spaces and the common marks of a
 * sentence in the three languages — and nothing else: no bracket, no slash,
 * no sign a page could take for a link, a tag or a mark-up. One line, within
 * the length allowed.
 * @param {unknown} value
 * @returns {string}
 */
export function chatText(value) {
    return String(value ?? '')
        .normalize('NFC')
        .replace(/[^\p{L}\p{N} '’\-–—.,!?;:()«»“”"…¿¡]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, CHAT.maxChars)
        .trim();
}
