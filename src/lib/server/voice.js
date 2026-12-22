// src/lib/server/voice.js
// The voice of a room — Sneakle, Siege or Basta — carried by Cloudflare's
// SFU (realtime.js) from the page of whoever speaks to the pages of whoever
// listens. Nothing of the voice is kept here: the table says only who is in
// the voice of a room, by the sessions the SFU gave their pages, and a row
// stands only while its page asks after it. Whoever is in the room may come
// into the voice, to speak or only to hear, up to VOICE.most of them; nobody
// outside the room asks anything of it. Each page keeps two connections, one
// to speak and one to hear, as Cloudflare advises, and asks the SFU nothing
// of a session while an offer of the SFU's is unanswered.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('./realtime.js').RealtimeEnv} RealtimeEnv */

import { VOICE } from '#lib/oulipo/voice-rules.js';
import { guestLabel } from './guest.js';
import { DuelError } from './oulipo-duel.js';
import { RealtimeError, answerOffer, closeTracks, hearTracks, iceServers, newSession, publishTrack, voiceReady } from './realtime.js';
import { anyRoomByCode, roomOf } from './rooms.js';

/** When a player last asked the SFU for the voice of a room, to speak and to hear apart: a page that repeats itself does not spend calls, and one that comes in speaking asks to hear the next moment. @type {Map<string, number>} */
const lastAsk = new Map();

/** @param {Row} room @param {string} userId @param {number} now @param {'speak' | 'hear'} what */
function paced(room, userId, now, what) {
    const who = `${room.game}:${room.code}:${userId}:${what}`;
    if (now - (lastAsk.get(who) ?? 0) < VOICE.paceMs) throw new DuelError(429, 'voice_fast');
    if (lastAsk.size > 5000) for (const [one, at] of lastAsk) if (now - at > VOICE.awayMs) lastAsk.delete(one);
    lastAsk.set(who, now);
}

/** That a failure of the SFU is heard of and not thrown on: what could not be closed is left to go by itself. @param {Promise<unknown>} work @param {string} what */
async function quietly(work, what) {
    try {
        await work;
    } catch (error) {
        console.error(`[voice] ${what}:`, error instanceof Error ? error.message : error);
    }
}

/**
 * Whoever is in the voice of the room now, oldest first. A page that has
 * not asked after the voice for VOICE.awayMs is gone from it: its row goes
 * here, before the room's voice is read, and the SFU lets its sessions go
 * when nothing more comes from that page.
 * @param {Db} db @param {Row} room @param {number} now
 * @returns {Promise<Row[]>}
 */
async function present(db, room, now) {
    const game = String(room.game);
    const code = String(room.code);
    await db.prepare('DELETE FROM room_voice WHERE game = ? AND room_code = ? AND seen_at < ?').bind(game, code, new Date(now - VOICE.awayMs).toISOString()).run();
    const { results } = await db
        .prepare(
            `SELECT v.user_id, v.speak_session, v.speak_mid, v.hear_session, u.name, u.username
               FROM room_voice v
               LEFT JOIN "user" u ON u.id = v.user_id
              WHERE v.game = ? AND v.room_code = ?
              ORDER BY v.rowid`
        )
        .bind(game, code)
        .all();
    return (results ?? []).map((row) => ({ ...row }));
}

/** Note that a player's page asked after the voice. @param {Db} db @param {Row} room @param {string} userId @param {number} now */
const seen = (db, room, userId, now) =>
    db.prepare('UPDATE room_voice SET seen_at = ? WHERE game = ? AND room_code = ? AND user_id = ?').bind(new Date(now).toISOString(), String(room.game), String(room.code), userId).run();

/** Write down a player's sessions in the room's voice, keeping what is not given. @param {Db} db @param {Row} room @param {string} userId @param {{ speak?: string | null, mid?: string | null, hear?: string | null }} what @param {number} now */
async function keep(db, room, userId, { speak, mid, hear }, now) {
    await db
        .prepare(
            `INSERT INTO room_voice (game, room_code, user_id, speak_session, speak_mid, hear_session, seen_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(game, room_code, user_id) DO UPDATE SET
               speak_session = COALESCE(excluded.speak_session, speak_session),
               speak_mid = CASE WHEN excluded.speak_session IS NULL THEN speak_mid ELSE excluded.speak_mid END,
               hear_session = COALESCE(excluded.hear_session, hear_session),
               seen_at = excluded.seen_at`
        )
        .bind(String(room.game), String(room.code), userId, speak ?? null, speak ? mid ?? null : null, hear ?? null, new Date(now).toISOString())
        .run();
}

