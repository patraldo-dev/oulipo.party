// src/lib/server/ruleta-room.js
// Ruleta in a room: the same wheel, played in turn. Whoever is in the room
// opens a round — by two with the room open at least — and the round takes a
// phrase of the day's own for the rooms: written by Gulliver when the round
// needs one and none is waiting, and never the daily's nor a replay's. The
// players spin the wheel one after another, in the order they entered the
// room; the slice says which letter may be asked for. A letter found keeps the
// turn and is worth points; one asked for in vain passes the turn. Saying the
// phrase or naming the secret ends the round; a wrong naming passes the turn.
// A turn passes by itself when its time is spent or its player is gone.
// Whoever runs the room may close the round.
//
// The room itself — its code, who is in it, who runs it — is in rooms.js.
// Everything here takes `db` and `ai` as arguments and imports nothing from
// the runtime, so the whole flow runs under node:test against SQLite. While
// the round is under way no page is told the phrase, the kind or the
// parameter: only the letters asked for, and the hint to whoever took it.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').RuletaRoomView} RuletaRoomView */
/** @typedef {import('#lib/oulipo/types.js').RuletaRoomRow} RuletaRoomRow */
/** @typedef {import('./word-tables.js').Assets} Assets */

import { ROOM_POOL, isKind, isLetter, isParam, judgeSecret, kindOf, letterAllowed, letterIn, masked, phraseWords } from '#lib/oulipo/ruleta-rules.js';
import { HOW, ROOM, after, heldSeconds, heldUntil, isComplete, isGone, momentOf, pointsForLetter, saidKept, saidRight, scoresOf, secondsLeft, secondsSince, sliceFor, starterOf, turnIsLate, turnIsSpent, verdictStands } from '#lib/oulipo/ruleta-room-rules.js';
import { SNEAK } from '#lib/oulipo/sneak-rules.js';
import { guestLabel } from './guest.js';
import { DuelError } from './oulipo-duel.js';
import { ensureRuletaDay, ruletaDay } from './ruleta.js';
import { GAMES, dropVoice, enterRoom, handRoom, hostOf, isHere, lookAtRoom, memberCount, memberRoom, seen, startRoom, takeOut, withRoomOpen } from './rooms.js';

/** The game's day, as every function here counts it unless given one. */
const today = ruletaDay;

// ── Reading ────────────────────────────────────────────────────────────

/** The room's latest round: the one under way, or the last one over. @param {Db} db @param {string} roomId */
const latestRoundOf = (db, roomId) => db.prepare('SELECT * FROM ruleta_room_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1').bind(roomId).first();
/** @param {Db} db @param {string} id */
const roundById = (db, id) => db.prepare('SELECT * FROM ruleta_room_rounds WHERE id = ?').bind(id).first();
/** A round's phase, as the phase of nothing is over. @param {Row | null | undefined} [round] */
const phaseOf = (round) => String(round?.phase ?? 'done');
/** A room's language. @param {Row} room */
const langOf = (room) => /** @type {Lang} */ (room.locale);
/** The letters asked for in a round, in order. @param {Row[]} moves */
const lettersAsked = (moves) => moves.filter((one) => one.type === 'letter').map((one) => String(one.letter));

/**
 * A round's moves, in the order they were made.
 * @param {Db} db @param {string} roundId
 * @returns {Promise<Row[]>}
 */
async function movesOf(db, roundId) {
    const { results } = await db.prepare('SELECT * FROM ruleta_room_moves WHERE round_id = ? ORDER BY id').bind(roundId).all();
    return /** @type {Row[]} */ (results ?? []);
}

/**
 * Everyone in the room, in the order they entered it — which is the order
 * they play in — with the name they go by and when their page last asked
 * after the room.
 * @param {Db} db @param {string} roomId @param {Lang} locale
 * @returns {Promise<{ userId: string, name: string, seenAt: string | null }[]>}
 */
async function seatsOf(db, roomId, locale) {
    const { results } = await db
        .prepare(
            `SELECT sm.user_id, u.username, u.name, sm.seen_at
               FROM sneak_members sm
               LEFT JOIN "user" u ON u.id = sm.user_id
              WHERE sm.room_id = ?
              ORDER BY sm.joined_at, sm.rowid`
        )
        .bind(roomId)
        .all();
    return (results ?? []).map((row) => ({ userId: String(row.user_id), name: guestLabel(String(row.user_id), locale) ?? row.name ?? row.username ?? '·', seenAt: row.seen_at === null || row.seen_at === undefined ? null : String(row.seen_at) }));
}

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);
/** Rounds a room has opened in a day. @param {Db} db @param {string} roomId @param {string} day */
const roundsOn = (db, roomId, day) => count(db, 'SELECT COUNT(*) AS n FROM ruleta_room_rounds WHERE room_id = ? AND day = ?', roomId, day);

