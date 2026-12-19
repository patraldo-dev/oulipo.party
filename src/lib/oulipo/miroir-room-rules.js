// src/lib/oulipo/miroir-room-rules.js
// Pure, isomorphic rules for Miroir in a room. A round has one of the day's
// three mirrors, in a circle from the lightest: each player writes three lines
// under it, and Gulliver brings three of the day's pool — so the lines are
// there already, and nothing is asked of a model. Everyone then makes a poem
// of six out of all the lines, with no name on any while they are chosen; and
// the poems stand side by side, every line credited, for a vote: the best poem
// that is not one's own, and the best line that is not one's own. A poem's
// vote is worth two points and a line's one, to whoever made it — Gulliver
// too, who may take a round and votes nothing. Checked entirely in code.

import { MIROIR, MIRRORS, seededOrder } from './miroir-rules.js';

export const ROOM = Object.freeze({
    /** The players a room holds. */
    minPlayers: 2,
    maxPlayers: 8,
    /** The lines a player writes in a round. */
    linesEach: 3,
    /** The lines a poem is made of, as in the daily. */
    poem: MIROIR.poem,
    /** What a vote is worth: a poem's two points, a line's one. */
    poemVote: 2,
    lineVote: 1,
    /** The rounds a room may open in a day. */
    roundsPerDay: 12,
    /** How often a page asks after the room while it is the visible tab. */
    pollMs: 4000,
    /** How long a page may be quiet before its player is away. */
    awayMinutes: 5,
    /** How recently a page must have asked for its player to count as at the table, when a round is to be opened. */
    hereSeconds: 60
});

/** The writer of the lines Gulliver brings to a round. */
export const GULLIVER = 'gulliver';

/** A round's phases, in order. */
export const PHASES = Object.freeze(['writing', 'assembling', 'voting', 'done']);

/** @param {unknown} phase */
export const isPhase = (phase) => PHASES.some((one) => one === phase);

/** A round's mirror: the first round takes the lightest, and they follow in a circle. @param {number} roundNo */
export const mirrorOfRound = (roundNo) => MIRRORS[(Math.max(1, Math.floor(roundNo)) - 1) % MIRRORS.length].id;

/** The dots that tell a mirror, one to three. @param {string} mirror */
export const pipsOf = (mirror) => '●'.repeat(MIRRORS.findIndex((one) => one.id === mirror) + 1);

/**
 * The places in a pool as it was kept of the three lines Gulliver brings to
 * a round: three in a row out of an order that belongs to the room and its
 * mirror — the first round of a mirror takes the first three, the second the
 * next, the third the last, and the fourth the first again.
 * @param {string} roomCode
 * @param {string} mirror
 * @param {number} time How many rounds of that mirror the room has opened before.
 * @returns {number[]}
 */
export function gulliversPlaces(roomCode, mirror, time) {
    const order = seededOrder(MIROIR.pool, `miroir:room:${roomCode}:${mirror}`);
    const windows = Math.floor(MIROIR.pool / ROOM.linesEach);
    const start = (Math.max(0, Math.floor(time)) % windows) * ROOM.linesEach;
    return Array.from({ length: ROOM.linesEach }, (_, step) => order[start + step]);
}

/**
 * Is this a poem for a pool of `size` lines: six places of it, each taken once.
 * @param {unknown} order
 * @param {number} size
 */
export function checkRoomPoem(order, size) {
    if (!Array.isArray(order) || order.length !== ROOM.poem || size < ROOM.poem) return false;
    const seen = new Set();
    for (const one of order) {
        if (!Number.isInteger(one) || /** @type {number} */ (one) < 0 || /** @type {number} */ (one) >= size || seen.has(one)) return false;
        seen.add(one);
    }
    return true;
}

/**
 * A vote: the poem held best, and the line held best.
 * @typedef {{ poem: string | null, line: string | null }} RoomVote
 */

/**
 * The points a round gives: two to whoever made the poem a vote holds best,
 * one to whoever wrote the line — Gulliver too. A vote for one's own counts
 * nothing (the server refuses it; this only guards the count).
 * @param {{ voter: string, vote: RoomVote }[]} votes
 * @param {{ id: string | number, userId: string }[]} poems
 * @param {{ id: string | number, userId: string }[]} lines
 * @returns {Map<string, number>}
 */
export function pointsOf(votes, poems, lines) {
    /** @type {Map<string, number>} */
    const points = new Map();
    const give = (/** @type {string} */ who, /** @type {number} */ what) => points.set(who, (points.get(who) ?? 0) + what);
    const poet = new Map(poems.map((one) => [String(one.id), String(one.userId)]));
    const author = new Map(lines.map((one) => [String(one.id), String(one.userId)]));
    for (const { voter, vote } of votes) {
        const me = String(voter);
        const made = vote.poem ? poet.get(String(vote.poem)) : undefined;
        if (made && made !== me) give(made, ROOM.poemVote);
        const wrote = vote.line ? author.get(String(vote.line)) : undefined;
        if (wrote && wrote !== me) give(wrote, ROOM.lineVote);
    }
    return points;
}

/**
 * Those who lead a round: the ones with the most points, and none when no
 * point was given.
 * @param {Map<string, number>} points
 * @returns {string[]}
 */
export function leadersOf(points) {
    let most = 0;
    for (const value of points.values()) if (value > most) most = value;
    if (most === 0) return [];
    return [...points.entries()].filter(([, value]) => value === most).map(([who]) => who);
}