/**
 * Who is in the voice of the room, and whether this player is: asked by
 * every page in the room now and then, which is also what keeps a player
 * counted as there. Others are named as the room names them, and a speaker
 * is known by the session it speaks under, which changes each time it comes
 * into the voice.
 * @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, now?: number }} input
 * @returns {Promise<{ configured: boolean, you: { speaking: boolean, hearing: boolean } | null, others: { key: string | null, name: string, speaking: boolean }[] }>}
 */
export async function voiceWho(db, env, { userId, code, now = Date.now() }) {
    const room = await roomOf(db, userId, code);
    const rows = await present(db, room, now);
    const mine = rows.find((one) => one.user_id === userId);
    if (mine) await seen(db, room, userId, now);
    const locale = /** @type {Lang} */ (room.locale);
    return {
        configured: voiceReady(env),
        you: mine ? { speaking: Boolean(mine.speak_session), hearing: Boolean(mine.hear_session) } : null,
        others: rows
            .filter((one) => one.user_id !== userId)
            .map((one) => ({ key: one.speak_session ? String(one.speak_session) : null, name: guestLabel(String(one.user_id), locale) ?? one.name ?? one.username ?? '·', speaking: Boolean(one.speak_session) }))
    };
}

/** The servers a page is to reach the SFU through, for whoever is in the room. @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, now?: number }} input */
export async function voiceIce(db, env, { userId, code, now = Date.now() }) {
    await roomOf(db, userId, code);
    if (!voiceReady(env)) throw new DuelError(503, 'voice_off');
    return { iceServers: await iceServers(env, now) };
}

/**
 * Come into the voice speaking: the page's offer publishes its microphone
 * in a session of its own, and the SFU's answer goes back to the page. A
 * session of this player's left by a page that went before is closed. The
 * room's voice may be full; the SFU may refuse; then nothing is kept.
 * @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, sdp: unknown, mid: unknown, now?: number }} input
 * @returns {Promise<{ answer: { type: 'answer', sdp: string }, key: string }>}
 */
export async function joinVoice(db, env, { userId, code, sdp, mid, now = Date.now() }) {
    const room = await roomOf(db, userId, code);
    if (!voiceReady(env)) throw new DuelError(503, 'voice_off');
    const offer = String(sdp ?? '');
    const where = String(mid ?? '');
    if (!offer || !where) throw new DuelError(400, 'bad_offer');
    const rows = await present(db, room, now);
    const mine = rows.find((one) => one.user_id === userId);
    if (!mine && rows.length >= VOICE.most) throw new DuelError(409, 'voice_full');
    paced(room, userId, now, 'speak');
    let sessionId = '';
    /** @type {{ answer: { type: 'answer', sdp: string }, mid: string } | null} */
    let published = null;
    try {
        sessionId = await newSession(env);
        published = await publishTrack(env, sessionId, { sdp: offer, mid: where });
        if (mine?.speak_session) await quietly(closeTracks(env, String(mine.speak_session), [String(mine.speak_mid ?? '')].filter(Boolean)), 'the microphone of a page gone before was not closed');
        await keep(db, room, userId, { speak: sessionId, mid: published.mid }, now);
        return { answer: published.answer, key: sessionId };
    } catch (error) {
        if (published) await quietly(closeTracks(env, sessionId, [published.mid]), 'the microphone was not taken back');
        console.error('[voice] the microphone could not be published:', error instanceof Error ? error.message : error);
        throw error instanceof DuelError ? error : new DuelError(503, 'voice_failed');
    }
}

/**
 * Come into the voice hearing, or hear those who came in since: the voices
 * the page does not have yet are asked of a session of its own, and the SFU
 * answers with an offer for the page to answer (answerVoice), and with the
 * mid each voice arrives under. Nothing new: no offer, and the SFU is not asked.
 * @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, have?: unknown, now?: number }} input
 * @returns {Promise<{ offer: { type: 'offer', sdp: string } | null, tracks: { key: string, mid: string }[] }>}
 */