/**
 * The names players and players gone by: the members' as the room gives
 * them, and for whoever has left a lookup.
 * @param {Db} db @param {Iterable<unknown>} ids @param {Lang} locale @param {{ userId: string, name: string }[]} seats
 * @returns {Promise<Map<string, string>>}
 */
async function namesFor(db, ids, locale, seats) {
    /** @type {Map<string, string>} */
    const names = new Map(seats.map((seat) => [String(seat.userId), String(seat.name)]));
    const missing = [...new Set([...ids].map(String))].filter((one) => one && !names.has(one));
    for (let at = 0; at < missing.length; at += 20) {
        const some = missing.slice(at, at + 20);
        const { results } = await db.prepare(`SELECT id, name, username FROM "user" WHERE id IN (${some.map(() => '?').join(', ')})`).bind(...some).all();
        for (const row of results ?? []) names.set(String(row.id), guestLabel(String(row.id), locale) ?? row.name ?? row.username ?? '·');
    }
    for (const one of missing) if (!names.has(one)) names.set(one, guestLabel(one, locale) ?? '·');
    return names;
}

// ── Carrying a round ───────────────────────────────────────────────────

/**
 * Carry a round as far as the room takes it. A round of another day is over,
 * closed by nobody. While one is under way, a turn passes by itself when its
 * minute is spent or its player's page has been quiet long enough, and a
 * player no longer in the room loses it at once; the turn goes to the next in
 * the room's order. Nothing moves while nobody is at the table.
 * @param {Db} db @param {Row} round @param {Row} room @param {string} day
 * @returns {Promise<Row>} The round as it stands now.
 */
async function settle(db, round, room, day) {
    const id = String(round.id);
    if (phaseOf(round) === 'done') return round;
    const roomId = String(room.id);
    const locale = langOf(room);

    if (String(round.day) !== day) {
        // Closed where it stands, and said once: two pages that ask at midnight do not say it twice.
        const { meta } = await db.prepare("UPDATE ruleta_room_rounds SET phase = 'done', how = 'closed', slice = '', ended_at = datetime('now') WHERE id = ? AND phase = 'playing'").bind(id).run();
        if (Number(meta?.changes) === 1) await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, why) VALUES (?, '', 'end', 'closed')").bind(id).run();
        const over = await roundById(db, id);
        if (!over) throw new DuelError(500, 'server_error');
        return over;
    }

    for (let step = 0; step <= SNEAK.maxPlayers + 1; step++) {
        const now = Date.now();
        const seats = await seatsOf(db, roomId, locale);
        // Nobody with the room open: nothing moves until somebody comes.
        if (!seats.some((one) => !isGone(one.seenAt, now))) break;
        const holder = String(round.turn_user);
        const seat = seats.find((one) => one.userId === holder);
        if (seat && !turnIsSpent({ member: true, seenAt: seat.seenAt, turnAt: round.turn_at }, now)) break;
        const next = after(seats.map((one) => one.userId), holder);
        const moved = await db
            .prepare("UPDATE ruleta_room_rounds SET turn_user = ?, turn_at = ?, turn_no = turn_no + 1, slice = '' WHERE id = ? AND phase = 'playing' AND turn_user = ?")
            .bind(next, new Date(now).toISOString(), id, holder)
            .run();
        const why = !seat || !turnIsLate(round.turn_at, now) ? 'gone' : 'time';
        // Somebody else moved the round a moment before: its state is read again, and nothing is done twice.
        const again = await roundById(db, id);
        if (!again) throw new DuelError(500, 'server_error');
        round = again;
        if (Number(moved.meta?.changes) !== 1) continue;
        await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, why) VALUES (?, ?, 'pass', ?)").bind(id, holder, why).run();
    }
    return round;
}

/**
 * The round a player names, under way, carried to where it stands: for a move.
 * @param {Db} db
 * @param {{ userId: string, code: unknown, roundId: unknown, day: string }} move
 * @returns {Promise<{ room: Row, round: Row }>}
 */
async function playing(db, { userId, code, roundId, day }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await roundById(db, String(roundId ?? ''));
    if (!round || round.room_id !== room.id) throw new DuelError(404, 'no_round');
    round = await settle(db, round, room, day);
    if (phaseOf(round) === 'done') throw new DuelError(409, 'round_over');
    // A verdict stands after a move by a hand that passed the turn: the table reads it, and nothing moves until the next turn begins.
    if (verdictStands(round.turn_at, Date.now())) throw new DuelError(409, 'verdict_standing');
    return { room, round };
}

