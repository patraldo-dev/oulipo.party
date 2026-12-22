// src/lib/server/rooms.js
// A room: entered with a code, which it keeps from day to day. Whoever
// started a room runs it — they may take a player out of it, at any moment,
// and hand it on — and when they leave, the room goes to whoever has been in
// it the longest; when their page has been quiet for SNEAK.awayMinutes, anybody
// in the room may take it.
//
// Sneakle and Basta share the tables (`sneak_rooms`, `sneak_members`): a room
// knows its game, and a code names a room of one game only. What a round is,
// and what a player may see of one, is each game's own (sneak.js,
// basta-room.js). Everything here takes `db` as an argument and imports
// nothing from the runtime, so it runs under node:test against SQLite.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */

import { isLang } from '#lib/oulipo/engine.js';
import { SNEAK, isCode, newCode, normalizeCode } from '#lib/oulipo/sneak-rules.js';
import { guestLabel, overAddressLimit } from './guest.js';
import { DuelError } from './oulipo-duel.js';

/** The games that have rooms. */
export const GAMES = Object.freeze({ sneak: 'sneak', basta: 'basta', miroir: 'miroir', ruleta: 'ruleta' });
/** @typedef {(typeof GAMES)[keyof typeof GAMES]} Game */

/** @param {unknown} error */
const isUniqueError = (error) => error instanceof Error && /unique/i.test(error.message);

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);

// ── Reading ────────────────────────────────────────────────────────────

/** @param {Db} db @param {string} code */
export const roomByCode = (db, code) => db.prepare('SELECT * FROM sneak_rooms WHERE code = ?').bind(code).first();

/**
 * The room a code names, of any game that has rooms, for whoever is in it:
 * a code of nobody's is no room, and a player not in the room may do nothing
 * in it. Sneakle and Basta keep their rooms in one table, Siege in another;
 * the chat and the voice of a room begin here.
 * @param {Db} db @param {string} userId @param {unknown} code
 * @returns {Promise<Row>}
 */
export async function roomOf(db, userId, code) {
    const wanted = normalizeCode(code);
    if (!isCode(wanted)) throw new DuelError(404, 'no_room');
    const room =
        (await roomByCode(db, wanted)) ??
        (await db.prepare("SELECT id, code, locale, 'siege' AS game FROM siege_rooms WHERE code = ?").bind(wanted).first()) ??
        null;
    if (!room) throw new DuelError(404, 'no_room');
    const members = room.game === 'siege' ? 'siege_members' : 'sneak_members';
    const inIt = await db.prepare(`SELECT 1 AS one FROM ${members} WHERE room_id = ? AND user_id = ?`).bind(room.id, userId).first();
    if (!inIt) throw new DuelError(403, 'not_a_member');
    return room;
}

/** The room a code names, of any game that has rooms, whoever asks: the room itself, or nothing. @param {Db} db @param {unknown} code @returns {Promise<Row | null>} */
export async function anyRoomByCode(db, code) {
    const wanted = normalizeCode(code);
    if (!isCode(wanted)) return null;
    return (
        (await db.prepare('SELECT id, code, locale, game FROM sneak_rooms WHERE code = ?').bind(wanted).first()) ??
        (await db.prepare("SELECT id, code, locale, 'siege' AS game FROM siege_rooms WHERE code = ?").bind(wanted).first()) ??
        null
    );
}

