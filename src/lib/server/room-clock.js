// src/lib/server/room-clock.js
// The clock of a room (src/lib/oulipo/clock-rules.js: ROOM_CLOCK). One clock
// for every sheet of a round in Sneakle or in Siege, lit by anyone at the
// table and kept on the round itself, as a Basta room keeps its minute. The
// server alone reads it: a round that has one was written under it, whatever
// a page says, and every rule that gives way under the clock gives way.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {ReturnType<import('#lib/oulipo/clock-rules.js').roomClockOf>} RoomClock */

import { CLOCK, ROOM_CLOCK, clockMinutes, clockPhase, roomClockOf } from '#lib/oulipo/clock-rules.js';
import { DuelError } from './oulipo-duel.js';

/**
 * Light the clock of a round for everyone in the room. A round takes one
 * clock and keeps it: lit again, the answer is that someone already did.
 * @param {Db} db
 * @param {string} rounds The game's table of rounds
 * @param {string} roundId
 * @param {{ userId: string, minutes: unknown, now?: number }} input
 * @returns {Promise<RoomClock>}
 */
export async function lightRoomClock(db, rounds, roundId, { userId, minutes, now = Date.now() }) {
    const length = clockMinutes(minutes);
    const startsAt = now + CLOCK.countSeconds * 1000;
    const endsAt = startsAt + length * 60_000;
    const saved = await db
        .prepare(
            `UPDATE ${rounds} SET clock_minutes = ?, clock_starts_at = ?, clock_ends_at = ?, clock_by = ?, updated_at = datetime('now')
              WHERE id = ? AND clock_minutes IS NULL AND status = 'writing'`
        )
        .bind(length, new Date(startsAt).toISOString(), new Date(endsAt).toISOString(), userId, roundId)
        .run();
    // Two at the table lit it at once: the one that got there first lit the room's clock.
    if (saved.meta?.changes !== 1) throw new DuelError(409, 'clock_room_taken');
    return { minutes: length, startsAt, endsAt, by: userId, stoppedBy: null };
}

/**
 * Stop the clock of a round while it runs: it ends at this instant for every
 * sheet, and the round keeps who stopped it. Once — two who stopped it
 * together, the one who got there first stopped the clock of the room — and
 * never after it ran out by itself.
 * @param {Db} db
 * @param {string} rounds The game's table of rounds
 * @param {string} roundId
 * @param {{ userId: string, now?: number }} input
 */
export async function stopRoomClock(db, rounds, roundId, { userId, now = Date.now() }) {
    const at = new Date(now).toISOString();
    const saved = await db
        .prepare(
            `UPDATE ${rounds} SET clock_ends_at = ?, clock_stopped_by = ?, updated_at = datetime('now')
              WHERE id = ? AND status = 'writing' AND clock_minutes IS NOT NULL AND clock_stopped_by IS NULL AND clock_ends_at > ?`
        )
        .bind(at, userId, roundId, at)
        .run();
    if (saved.meta?.changes !== 1) throw new DuelError(409, 'clock_room_stopped');
}

/**
 * Put out the clock of a round before its sheet opens. Only then — and not
 * in the last seconds of the count, when every sheet has heard of the clock
 * and could not hear of its going in time — and only by whoever lit it, or
 * whoever runs the room, where a room has someone who does.
 * @param {Db} db
 * @param {string} rounds The game's table of rounds
 * @param {string} roundId
 * @param {{ userId: string, mayAlso: string | null, now?: number }} input
 */
export async function putOutRoomClock(db, rounds, roundId, { userId, mayAlso, now = Date.now() }) {
    const row = await db.prepare(`SELECT clock_minutes, clock_starts_at, clock_ends_at, clock_by FROM ${rounds} WHERE id = ?`).bind(roundId).first();
    const clock = roomClockOf(row);
    if (!clock) return;
    if (now >= clock.startsAt - ROOM_CLOCK.lastSeconds * 1000) throw new DuelError(409, 'clock_room_started');
    if (clock.by !== userId && mayAlso !== userId) throw new DuelError(403, 'clock_room_not_yours');
    // Put out only where it stands as it was read — lit by the same hand, from the same moment,
    // and not yet in its last seconds. Where another clock stands now, it is not this one to put out.
    await db
        .prepare(
            `UPDATE ${rounds} SET clock_minutes = NULL, clock_starts_at = NULL, clock_ends_at = NULL, clock_by = NULL, updated_at = datetime('now')
              WHERE id = ? AND clock_by = ? AND clock_starts_at = ? AND clock_ends_at > ?`
        )
        .bind(roundId, clock.by, row?.clock_starts_at ?? new Date(clock.startsAt).toISOString(), new Date(now + ROOM_CLOCK.lastSeconds * 1000).toISOString())
        .run();
}

/**
 * The round's clock as its page takes it: the times, and where it stands.
 * Null while the room has lit none.
 * @param {RoomClock | null} clock
 * @param {number} now
 * @returns {{ minutes: number, startsAt: number, endsAt: number, phase: 'count' | 'run' | 'low' | 'out', stoppedBy: string | null } | null}
 */
export function roomClockView(clock, now) {
    if (!clock) return null;
    return { minutes: clock.minutes, startsAt: clock.startsAt, endsAt: clock.endsAt, phase: clockPhase(clock, now), stoppedBy: clock.stoppedBy };
}