/**
 * A phrase for a room's round: the first of the day's own for the rooms in
 * the language that no round plays — written by Gulliver now when none is
 * waiting, as the daily's is, by the quick model only. Two rounds never play
 * one phrase: the round's `day_id` is unique.
 * @param {Db} db @param {Engine | null | undefined} ai @param {string} day @param {Lang} locale @param {Assets} [assets]
 * @returns {Promise<Row>}
 */
async function takePhrase(db, ai, day, locale, assets = undefined) {
    const waiting = await db
        .prepare('SELECT * FROM ruleta_days WHERE ruleta_date = ? AND locale = ? AND no >= ? AND no <= ? AND id NOT IN (SELECT day_id FROM ruleta_room_rounds) ORDER BY no LIMIT 1')
        .bind(day, locale, ROOM_POOL[0], ROOM_POOL[1])
        .first();
    if (waiting) return waiting;
    const last = await db.prepare('SELECT MAX(no) AS no FROM ruleta_days WHERE ruleta_date = ? AND locale = ? AND no >= ?').bind(day, locale, ROOM_POOL[0]).first();
    const no = Math.min(ROOM_POOL[1], Math.max(ROOM_POOL[0], Number(last?.no ?? ROOM_POOL[0] - 1) + 1));
    return ensureRuletaDay(db, ai, day, locale, no, assets);
}

/**
 * The room as one player sees it.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @param {Row | null} [known] The room's latest round, if the caller has it
 * @returns {Promise<RuletaRoomView>}
 */
