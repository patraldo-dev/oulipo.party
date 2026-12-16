// src/lib/oulipo/voice-rules.js
// The voice of a room, in numbers: how many may be in it at once, how long a
// page that stops asking is still counted as there, how often a page asks
// after who is in the voice, and how long the servers that carry the voice
// let a browser in.
export const VOICE = Object.freeze({
    /** In the voice of one room at once, this player with the others. */
    most: 8,
    /** A page that has not asked after the voice for this long is gone from it. */
    awayMs: 60_000,
    /** How often a page asks after who is in the voice: often while it is in the voice, seldom while it only looks. */
    pollMs: 3000,
    idlePollMs: 10_000,
    /** How long the servers that carry the voice admit a browser: a call is not longer than this without asking again. */
    ttlSeconds: 3600,
    /** How soon the same player may ask the servers again, that a page which repeats itself does not spend calls. */
    paceMs: 1500,
    /** A page hidden this long leaves the voice, and comes back when it is shown again. */
    hiddenMs: 30_000
});
