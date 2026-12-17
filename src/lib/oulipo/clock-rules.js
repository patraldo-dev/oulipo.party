// src/lib/oulipo/clock-rules.js
// The writing clock, for the six games that are written (Basta has a clock
// of its own, and so do its rooms). A player who turns it on gets a count of
// ten before the sheet takes text, then the minutes they chose; the last five
// seconds are called out, and when the clock runs out the sheet is blocked and
// what is there is sent. Pure, like the engine: the server keeps the times,
// and this says where a clock stands.

export const CLOCK = Object.freeze({
    /** Lengths a round may be given, in minutes. */
    minutes: Object.freeze([2, 3, 5, 10, 15]),
    /** The length offered first. */
    defaultMinutes: 5,
    /** The count that covers the sheet before it takes text. */
    countSeconds: 10,
    /** The last seconds, called out as they go. */
    warnSeconds: 5
});

/**
 * Games a round of which may be put under the clock. `sneak-read` is not a
 * game: it is the reading of a Sneakle round, which a reader may put under a
 * clock of their own.
 */
export const CLOCK_GAMES = Object.freeze(['smuggle', 'vanish', 'duel', 'siege', 'sneak', 'snowball', 'sneak-read']);

/** The clock of a whole room, lit by anyone and shared by every sheet of the round. */
export const ROOM_CLOCK = Object.freeze({
    /** How many must be writing with the room open before the row may be touched. */
    minPlayers: 2,
    /** How recently a writer's page must have asked after the room to count as having it open. */
    openSeconds: 60,
    /** How long after the clock runs out before whoever locked nothing is left out. */
    graceSeconds: 10,
    /** The last seconds of the count, in which the clock can no longer be put out: every sheet has heard of it by then. */
    lastSeconds: 2,
    /** How often a page asks after the room while the room's clock counts, so every sheet hears at once of the clock lit or taken off. */
    countPollMs: 1000
});

/**
 * The clock a round keeps for its room, from the round's own columns; null
 * when the room has lit none.
 * @param {{ clock_minutes?: unknown, clock_starts_at?: unknown, clock_ends_at?: unknown, clock_by?: unknown, clock_stopped_by?: unknown } | null | undefined} row
 * @returns {{ minutes: number, startsAt: number, endsAt: number, by: string, stoppedBy: string | null } | null}
 */
export function roomClockOf(row) {
    if (!row || !row.clock_minutes || typeof row.clock_starts_at !== 'string' || typeof row.clock_ends_at !== 'string') return null;
    const startsAt = Date.parse(row.clock_starts_at);
    const endsAt = Date.parse(row.clock_ends_at);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return null;
    return {
        minutes: Number(row.clock_minutes),
        startsAt,
        endsAt,
        by: typeof row.clock_by === 'string' ? row.clock_by : '',
        // Whoever stopped it with a whole piece, while it ran; null while it runs its course.
        stoppedBy: typeof row.clock_stopped_by === 'string' && row.clock_stopped_by ? row.clock_stopped_by : null
    };
}

/**
 * One of the lengths the clock may be given; anything else is the first.
 * @param {unknown} value
 */
export function clockMinutes(value) {
    const n = Number(value);
    return CLOCK.minutes.includes(n) ? n : CLOCK.defaultMinutes;
}

/**
 * Where a clock stands at `now`.
 *   'count' — the sheet is covered and the count is going;
 *   'run'   — the sheet takes text;
 *   'low'   — the last seconds, called out;
 *   'out'   — it ran out, and nothing has been sent for the round yet.
 * (A round that was sent, or whose clock was taken off, has no open clock.)
 * @param {{ startsAt: number, endsAt: number }} clock
 * @param {number} now
 * @returns {'count' | 'run' | 'low' | 'out'}
 */
export function clockPhase(clock, now) {
    if (now < clock.startsAt) return 'count';
    if (now < clock.endsAt) return clock.endsAt - now <= CLOCK.warnSeconds * 1000 ? 'low' : 'run';
    return 'out';
}

/**
 * Whole seconds left on the count or on the clock, never below zero. The
 * count reads ten, nine… one, and lifts; a clock reads 0:05 in its last
 * second.
 * @param {{ startsAt: number, endsAt: number }} clock
 * @param {number} now
 */
export function clockLeft(clock, now) {
    const until = now < clock.startsAt ? clock.startsAt : clock.endsAt;
    return Math.max(0, Math.ceil((until - now) / 1000));
}

/** The clock's face, minutes and seconds: `4:37`, `0:05`. @param {number} seconds */
export function clockReadout(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