async function viewOf(db, room, userId, day, known) {
    const roomId = String(room.id);
    const locale = langOf(room);
    const now = Date.now();
    const round = known !== undefined ? known : await latestRoundOf(db, roomId);
    const id = round ? String(round.id) : '';
    const phase = round ? phaseOf(round) : 'idle';
    const underWay = phase === 'playing';
    const over = phase === 'done';
    const seats = await seatsOf(db, roomId, locale);
    const seat = new Map(seats.map((one, index) => [one.userId, index]));
    const moves = round ? await movesOf(db, id) : [];

    // The day's rounds, and every move of them: the points are counted from these whenever they are read.
    const days = round ? /** @type {Row[]} */ ((await db.prepare('SELECT * FROM ruleta_room_rounds WHERE room_id = ? AND day = ? ORDER BY round_no').bind(roomId, day).all()).results ?? []) : [];
    const every = days.length ? /** @type {Row[]} */ ((await db.prepare(`SELECT * FROM ruleta_room_moves WHERE round_id IN (${days.map(() => '?').join(', ')}) ORDER BY id`).bind(...days.map((one) => String(one.id))).all()).results ?? []) : [];
    const movesOfRound = (/** @type {string} */ roundId) => every.filter((one) => String(one.round_id) === roundId);
    const played = new Map(days.map((one) => [String(one.id), scoresOf(movesOfRound(String(one.id)))]));

    const names = await namesFor(db, [...seat.keys(), ...moves.map((one) => String(one.user_id)), ...days.flatMap((one) => [String(one.winner)])], locale, seats);
    const name = (/** @type {unknown} */ who) => (who ? names.get(String(who)) ?? '·' : '');
    /** In the order they entered the room; whoever left it after their name. @param {{ userId: string, name: string }} a @param {{ userId: string, name: string }} b */
    const bySeat = (a, b) => (seat.get(a.userId) ?? seats.length) - (seat.get(b.userId) ?? seats.length) || a.name.localeCompare(b.name, locale);
    /** @param {Map<string, number>} points */
    const standingOf = (points) => {
        /** @type {Map<string, number>} */
        const all = new Map(points);
        // Whoever is in the room stands on the table too, though they earned nothing in it.
        for (const one of seats) if (!all.has(one.userId)) all.set(one.userId, 0);
        return [...all.entries()].map(([who, value]) => ({ userId: who, name: name(who), mine: who === userId, points: value })).sort((a, b) => b.points - a.points || bySeat(a, b));
    };

    const asked = moves.filter((one) => one.type === 'letter').map((one) => ({ letter: String(one.letter), found: Boolean(one.found), by: name(one.user_id) }));
    const scores = standingOf(round ? played.get(id) ?? new Map() : new Map());
    const mine = (/** @type {Row} */ row) => String(row.user_id) === userId;
    const ending = over ? [...moves].reverse().find((one) => one.type === 'end') : undefined;
    const holder = underWay ? seats.find((one) => one.userId === String(round?.turn_user)) : undefined;

    /** @type {RuletaRoomView} */
    const view = {
        code: String(room.code),
        locale,
        date: day,
        status: round && underWay ? 'playing' : over ? 'done' : 'idle',
        now,
        members: seats.map((one) => ({ userId: one.userId, name: one.name, host: false, mine: one.userId === userId, here: secondsSince(one.seenAt, now) < SNEAK.awayMinutes * 60 })),
        host: false,
        canTakeHost: false,
        canOpen: false,
        canClose: false,
        nextWhy: '',
        round: round
            ? {
                  id,
                  no: Number(round.round_no),
                  day: String(round.day),
                  phase: /** @type {'playing' | 'done'} */ (phase),
                  words: over ? phraseWords(round.phrase) : masked(String(round.phrase), asked.map((one) => one.letter)),
                  asked,
                  trail: moves.slice(-ROOM.trailSize).map((one) => ({
                      type: /** @type {'letter' | 'hint' | 'guess' | 'pass' | 'end'} */ (String(one.type)),
                      by: name(one.user_id),
                      mine: mine(one),
                      letter: String(one.letter ?? ''),
                      found: Boolean(one.found),
                      slice: String(one.slice ?? ''),
                      points: Number(one.points ?? 0),
                      ok: Boolean(one.ok),
                      weaker: Boolean(one.weaker),
                      phrase: Boolean(one.phrase),
                      why: String(one.why ?? ''),
                      // What was said when the phrase was said, as the table may read it; empty for every other move.
                      said: String(one.type) === 'guess' && Boolean(one.phrase) ? saidKept(one.why) : ''
                  })),
                  slice: underWay ? String(round.slice ?? '') : '',
                  turn: holder ? { userId: holder.userId, name: holder.name, mine: holder.userId === userId, left: secondsLeft(round.turn_at, now), holds: heldSeconds(round.turn_at, now) } : null,
                  turnNo: Number(round.turn_no ?? 1),
                  // The hint names the kind of the secret, and only to whoever took it.
                  hint: underWay && moves.some((one) => one.type === 'hint' && String(one.user_id) === userId) ? kindOf(String(round.kind)).hint : '',
                  scores,
                  end: over && ending ? { how: /** @type {'rule' | 'phrase' | 'complete' | 'closed'} */ (String(ending.why || round.how || HOW.closed)), by: name(ending.user_id), mine: mine(ending), at: momentOf(round.ended_at) } : over ? { how: HOW.closed, by: '', mine: false, at: momentOf(round.ended_at) } : null,
                  secret: over ? { kind: String(round.kind), param: String(round.param ?? '') } : null
              }
            : null,
        tally: [],
        earlier: []
    };

    // The day's points, and the rounds before the latest one with who took each.
    if (round) {
        /** @type {Map<string, { points: number, rounds: number }>} */
        const taken = new Map();
        for (const one of days) {
            const points = played.get(String(one.id)) ?? new Map();
            const won = String(one.day) === day && String(one.how) !== HOW.closed && String(one.winner);
            for (const [who, value] of points) {
                const held = taken.get(who) ?? { points: 0, rounds: 0 };
                taken.set(who, { points: held.points + value, rounds: held.rounds + (won === who ? 1 : 0) });
            }
            if (String(one.id) !== id) view.earlier.push({ no: Number(one.round_no), how: String(one.how || HOW.closed), by: name(one.winner), points: won ? points.get(won) ?? 0 : 0 });
        }
        // Whoever is in the room stands on the day's table too, though they earned nothing in it.
        for (const one of seats) if (!taken.has(one.userId)) taken.set(one.userId, { points: 0, rounds: 0 });
        const everyName = await namesFor(db, [...taken.keys()], locale, seats);
        view.tally = [...taken.entries()].map(([who, held]) => ({ userId: who, name: everyName.get(who) ?? '·', mine: who === userId, points: held.points, rounds: held.rounds })).sort((a, b) => b.points - a.points || b.rounds - a.rounds || bySeat(a, b));
    }

    const host = await hostOf(db, roomId);
    for (const one of view.members) one.host = one.userId === host;
    view.host = host === userId;
    view.canTakeHost = !view.host && !(host && (await isHere(db, roomId, host)));
    view.canClose = view.host && underWay;

    // A round may be opened once the last one is over: by two with the room open at least, and no more than ROOM.roundsPerDay in a day.
    if (!round || over) {
        if ((await roundsOn(db, roomId, day)) >= ROOM.roundsPerDay) view.nextWhy = 'limit';
        else if ((await withRoomOpen(db, roomId, ROOM.hereSeconds)).length < ROOM.minPlayers) view.nextWhy = 'alone';
        else view.canOpen = true;
    }
    return view;
}

