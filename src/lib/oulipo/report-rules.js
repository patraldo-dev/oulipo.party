// src/lib/oulipo/report-rules.js
// The rules of a report: what may be reported, how long a note may be, how
// many a day, and where a page is when it is the page of a room. Pure, like
// the engine: the server (src/lib/server/report.js) and the page
// (src/lib/report.svelte.js) both draw on them.

/** What may be reported: a message of a room's chat, a player of a room, or anything else, with a note. */
export const KINDS = Object.freeze({ message: 'message', player: 'player', other: 'other' });
/** @typedef {(typeof KINDS)[keyof typeof KINDS]} ReportKind */

export const REPORT = Object.freeze({
    /** How long a note may be, in characters. */
    noteChars: 1000,
    /** How long a name may be, as the page sends it. */
    nameChars: 80,
    /** How long the address of a page may be, as the page sends it. */
    pageChars: 160,
    /** The reports one player may send a day. */
    perPlayer: 3,
    /** The reports one address may send a day, guests and members together. */
    perAddress: 8,
    /** The reports the whole site may send a day. */
    perDay: 50
});

/** Whether it names something that may be reported. @param {unknown} value @returns {value is ReportKind} */
export function isReportKind(value) {
    return Object.values(KINDS).includes(/** @type {any} */ (value));
}

/** The games that have rooms: as the database keeps them, and as the report's mail names them — in Spanish, the language of the user who reads it (the titles are each language's since 2026-12-22). */
export const ROOM_GAMES = Object.freeze({ sneak: 'Tramposo', basta: 'Basta', siege: 'Asedio', miroir: 'Espejo', ruleta: 'Ruleta' });
/** @typedef {keyof typeof ROOM_GAMES} RoomGame */

/**
 * The room a page is the page of — its game and its code — or null anywhere
 * else: /sneakle/ABCDE is Sneakle's, /basta/sala/ABCDE Basta's, /miroir/sala/ABCDE
 * Miroir's, /ruleta/sala/ABCDE Ruleta's, /siege/ABCDE Siege's (an earlier day of a
 * siege room is still that room).
 * @param {string} pathname
 * @returns {{ game: RoomGame, code: string } | null}
 */
export function roomOfPath(pathname) {
    const [head, second, third] = String(pathname ?? '').split('/').filter(Boolean);
    if (head === 'sneakle' && second && !third) return { game: 'sneak', code: second };
    if (head === 'basta' && second === 'sala' && third) return { game: 'basta', code: third };
    if (head === 'miroir' && second === 'sala' && third) return { game: 'miroir', code: third };
    if (head === 'ruleta' && second === 'sala' && third) return { game: 'ruleta', code: third };
    if (head === 'siege' && second) return { game: 'siege', code: second };
    return null;
}

/** The address of a room's page. @param {RoomGame} game @param {string} code */
export function roomPath(game, code) {
    return game === 'basta' || game === 'miroir' || game === 'ruleta' ? `/${game}/sala/${code}` : `/${game === 'sneak' ? 'sneakle' : 'siege'}/${code}`;
}

/**
 * A text as a page sends it: one line, whole characters, within `most`.
 * @param {unknown} value
 * @param {number} most
 * @returns {string}
 */
export function clip(value, most) {
    const one = String(value ?? '')
        .normalize('NFC')
        .replace(/\s+/g, ' ')
        .trim();
    return [...one].slice(0, Math.max(0, most)).join('').trim();
}

/** A note as it is sent: one line, within the length allowed. @param {unknown} value */
export const noteText = (value) => clip(value, REPORT.noteChars);
