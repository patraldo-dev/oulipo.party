// src/lib/server/clock.js
// The writing clock on the server (src/lib/oulipo/clock-rules.js). The page
// counts to the times kept here, so a page that comes back finds the clock
// where it was; and a rule of a game that gives way under the clock gives way
// only when a clock is open for that round here, whatever a page may say.
// Each game says which round it means by its own key (a day and a language, a
// step, the id of a round in a room), so a clock is never another round's.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */

import { CLOCK, clockMinutes, clockPhase } from '#lib/oulipo/clock-rules.js';

/**
 * A clock as it is kept: how long the round was given, when its sheet opens
 * (after the count), and when it runs out.
 * @typedef {{ id: string, minutes: number, startsAt: number, endsAt: number }} OpenClock
 */

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The clock a player has open for a round, wherever it stands: still
 * counting, running, or run out and not yet sent. Null when the round has
 * none — and when the table cannot be read, so that a game never stands or
 * falls by its clock.
 * @param {Db} db
 * @param {{ userId: string, game: string, roundKey: string }} round
 * @returns {Promise<OpenClock | null>}
 */
export async function readClock(db, { userId, game, roundKey }) {
    try {
        const row = await db
            .prepare('SELECT id, minutes, starts_at, ends_at FROM writing_clocks WHERE user_id = ? AND game = ? AND round_key = ? AND done_at IS NULL')
            .bind(userId, game, roundKey)
            .first();
        if (!row) return null;
        return {
            id: String(row.id),
            minutes: Number(row.minutes),
            startsAt: Number(row.starts_at),
            endsAt: Number(row.ends_at)
        };
    } catch (error) {
        console.warn('[clock] not read:', reason(error));
        return null;
    }
}

/**
 * Put a round under the clock. A round keeps the clock it has: asking again —
 * a page that came back, a second tab — returns the clock that is open,
 * wherever it stands. Null when the clock cannot be written: the round is
 * then played without one.
 * @param {Db} db
 * @param {{ userId: string, game: string, roundKey: string, minutes?: unknown, now?: number }} input
 * @returns {Promise<OpenClock | null>}
 */
export async function openClock(db, { userId, game, roundKey, minutes, now = Date.now() }) {
    const open = await readClock(db, { userId, game, roundKey });
    if (open) return open;
    const length = clockMinutes(minutes);
    const starts = now + CLOCK.countSeconds * 1000;
    const clock = { id: crypto.randomUUID(), minutes: length, startsAt: starts, endsAt: starts + length * 60_000 };
    try {
        await db
            .prepare('INSERT INTO writing_clocks (id, user_id, game, round_key, minutes, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(clock.id, userId, game, roundKey, length, starts, clock.endsAt)
            .run();
    } catch (error) {
        // Two asks at once: the one that got there first is the round's clock.
        const raced = await readClock(db, { userId, game, roundKey });
        if (raced) return raced;
        console.warn('[clock] not opened:', reason(error));
        return null;
    }
    return clock;
}

/**
 * The clock a round is said to be played under: the one open for it, and only
 * when the ask says so too. Null when the ask came without the clock or none
 * is open — and then every rule of the game stands as ever.
 * @param {Db} db
 * @param {{ userId: string, game: string, roundKey: string, timed: unknown }} input
 * @returns {Promise<OpenClock | null>}
 */
export async function clockOf(db, { userId, game, roundKey, timed }) {
    if (!timed) return null;
    return readClock(db, { userId, game, roundKey });
}

/**
 * Close the clock with its round, once that round has been sent. Nothing
 * happens to a clock already closed.
 * @param {Db} db
 * @param {OpenClock} clock
 * @param {number} [now]
 */
export async function closeClock(db, clock, now = Date.now()) {
    try {
        await db.prepare('UPDATE writing_clocks SET done_at = ? WHERE id = ? AND done_at IS NULL').bind(now, clock.id).run();
    } catch (error) {
        console.warn('[clock] not closed:', reason(error));
    }
}

/**
 * Take the clock off a round before it runs out: the round goes on with the
 * rules of the game as ever.
 * @param {Db} db
 * @param {{ userId: string, game: string, roundKey: string }} round
 * @param {number} [now]
 */
export async function dropClock(db, round, now = Date.now()) {
    try {
        await db
            .prepare('UPDATE writing_clocks SET done_at = ? WHERE user_id = ? AND game = ? AND round_key = ? AND done_at IS NULL')
            .bind(now, round.userId, round.game, round.roundKey)
            .run();
    } catch (error) {
        console.warn('[clock] not dropped:', reason(error));
    }
}

/**
 * Close every clock a player opened on their own for a round: the room has
 * lit one for it, and from then on the round has that clock alone. A clock
 * already closed stays so.
 * @param {Db} db
 * @param {{ game: string, roundKey: string }} round
 * @param {number} [now]
 */
export async function closeRoundClocks(db, round, now = Date.now()) {
    try {
        await db.prepare('UPDATE writing_clocks SET done_at = ? WHERE game = ? AND round_key = ? AND done_at IS NULL').bind(now, round.game, round.roundKey).run();
    } catch (error) {
        console.warn('[clock] not closed:', reason(error));
    }
}

/**
 * What a round played under the clock keeps: the minutes it was given and
 * how many of its seconds went by before it was sent (the whole length when
 * the clock ran out first). Null, both, for a round without the clock.
 * Any clock with its length and its start: a player's own, or a room's.
 * @param {{ minutes: number, startsAt: number } | null} clock
 * @param {number} now
 * @returns {{ timedMinutes: number | null, clockSeconds: number | null }}
 */
export function clockMarks(clock, now) {
    if (!clock) return { timedMinutes: null, clockSeconds: null };
    const used = Math.min(Math.max(0, Math.floor((now - clock.startsAt) / 1000)), clock.minutes * 60);
    return { timedMinutes: clock.minutes, clockSeconds: used };
}

/**
 * A clock as the page takes it: the times, where it stands, and the server's
 * own now, so the page counts to the server's clock and not to its own.
 * @param {OpenClock | null} clock
 * @param {number} now
 */
export function clockView(clock, now) {
    if (!clock) return { clock: null, serverNow: now };
    return {
        clock: { minutes: clock.minutes, startsAt: clock.startsAt, endsAt: clock.endsAt, phase: clockPhase(clock, now) },
        serverNow: now
    };
}