// ── What the pages and the endpoints call ──────────────────────────────

/**
 * Start a room of Ruleta, in the player's language. It has no round until somebody opens one.
 * @param {Db} db @param {{ userId: string, locale: unknown, day?: string, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function createRoom(db, { userId, locale, day = today(), startLimitKey = null, joinLimitKey = null }) {
    const room = await startRoom(db, { userId, locale, day, game: GAMES.ruleta, startLimitKey, joinLimitKey });
    return viewOf(db, room, userId, day, null);
}

/**
 * Enter a room with its code. Whoever comes in while a round is under way
 * plays in it from their next turn: they are last in the room's order.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function joinRoom(db, { userId, code, day = today(), missKey = null, joinLimitKey = null }) {
    const room = await enterRoom(db, { userId, code, day, game: GAMES.ruleta, missKey, joinLimitKey });
    return viewOf(db, room, userId, day);
}

/**
 * What a player may see of a room, read only: a page's first paint. Anyone
 * not in the room learns only enough to decide to join, and that look counts
 * as a try against their account or address.
 * @param {Db} db @param {string | null | undefined} userId @param {unknown} code @param {string} [day]
 * @param {{ missKey?: string | null }} [options]
 * @returns {Promise<{ view: RuletaRoomView | null, preview: { locale: Lang, members: number, full: boolean, status: RuletaRoomView['status'] } | null } | null>}
 */
export async function readRoom(db, userId, code, day = today(), { missKey = null } = {}) {
    const looked = await lookAtRoom(db, userId, code, day, GAMES.ruleta, { missKey });
    if (!looked) return null;
    const { room, member } = looked;
    if (member) return { view: await viewOf(db, room, /** @type {string} */ (userId), day), preview: null };
    const members = await memberCount(db, String(room.id));
    const round = await latestRoundOf(db, String(room.id));
    const status = round && String(round.day) === day ? /** @type {RuletaRoomView['status']} */ (phaseOf(round) === 'playing' ? 'playing' : 'done') : 'idle';
    return { view: null, preview: { locale: langOf(room), members, full: members >= SNEAK.maxPlayers, status } };
}

/**
 * The room as it stands, once the page has asked: a turn spent or lost is
 * passed here, and a round of another day is over.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function stateOf(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await latestRoundOf(db, roomId);
    if (round && phaseOf(round) !== 'done') round = await settle(db, round, room, day);
    return viewOf(db, room, userId, day, round);
}

/**
 * Whoever opened a round waited for its phrase without asking after the room, and a
 * writing can take longer than a page gone is quiet (ROOM.goneSeconds): they
 * are set down as at the table now, whatever the wait was, or the first turn
 * — theirs, on some rounds — would pass at once. The mark is written without
 * the half-minute's spare of `seen`, for it is once a round.
 * @param {Db} db @param {string} roomId @param {string} userId
 */
const atTheTable = (db, roomId, userId) =>
    db.prepare("UPDATE sneak_members SET seen_at = datetime('now') WHERE room_id = ? AND user_id = ?").bind(roomId, userId).run();