/** @param {Db} db @param {string} roomId @param {string} userId */
export const isMember = async (db, roomId, userId) =>
    Boolean(await db.prepare('SELECT 1 FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(roomId, userId).first());

/** @param {Db} db @param {string} roomId */
export const memberCount = async (db, roomId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_members WHERE room_id = ?', roomId);

/**
 * Note that a player's page asked after the room, at the most every half
 * minute: often enough to tell who is at the table, seldom enough to spare
 * the database a write with every ask.
 * @param {Db} db @param {string} roomId @param {string} userId
 */
export const seen = (db, roomId, userId) =>
    db
        .prepare(
            `UPDATE sneak_members SET seen_at = datetime('now')
              WHERE room_id = ? AND user_id = ? AND (seen_at IS NULL OR datetime(seen_at) <= datetime('now', '-30 seconds'))`
        )
        .bind(roomId, userId)
        .run();

/** Whether a player's page asked after the room within SNEAK.awayMinutes. @param {Db} db @param {string} roomId @param {string} userId */
export const isHere = (db, roomId, userId) =>
    count(db, "SELECT COUNT(*) AS n FROM sneak_members WHERE room_id = ? AND user_id = ? AND datetime(seen_at) >= datetime('now', ?)", roomId, userId, `-${SNEAK.awayMinutes} minutes`);

/**
 * Everyone in the room, in the order they entered it, each with the name they
 * go by and whether their page asked after the room within SNEAK.awayMinutes.
 * @param {Db} db @param {string} roomId @param {Lang} locale
 * @returns {Promise<{ userId: string, name: string, here: boolean }[]>}
 */
export async function membersOf(db, roomId, locale) {
    const { results } = await db
        .prepare(
            `SELECT sm.user_id, u.username, u.name,
                    datetime(sm.seen_at) >= datetime('now', ?) AS here
               FROM sneak_members sm
               LEFT JOIN "user" u ON u.id = sm.user_id
              WHERE sm.room_id = ?
              ORDER BY sm.joined_at, sm.rowid`
        )
        .bind(`-${SNEAK.awayMinutes} minutes`, roomId)
        .all();
    return (results ?? []).map((row) => ({
        userId: String(row.user_id),
        name: guestLabel(String(row.user_id), locale) ?? row.name ?? row.username ?? '·',
        here: Boolean(row.here)
    }));
}

/**
 * The member who runs the room, mended if whoever ran it is no longer in it:
 * the room goes to whoever has been in it the longest, and to nobody while
 * the room is empty.
 * @param {Db} db @param {string} roomId
 * @returns {Promise<string | null>}
 */
export async function hostOf(db, roomId) {
    const room = await db.prepare('SELECT host_id FROM sneak_rooms WHERE id = ?').bind(roomId).first();
    const held = room?.host_id ? String(room.host_id) : null;
    if (held && (await isMember(db, roomId, held))) return held;
    const first = await db.prepare('SELECT user_id FROM sneak_members WHERE room_id = ? ORDER BY joined_at, user_id LIMIT 1').bind(roomId).first();
    const host = first ? String(first.user_id) : null;
    // Mended only where it stands as it was read: a room that found its runner in between is left to them.
    if (held !== host) await db.prepare("UPDATE sneak_rooms SET host_id = ? WHERE id = ? AND COALESCE(host_id, '') = ?").bind(host, roomId, held ?? '').run();
    return host;
}

/** @param {Db} db @param {string} userId */
export const roomsIn = (db, userId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_members WHERE user_id = ?', userId);
/** @param {Db} db @param {string} userId @param {string} day */
export const roomsStartedOn = (db, userId, day) =>
    count(db, 'SELECT COUNT(*) AS n FROM sneak_rooms WHERE created_by = ? AND start_day = ?', userId, day);

/** Members whose page asked after the room within SNEAK.awayMinutes. @param {Db} db @param {string} roomId */
export const atTable = (db, roomId) =>
    count(db, "SELECT COUNT(*) AS n FROM sneak_members WHERE room_id = ? AND datetime(seen_at) >= datetime('now', ?)", roomId, `-${SNEAK.awayMinutes} minutes`);

/** Members whose page asked after the room within the last `seconds`, in the order they entered it: those with the room open now. @param {Db} db @param {string} roomId @param {number} seconds */
export async function withRoomOpen(db, roomId, seconds) {
    const { results } = await db
        .prepare(
            `SELECT user_id FROM sneak_members
              WHERE room_id = ? AND datetime(seen_at) >= datetime('now', ?)
              ORDER BY joined_at, user_id`
        )
        .bind(roomId, `-${Math.max(1, Math.round(seconds))} seconds`)
        .all();
    return (results ?? []).map((row) => String(row.user_id));
}

/**
 * Count a look at a room the player is not in. A code cannot be searched
 * for: after SNEAK.joinMissesPerDay in a day, the answer is only "enough".
 * @param {Db} db @param {string} userId @param {string} day
 */
export async function countMiss(db, userId, day) {
    await db
        .prepare(
            `INSERT INTO siege_join_misses (user_id, miss_date, misses) VALUES (?, ?, 1)
             ON CONFLICT (user_id, miss_date) DO UPDATE SET misses = misses + 1`
        )
        .bind(userId, day)
        .run();
    const row = await db.prepare('SELECT misses FROM siege_join_misses WHERE user_id = ? AND miss_date = ?').bind(userId, day).first();
    if (Number(row?.misses ?? 0) > SNEAK.joinMissesPerDay) throw new DuelError(429, 'too_many_attempts');
}

/**
 * The room a code names, and a check that the player is in it. A code of the
 * other game is not a room here.
 * @param {Db} db @param {string} userId @param {unknown} code @param {Game} game
 * @returns {Promise<Row>}
 */
export async function memberRoom(db, userId, code, game) {
    const wanted = normalizeCode(code);
    const room = isCode(wanted) ? await roomByCode(db, wanted) : null;
    if (!room || room.game !== game) throw new DuelError(404, 'no_room');
    if (!(await isMember(db, room.id, userId))) throw new DuelError(403, 'not_a_member');
    return room;
}

/**
 * The room a code names, for whoever is not in it yet: enough to decide to
 * join, and that look counts as a try against their account or address.
 * Nothing when the code is nobody's or is the other game's.
 * @param {Db} db @param {string | null | undefined} userId @param {unknown} code @param {string} day @param {Game} game
 * @param {{ missKey?: string | null }} [options]
 * @returns {Promise<{ room: Row, member: boolean } | null>}
 */
export async function lookAtRoom(db, userId, code, day, game, { missKey = null } = {}) {
    const wanted = normalizeCode(code);
    const room = isCode(wanted) ? await roomByCode(db, wanted) : null;
    if (!room || room.game !== game) return null;
    const member = Boolean(userId && (await isMember(db, room.id, userId)));
    if (!member) await countMiss(db, missKey || userId || 'anon', day);
    return { room, member };
}

// ── Opening and entering ───────────────────────────────────────────────

/**
 * Start a room of `game`, in the player's language, with the player in it and
 * running it. The room's limits are the same for every game that has rooms:
 * twenty a player may be in, and five started in a day.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, game: Game, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<Row>}
 */
export async function startRoom(db, { userId, locale, day, game, startLimitKey = null, joinLimitKey = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_language', String(locale));
    if ((await roomsIn(db, userId)) >= SNEAK.roomsPerMember) throw new DuelError(429, 'too_many_rooms');
    if ((await roomsStartedOn(db, userId, day)) >= SNEAK.startsPerDay) throw new DuelError(429, 'too_many_starts');
    if (startLimitKey && (await overAddressLimit(db, startLimitKey, day, SNEAK.startsPerDay))) {
        throw new DuelError(429, 'too_many_starts');
    }
    if (joinLimitKey && (await overAddressLimit(db, joinLimitKey, day, SNEAK.roomsPerMember))) {
        throw new DuelError(429, 'too_many_rooms');
    }

    const id = crypto.randomUUID();
    let made = false;
    for (let attempt = 0; attempt < 8 && !made; attempt++) {
        try {
            await db
                .prepare('INSERT INTO sneak_rooms (id, code, locale, created_by, start_day, host_id, game) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .bind(id, newCode(), locale, userId, day, userId, game)
                .run();
            made = true;
        } catch (error) {
            // A code already taken. So unlikely that a few tries are plenty.
            if (attempt === 7 || !isUniqueError(error)) throw error;
        }
    }
    if (!made) throw new DuelError(503, 'no_code');
    await db.prepare('INSERT INTO sneak_members (room_id, user_id) VALUES (?, ?)').bind(id, userId).run();
    const room = /** @type {Row} */ (await db.prepare('SELECT * FROM sneak_rooms WHERE id = ?').bind(id).first());
    await seen(db, id, userId);
    return room;
}

/**
 * Enter a room of `game` with its code, and note that the player's page
 * asked after it. A code that is nobody's, or the other game's, is not told
 * apart from a room the player is not in.
 * @param {Db} db
 * @param {{ userId: string, code: unknown, day: string, game: Game, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<Row>}
 */
export async function enterRoom(db, { userId, code, day, game, missKey = null, joinLimitKey = null }) {
    const wanted = normalizeCode(code);
    const found = isCode(wanted) ? await roomByCode(db, wanted) : null;
    const room = found && found.game === game ? found : null;
    const member = room ? await isMember(db, room.id, userId) : false;
    if (!room || !member) await countMiss(db, missKey || userId, day);
    if (!room) throw new DuelError(404, 'no_room');
    if (!member) {
        if ((await memberCount(db, room.id)) >= SNEAK.maxPlayers) throw new DuelError(409, 'room_full');
        if ((await roomsIn(db, userId)) >= SNEAK.roomsPerMember) throw new DuelError(429, 'too_many_rooms');
        if (joinLimitKey && (await overAddressLimit(db, joinLimitKey, day, SNEAK.roomsPerMember))) {
            throw new DuelError(429, 'too_many_rooms');
        }
        // Taken where the count stands: asks that arrive together do not let a ninth in.
        const { meta } = await db.prepare('INSERT INTO sneak_members (room_id, user_id) SELECT ?, ? WHERE (SELECT COUNT(*) FROM sneak_members WHERE room_id = ?) < ?').bind(room.id, userId, room.id, SNEAK.maxPlayers).run();
        if (Number(meta?.changes) !== 1) throw new DuelError(409, 'room_full');
    }
    await seen(db, room.id, userId);
    return room;
}

// ── Who runs it ────────────────────────────────────────────────────────

/**
 * Take a player out of the room, as whoever runs it may, at any moment. They
 * are out before anything else is done: from that moment no page of theirs
 * counts them into anything. What they leave in a round under way is the
 * game's to say. They may come back with the code.
 * @param {Db} db @param {Row} room
 * @param {{ userId: string, target: unknown }} input
 * @returns {Promise<string>} Who was taken out
 */
export async function takeOut(db, room, { userId, target }) {
    const whose = String(target ?? '');
    if (whose === userId) throw new DuelError(400, 'bad_target');
    if ((await hostOf(db, room.id)) !== userId) throw new DuelError(403, 'not_host');
    if (!(await isMember(db, room.id, whose))) throw new DuelError(404, 'no_member');
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, whose).run();
    await dropVoice(db, room, whose);
    return whose;
}

/**
 * Whoever leaves a room, or is taken out of it, is out of its voice at
 * once: their row goes from the room's voice, and with it their name from
 * «En la voz». Their page, told it is no longer in the room, closes what it
 * holds. Called wherever the membership goes.
 * @param {Db} db @param {Row} room @param {string} userId
 */
export const dropVoice = (db, room, userId) =>
    db.prepare('DELETE FROM room_voice WHERE game = ? AND room_code = ? AND user_id = ?').bind(String(room.game ?? 'siege'), String(room.code), userId).run();

/**
 * Hand the room to another of its members, as whoever runs it may; or, with
 * nobody named, take it from whoever ran it and whose page has not asked
 * after the room for SNEAK.awayMinutes.
 * @param {Db} db @param {Row} room
 * @param {{ userId: string, target?: unknown }} input
 */
export async function handRoom(db, room, { userId, target }) {
    const host = await hostOf(db, room.id);
    const named = target === undefined || target === null || target === '' ? null : String(target);
    if (named) {
        if (host !== userId) throw new DuelError(403, 'not_host');
        if (named === userId) throw new DuelError(409, 'already_host');
        if (!(await isMember(db, room.id, named))) throw new DuelError(404, 'no_member');
    } else {
        if (host === userId) throw new DuelError(409, 'already_host');
        if (host && (await isHere(db, room.id, host))) throw new DuelError(409, 'host_here');
    }
    // Handed on only from the hand that held it when it was read: two who reach for an empty room at once — one has it.
    const { meta } = await db.prepare("UPDATE sneak_rooms SET host_id = ? WHERE id = ? AND COALESCE(host_id, '') = ?").bind(named ?? userId, room.id, host ?? '').run();
    if (Number(meta?.changes) !== 1) throw new DuelError(409, 'host_here');
}
