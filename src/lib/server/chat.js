// src/lib/server/chat.js
// The chat of a room — Sneakle, Siege or Basta — kept in the database with
// the room, and for as long as the room is lived in. Text only: whatever was
// typed is kept as plain text (chat-rules.js), and a page draws it as text.
// It goes when the room has been quiet a quarter of an hour, and each night
// whatever the rooms gone quiet left (src/lib/server/warm.js). Whoever is in the room
// may read it and write in it, a message and a half apart at least and thirty
// a minute at most; nobody outside the room reads it or writes in it.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */

import { CHAT, chatText } from '#lib/oulipo/chat-rules.js';
import { DuelError } from './oulipo-duel.js';
import { guestLabel } from './guest.js';
import { roomOf as roomFor } from './rooms.js';

/** A message of the chat as a page is given it. @typedef {{ id: number, name: string, mine: boolean, text: string, at: string }} ChatLine */

/**
 * Take the room's chat to be over when nobody has asked after it for a
 * while: what was said goes before anything new is. Then write down that it
 * was asked after now, unless that was written down a moment ago.
 * @param {Db} db @param {Row} room @param {number} now
 */
async function asked(db, room, now) {
    const game = String(room.game);
    const code = String(room.code);
    const { results } = await db.prepare('SELECT asked_at FROM room_chat_rooms WHERE game = ? AND room_code = ?').bind(game, code).all();
    let askedAt = Date.parse(String(results?.[0]?.asked_at ?? ''));
    if (Number.isFinite(askedAt) && now - askedAt >= CHAT.quietMinutes * 60_000) {
        // Only what was said before the room went quiet: a word that landed between the reading and this goes on.
        await db.prepare('DELETE FROM room_chat WHERE game = ? AND room_code = ? AND created_at < ?').bind(game, code, new Date(now - CHAT.quietMinutes * 60_000).toISOString()).run();
        await db.prepare('DELETE FROM room_chat_rooms WHERE game = ? AND room_code = ?').bind(game, code).run();
        askedAt = Number.NaN;
    }
    if (!Number.isFinite(askedAt) || now - askedAt >= CHAT.touchedMs) {
        await db
            .prepare('INSERT INTO room_chat_rooms (game, room_code, asked_at) VALUES (?, ?, ?) ON CONFLICT(game, room_code) DO UPDATE SET asked_at = excluded.asked_at')
            .bind(game, code, new Date(now).toISOString())
            .run();
    }
}

/**
 * What was said in the room after `after`, oldest first, with who said it.
 * A player who has no account goes by the name the room gives them.
 * @param {Db} db @param {Row} room @param {string} userId @param {number} after
 * @returns {Promise<{ messages: ChatLine[], last: number }>}
 */
async function linesAfter(db, room, userId, after) {
    const since = Math.max(0, Math.floor(Number(after) || 0));
    const { results } = await db
        .prepare(
            `SELECT c.id, c.user_id, c.text, c.created_at, u.name, u.username
               FROM room_chat c
               LEFT JOIN "user" u ON u.id = c.user_id
              WHERE c.game = ? AND c.room_code = ? AND c.id > ?
              ORDER BY c.id
              LIMIT ?`
        )
        .bind(String(room.game), String(room.code), since, CHAT.page)
        .all();
    const locale = /** @type {Lang} */ (room.locale);
    const messages = (results ?? []).map((row) => ({
        id: Number(row.id),
        name: guestLabel(String(row.user_id), locale) ?? row.name ?? row.username ?? '·',
        mine: String(row.user_id) === userId,
        text: String(row.text ?? ''),
        at: String(row.created_at ?? '')
    }));
    return { messages, last: messages.at(-1)?.id ?? since };
}

/**
 * What has been said in the room since `after`: a page asks every few
 * seconds while it is open, and is given what is new.
 * @param {Db} db @param {{ userId: string, code: unknown, after?: number, now?: number }} input
 * @returns {Promise<{ messages: ChatLine[], last: number }>}
 */
export async function chatSince(db, { userId, code, after = 0, now = Date.now() }) {
    const room = await roomFor(db, userId, code);
    await asked(db, room, now);
    return linesAfter(db, room, userId, after);
}

/**
 * Say something in the room, and give back what was said since `after` —
 * the new message with it. Nothing that is not text goes in; nobody writes
 * twice in a breath, nor more than thirty times in a minute.
 * @param {Db} db @param {{ userId: string, code: unknown, text: unknown, after?: number, now?: number }} input
 * @returns {Promise<{ messages: ChatLine[], last: number }>}
 */
export async function sayInRoom(db, { userId, code, text, after = 0, now = Date.now() }) {
    const room = await roomFor(db, userId, code);
    const said = chatText(text);
    if (!said) throw new DuelError(400, 'chat_empty');
    await asked(db, room, now);

    // The pace, kept where the line is written — nobody writes twice in a breath, nor more than
    // thirty times in a minute, however many asks arrive together.
    const { meta } = await db
        .prepare(
            `INSERT INTO room_chat (game, room_code, user_id, text, created_at)
             SELECT ?, ?, ?, ?, ?
              WHERE (SELECT COUNT(*) FROM room_chat WHERE game = ? AND room_code = ? AND user_id = ? AND created_at > ?) < ?
                AND NOT EXISTS (SELECT 1 FROM room_chat WHERE game = ? AND room_code = ? AND user_id = ? AND created_at > ?)`
        )
        .bind(
            String(room.game),
            String(room.code),
            userId,
            said,
            new Date(now).toISOString(),
            String(room.game),
            String(room.code),
            userId,
            new Date(now - 60_000).toISOString(),
            CHAT.perMinute,
            String(room.game),
            String(room.code),
            userId,
            new Date(now - CHAT.paceMs).toISOString()
        )
        .run();
    if (Number(meta?.changes) !== 1) throw new DuelError(429, 'chat_fast');
    return linesAfter(db, room, userId, after);
}

/**
 * Each night the chat of the rooms gone quiet goes: the rooms have been
 * quiet for hours, and their chat was never meant to outlive the evening. A
 * room still saying things keeps its chat, whole — its evening is not over
 * because the night came. Says how many messages went.
 * @param {Db} db @param {number} now
 * @returns {Promise<number>}
 */
export async function clearChats(db, now = Date.now()) {
    const before = new Date(now - CHAT.quietMinutes * 60_000).toISOString();
    const gone = await db
        .prepare(
            `DELETE FROM room_chat
              WHERE created_at < ?
                AND NOT EXISTS (
                    SELECT 1 FROM room_chat AS live
                     WHERE live.game = room_chat.game AND live.room_code = room_chat.room_code AND live.created_at >= ?
                )`
        )
        .bind(before, before)
        .run();
    await db
        .prepare(
            `DELETE FROM room_chat_rooms
              WHERE asked_at < ?
                AND NOT EXISTS (
                    SELECT 1 FROM room_chat AS live
                     WHERE live.game = room_chat_rooms.game AND live.room_code = room_chat_rooms.room_code
                )`
        )
        .bind(before)
        .run();
    return Number(gone?.meta?.changes ?? 0);
}