/**
 * Open the room's next round. Anybody in the room may, once the round before
 * is over, by two with the room open at least, and no more than
 * ROOM.roundsPerDay in a day. The round takes a phrase of the day's own for
 * the rooms — written now when none is waiting — and the first turn is the
 * room's own order's, a seat on from the round before.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, day?: string, assets?: Assets }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function openRound(db, ai, { userId, code, day = today(), assets = undefined }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    const roomId = String(room.id);
    const locale = langOf(room);
    await seen(db, roomId, userId);

    // The round before this one is over before another opens; one of another day is carried to its end here.
    let last = await latestRoundOf(db, roomId);
    if (last && phaseOf(last) !== 'done') {
        last = await settle(db, last, room, day);
        if (phaseOf(last) !== 'done') throw new DuelError(409, 'round_open');
    }
    if ((await roundsOn(db, roomId, day)) >= ROOM.roundsPerDay) throw new DuelError(429, 'too_many_rounds');
    if ((await withRoomOpen(db, roomId, ROOM.hereSeconds)).length < ROOM.minPlayers) throw new DuelError(409, 'nobody_here');

    const no = Number(last?.round_no ?? 0) + 1;
    for (let attempt = 0; attempt < 4; attempt++) {
        const phrase = await takePhrase(db, ai, day, locale, assets);
        const seats = await seatsOf(db, roomId, locale);
        const first = seats[starterOf(no, seats.length)]?.userId ?? userId;
        try {
            await db
                .prepare('INSERT INTO ruleta_room_rounds (id, room_id, round_no, day, day_id, kind, param, phrase, model, reserved, turn_user, turn_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(
                    crypto.randomUUID(),
                    roomId,
                    no,
                    day,
                    String(phrase.id),
                    String(phrase.kind),
                    String(phrase.param ?? ''),
                    String(phrase.phrase),
                    String(phrase.model ?? ''),
                    Number(phrase.reserved ?? 0),
                    first,
                    new Date().toISOString()
                )
                .run();
        } catch (error) {
            if (!(error instanceof Error && /unique/i.test(error.message))) throw error;
            // Two players opened a round at once: the round that won the race is the room's.
            const won = await latestRoundOf(db, roomId);
            if (won && Number(won.round_no) === no) {
                await atTheTable(db, roomId, userId);
                return viewOf(db, room, userId, day, won);
            }
            // Another room's round took the phrase first: another is taken.
            continue;
        }
        await atTheTable(db, roomId, userId);
        const round = await latestRoundOf(db, roomId);
        if (!round || Number(round.round_no) !== no) throw new DuelError(503, 'no_round');
        return viewOf(db, room, userId, day, round);
    }
    throw new DuelError(503, 'no_phrase');
}

/**
 * Spin the wheel: a slice is given to the player whose turn it is and waits
 * to be played. Nothing is scored until it is. Never a slice whose every
 * letter was asked for already, nor the hint to one who took it. No model is asked.
 * @param {Db} db
 * @param {{ userId: string, code: unknown, roundId: unknown, day?: string, wheel?: string }} move `wheel`: RULETA_WHEEL as the route read it, for the walks
 * @returns {Promise<RuletaRoomView>}
 */
export async function spinWheel(db, { userId, code, roundId, day = today(), wheel = '' }) {
    const { room, round } = await playing(db, { userId, code, roundId, day });
    const id = String(round.id);
    if (String(round.turn_user) !== userId) throw new DuelError(409, 'not_your_turn');
    if (String(round.slice)) throw new DuelError(409, 'slice_waiting');
    const locale = langOf(room);
    const moves = await movesOf(db, id);
    const asked = lettersAsked(moves);
    const hinted = moves.some((one) => one.type === 'hint' && String(one.user_id) === userId);
    const slice = sliceFor(crypto.getRandomValues(new Uint8Array(1))[0], asked, locale, String(round.phrase), hinted, wheel);
    if (slice === 'lose') {
        // The wheel takes the turn itself: nothing waits to be played. The move stands on the trail as a pass by the wheel, and holds the next turn as a miss does.
        const next = after((await seatsOf(db, String(room.id), locale)).map((one) => one.userId), userId);
        const taken = await db
            .prepare("UPDATE ruleta_room_rounds SET slice = '', turn_user = ?, turn_at = ?, turn_no = turn_no + 1 WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ''")
            .bind(next, heldUntil(Date.now()), id, userId)
            .run();
        if (Number(taken.meta?.changes) !== 1) throw new DuelError(409, 'not_your_turn');
        await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, why, slice) VALUES (?, ?, 'pass', 'wheel', 'lose')").bind(id, userId).run();
        return viewOf(db, room, userId, day, await roundById(db, id));
    }
    const moved = await db
        .prepare("UPDATE ruleta_room_rounds SET slice = ?, turn_at = ? WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ''")
        .bind(slice || 'free', new Date().toISOString(), id, userId)
        .run();
    if (Number(moved.meta?.changes) !== 1) throw new DuelError(409, 'not_your_turn');
    return viewOf(db, room, userId, day, await roundById(db, id));
}

/**
 * Play the slice the wheel gave: a letter asked for under its restriction,
 * every place of it in the phrase coming to light and worth the slice's points
 * a place — and the last of them ending the round, as if the phrase had been
 * said. A letter found keeps the turn; one asked for in vain passes it, and
 * under double or nothing takes back all the player earned in the round. Under
 * the slice that gives a hint, the hint is taken and no letter: the turn stays.
 * No model is asked.
 * @param {Db} db
 * @param {{ userId: string, code: unknown, roundId: unknown, letter?: unknown, day?: string }} move
 * @returns {Promise<RuletaRoomView>}
 */