export async function hearVoice(db, env, { userId, code, have = [], now = Date.now() }) {
    const room = await roomOf(db, userId, code);
    if (!voiceReady(env)) throw new DuelError(503, 'voice_off');
    const rows = await present(db, room, now);
    const mine = rows.find((one) => one.user_id === userId);
    if (!mine && rows.length >= VOICE.most) throw new DuelError(409, 'voice_full');
    const already = new Set((Array.isArray(have) ? have : []).map((one) => String(one ?? '')).filter(Boolean));
    const wanted = rows.filter((one) => one.user_id !== userId && one.speak_session && !already.has(String(one.speak_session)));
    if (!wanted.length) {
        if (mine) await seen(db, room, userId, now);
        return { offer: null, tracks: [] };
    }
    paced(room, userId, now, 'hear');
    let sessionId = mine?.hear_session ? String(mine.hear_session) : '';
    try {
        if (!sessionId) sessionId = await newSession(env);
        const heard = await hearTracks(
            env,
            sessionId,
            wanted.map((one) => ({ key: String(one.speak_session), sessionId: String(one.speak_session) }))
        );
        await keep(db, room, userId, { hear: sessionId }, now);
        return { offer: heard.offer, tracks: heard.tracks };
    } catch (error) {
        // A hear session the SFU refused is let go of, that the page's next ask makes a new one.
        if (mine?.hear_session && error instanceof RealtimeError && error.status >= 400) {
            await quietly(db.prepare('UPDATE room_voice SET hear_session = NULL WHERE game = ? AND room_code = ? AND user_id = ?').bind(String(room.game), String(room.code), userId).run(), 'the refused hear session was not let go');
        }
        console.error('[voice] the voices of the room could not be asked for:', error instanceof Error ? error.message : error);
        throw error instanceof DuelError ? error : new DuelError(503, 'voice_failed');
    }
}

/** The page's answer to the SFU's offer: given to the SFU, which finishes the asking to hear. @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, sdp: unknown, now?: number }} input */
export async function answerVoice(db, env, { userId, code, sdp, now = Date.now() }) {
    const room = await roomOf(db, userId, code);
    if (!voiceReady(env)) throw new DuelError(503, 'voice_off');
    const answer = String(sdp ?? '');
    if (!answer) throw new DuelError(400, 'bad_offer');
    const mine = await db.prepare('SELECT hear_session FROM room_voice WHERE game = ? AND room_code = ? AND user_id = ?').bind(String(room.game), String(room.code), userId).first();
    if (!mine?.hear_session) throw new DuelError(409, 'nothing_to_answer');
    try {
        await answerOffer(env, String(mine.hear_session), answer);
    } catch (error) {
        // An answer the SFU would not take leaves its session of no use: the page makes a new one.
        if (error instanceof RealtimeError && error.status >= 400) {
            await quietly(db.prepare('UPDATE room_voice SET hear_session = NULL WHERE game = ? AND room_code = ? AND user_id = ?').bind(String(room.game), String(room.code), userId).run(), 'the refused hear session was not let go');
        }
        console.error('[voice] the answer to the SFU did not go:', error instanceof Error ? error.message : error);
        throw new DuelError(503, 'voice_failed');
    }
    await seen(db, room, userId, now);
    return { ok: true };
}

/**
 * Leave the voice of the room: the row goes, and with it the page's name
 * from «En la voz»; its microphone is closed in the SFU, that the others
 * hear nothing more of it. With `hear`, only the hearing goes — a page
 * making its hearing anew — and the row stays while the page still speaks.
 * Whoever was taken out of the room may still leave its voice.
 * @param {Db} db @param {RealtimeEnv} env @param {{ userId: string, code: unknown, hear?: boolean, now?: number }} input
 * @returns {Promise<{ ok: true }>}
 */
export async function leaveVoice(db, env, { userId, code, hear = false, now = Date.now() }) {
    const room = await anyRoomByCode(db, code);
    if (!room) return { ok: true };
    const game = String(room.game);
    const codeOf = String(room.code);
    const mine = await db.prepare('SELECT speak_session, speak_mid, hear_session FROM room_voice WHERE game = ? AND room_code = ? AND user_id = ?').bind(game, codeOf, userId).first();
    if (!mine) return { ok: true };
    if (hear && mine.speak_session) {
        await db.prepare('UPDATE room_voice SET hear_session = NULL, seen_at = ? WHERE game = ? AND room_code = ? AND user_id = ?').bind(new Date(now).toISOString(), game, codeOf, userId).run();
        return { ok: true };
    }
    await db.prepare('DELETE FROM room_voice WHERE game = ? AND room_code = ? AND user_id = ?').bind(game, codeOf, userId).run();
    if (mine.speak_session && voiceReady(env)) {
        await quietly(closeTracks(env, String(mine.speak_session), [String(mine.speak_mid ?? '')].filter(Boolean)), 'the microphone was not closed on leaving');
    }
    return { ok: true };
}

/**
 * Each night the voice of the rooms gone quiet is empty, whatever was left
 * by pages that never said goodbye: the rooms have been quiet for hours. A
 * call going on at night is left where it is, its pages still asking after
 * it. Says how many were still counted there.
 * @param {Db} db @param {number} now
 * @returns {Promise<number>}
 */
export async function clearVoice(db, now = Date.now()) {
    const gone = await db.prepare('DELETE FROM room_voice WHERE seen_at < ?').bind(new Date(now - VOICE.awayMs).toISOString()).run();
    return Number(gone?.meta?.changes ?? 0);
}