export async function askLetter(db, { userId, code, roundId, letter, day = today() }) {
    const { room, round } = await playing(db, { userId, code, roundId, day });
    const id = String(round.id);
    const slice = String(round.slice);
    const locale = langOf(room);
    if (String(round.turn_user) !== userId) throw new DuelError(409, 'not_your_turn');
    if (!slice) throw new DuelError(409, 'spin_first');
    const now = new Date().toISOString();

    if (slice === 'hint') {
        const took = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', turn_at = ? WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = 'hint'").bind(now, id, userId).run();
        if (Number(took.meta?.changes) !== 1) throw new DuelError(409, 'not_your_turn');
        await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type) VALUES (?, ?, 'hint')").bind(id, userId).run();
        return viewOf(db, room, userId, day, await roundById(db, id));
    }

    const asked = lettersAsked(await movesOf(db, id));
    const one = String(letter ?? '').toLowerCase();
    if (!letterAllowed(slice, one, locale)) throw new DuelError(400, isLetter(one) ? 'letter_not_allowed' : 'bad_letter');
    if (asked.includes(one)) throw new DuelError(400, 'letter_again');
    const phrase = String(round.phrase);
    const found = letterIn(phrase, one);
    const points = pointsForLetter(phrase, one, slice);
    const complete = found && isComplete(phrase, [...asked, one]);
    let moved;
    if (complete) {
        moved = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', phase = 'done', how = 'complete', winner = ?, ended_at = ? WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ?").bind(userId, now, id, userId, slice).run();
    } else if (found) {
        moved = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', turn_at = ? WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ?").bind(now, id, userId, slice).run();
    } else {
        const next = after((await seatsOf(db, String(room.id), locale)).map((one) => one.userId), userId);
        moved = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', turn_user = ?, turn_at = ?, turn_no = turn_no + 1 WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ?").bind(next, heldUntil(Date.now()), id, userId, slice).run();
    }
    if (Number(moved.meta?.changes) !== 1) throw new DuelError(409, 'not_your_turn');
    await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, letter, found, slice, points) VALUES (?, ?, 'letter', ?, ?, ?, ?)").bind(id, userId, one, found ? 1 : 0, slice, points).run();
    if (complete) await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, phrase, why) VALUES (?, ?, 'end', 1, 'complete')").bind(id, userId).run();
    return viewOf(db, room, userId, day, await roundById(db, id));
}

/**
 * Say the phrase or name the secret restriction, each on the player's own
 * turn. The phrase said ends the round; the secret named ends it with more;
 * another secret of the lists the phrase keeps as well is a lesser truth, and
 * a wrong naming: both pass the turn, and a slice that waited is dropped —
 * and both stand first as a verdict the table reads, the next turn beginning
 * after the pause.
 * No model is asked.
 * @param {Db} db
 * @param {{ userId: string, code: unknown, roundId: unknown, phrase?: unknown, kind?: unknown, param?: unknown, day?: string }} move
 * @returns {Promise<{ view: RuletaRoomView, verdict: 'right' | 'weaker' | 'wrong' }>}
 */
export async function nameInRound(db, { userId, code, roundId, phrase, kind, param, day = today() }) {
    const { room, round } = await playing(db, { userId, code, roundId, day });
    const id = String(round.id);
    const locale = langOf(room);
    if (String(round.turn_user) !== userId) throw new DuelError(409, 'not_your_turn');
    const slice = String(round.slice);
    const said = typeof phrase === 'string';
    /** @type {'right' | 'weaker' | 'wrong'} */
    let verdict = 'wrong';
    let weaker = false;
    let named = '';
    if (said) {
        if (phraseWords(phrase).length === 0) throw new DuelError(400, 'bad_guess');
        verdict = saidRight(phrase, String(round.phrase)) ? 'right' : 'wrong';
    } else {
        named = String(kind ?? '');
        if (!isKind(named) || !isParam(named, String(param ?? ''), locale)) throw new DuelError(400, 'bad_guess');
        verdict = judgeSecret(phraseWords(round.phrase), { kind: String(round.kind), param: String(round.param ?? '') }, locale, named, String(param).toLowerCase());
        weaker = verdict === 'weaker';
    }
    const now = new Date().toISOString();
    let moved;
    if (verdict === 'right') {
        moved = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', phase = 'done', how = ?, winner = ?, ended_at = ? WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ?").bind(said ? HOW.phrase : HOW.rule, userId, now, id, userId, slice).run();
    } else {
        const next = after((await seatsOf(db, String(room.id), locale)).map((one) => one.userId), userId);
        moved = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', turn_user = ?, turn_at = ?, turn_no = turn_no + 1 WHERE id = ? AND phase = 'playing' AND turn_user = ? AND slice = ?").bind(next, heldUntil(Date.now()), id, userId, slice).run();
    }
    if (Number(moved.meta?.changes) !== 1) throw new DuelError(409, 'not_your_turn');
    // What was named stays on the trail as `kind:param`, so that every page may set it aside as tried;
    // what was said stays as it was said, that the table may read it.
    await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, ok, weaker, phrase, why) VALUES (?, ?, 'guess', ?, ?, ?, ?)").bind(id, userId, verdict === 'right' ? 1 : 0, weaker ? 1 : 0, said ? 1 : 0, said ? saidKept(phrase) : `${named}:${String(param ?? '').toLowerCase()}`).run();
    if (verdict === 'right') await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, phrase, why) VALUES (?, ?, 'end', ?, ?)").bind(id, userId, said ? 1 : 0, said ? HOW.phrase : HOW.rule).run();
    return { view: await viewOf(db, room, userId, day, await roundById(db, id)), verdict };
}

/**
 * Close the round, as whoever runs the room may, whatever is done: nobody
 * takes it, the secret is told, and what each earned in it stays.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function closeRound(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    if ((await hostOf(db, roomId)) !== userId) throw new DuelError(403, 'not_host');
    let round = await latestRoundOf(db, roomId);
    if (!round || phaseOf(round) === 'done') throw new DuelError(409, 'no_round');
    round = await settle(db, round, room, day);
    if (phaseOf(round) === 'done') throw new DuelError(409, 'no_round');
    const id = String(round.id);
    const closed = await db.prepare("UPDATE ruleta_room_rounds SET slice = '', phase = 'done', how = 'closed', ended_at = datetime('now') WHERE id = ? AND phase = 'playing'").bind(id).run();
    if (Number(closed.meta?.changes) === 1) await db.prepare("INSERT INTO ruleta_room_moves (round_id, user_id, type, why) VALUES (?, ?, 'end', 'closed')").bind(id, userId).run();
    return viewOf(db, room, userId, day, await roundById(db, id));
}

/**
 * Take a player out of the room, as whoever runs it may, at any moment. What
 * they earned stays on the round's table; a turn of theirs passes at once.
 * They may come back with the code.
 * @param {Db} db @param {{ userId: string, code: unknown, target: unknown, day?: string }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function kickPlayer(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    await seen(db, String(room.id), userId);
    await takeOut(db, room, { userId, target });
    return stateOf(db, { userId, code, day });
}

/**
 * Hand the room to another of its members, as whoever runs it may; or, with
 * nobody named, take it from whoever ran it and whose page has not asked
 * after the room for SNEAK.awayMinutes.
 * @param {Db} db @param {{ userId: string, code: unknown, target?: unknown, day?: string }} input
 * @returns {Promise<RuletaRoomView>}
 */
export async function makeHost(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    await seen(db, String(room.id), userId);
    await handRoom(db, room, { userId, target });
    return viewOf(db, room, userId, day);
}

/**
 * Leave a room for good. Always possible: a turn of theirs passes by itself.
 * What was earned stays on the round's table.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 */
export async function leaveRoom(db, { userId, code }) {
    const room = await memberRoom(db, userId, code, GAMES.ruleta);
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
    await dropVoice(db, room, userId);
}

/**
 * Every room of Ruleta the player belongs to, most recently joined first,
 * with how its latest round stands, for the door.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<RuletaRoomRow[]>}
 */
export async function listRooms(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT rm.code, rm.locale,
                    (SELECT COUNT(*) FROM sneak_members sm WHERE sm.room_id = rm.id) AS members,
                    r.phase AS round_phase, r.day AS round_day
               FROM sneak_members m
               JOIN sneak_rooms rm ON rm.id = m.room_id AND rm.game = 'ruleta'
               LEFT JOIN ruleta_room_rounds r ON r.id = (SELECT x.id FROM ruleta_room_rounds x WHERE x.room_id = rm.id ORDER BY x.round_no DESC LIMIT 1)
              WHERE m.user_id = ?
              ORDER BY m.joined_at DESC, rm.created_at DESC`
        )
        .bind(userId)
        .all();
    return (results ?? []).map((row) => ({
        code: String(row.code),
        locale: /** @type {Lang} */ (row.locale),
        members: Number(row.members ?? 0),
        // A round of an earlier day is over, whatever it says.
        status: row.round_phase && row.round_day === day && String(row.round_phase) === 'playing' ? 'playing' : row.round_phase && row.round_day === day ? 'done' : 'idle'
    }));
}
