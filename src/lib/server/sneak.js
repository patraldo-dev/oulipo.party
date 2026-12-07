// src/lib/server/sneak.js
// Sneakle: Smuggle against people.
//
// A room is entered with a code, and keeps that code from day to day. Each
// day it has one round, on the day's stimulus. Every player who opens the room
// is dealt five words of their own, from the same hidden piece the day's
// Smuggle words come from, writes a piece hiding them and locks. When all who
// are counted in have locked, the round opens for reading: each player reads
// the others' pieces and picks five words in each. When all have read, the
// round is scored (src/lib/oulipo/sneak-rules.js) and the table shown.
//
// Everything here takes `db` and `ai` as arguments and imports nothing from
// the runtime, so the whole flow runs under node:test against SQLite.
// Before a round resolves, a player's words are theirs alone, and nobody's
// piece leaves the server until the round is open for reading.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').SneakView} SneakView */

import { countWords, isLang, tokenize } from '#lib/oulipo/engine.js';
import { SMUGGLE, checkSubmission, keysOverlap, smuggleKeys } from '#lib/oulipo/smuggle-rules.js';
import { SNEAK, dealWords, isCode, newCode, normalizeCode, scoreSneak, sneakPool, sneakTable } from '#lib/oulipo/sneak-rules.js';
import { guestLabel, overAddressLimit } from './guest.js';
import { DuelError, duelDay, parseJson } from './oulipo-duel.js';
import { ensureSmuggleDay } from './smuggle.js';

/** The game's day, as every function here counts it unless given one. */
const today = () => duelDay();

const POLICY = Object.freeze({ verbs: /** @type {const} */ ('families') });

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));
/** @param {unknown} error */
const isUniqueError = (error) => error instanceof Error && /unique/i.test(error.message);

// ── Reading ────────────────────────────────────────────────────────────

/** @param {Db} db @param {string} code */
const roomByCode = (db, code) => db.prepare('SELECT * FROM sneak_rooms WHERE code = ?').bind(code).first();
/** @param {Db} db @param {string} id */
const roundById = (db, id) => db.prepare('SELECT * FROM sneak_rounds WHERE id = ?').bind(id).first();
/** @param {Db} db @param {string} roomId @param {string} day */
const roundOf = (db, roomId, day) => db.prepare('SELECT * FROM sneak_rounds WHERE room_id = ? AND duel_date = ?').bind(roomId, day).first();
/** @param {Db} db @param {string} roundId @param {string} userId */
const entryOf = (db, roundId, userId) => db.prepare('SELECT * FROM sneak_entries WHERE round_id = ? AND user_id = ?').bind(roundId, userId).first();

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);
/** @param {Db} db @param {string} roundId */
const lockedIn = (db, roundId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_entries WHERE round_id = ? AND locked_at IS NOT NULL', roundId);
/** Counted in, and still to lock a piece. @param {Db} db @param {string} roundId */
const waitingWriters = (db, roundId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_entries WHERE round_id = ? AND present = 1 AND locked_at IS NULL', roundId);
/** Counted in, locked a piece, and still to read the others'. @param {Db} db @param {string} roundId */
const waitingReaders = (db, roundId) =>
    count(db, 'SELECT COUNT(*) AS n FROM sneak_entries WHERE round_id = ? AND present = 1 AND locked_at IS NOT NULL AND guessed_at IS NULL', roundId);

/**
 * A round's entries in the order the players entered the room, so the list a
 * room watches never shifts as pieces lock. Two who entered in the same
 * second stand by name. Each comes with the name its player goes by.
 * @param {Db} db @param {string} roundId
 */
async function entriesOf(db, roundId) {
    const { results } = await db
        .prepare(
            `SELECT e.*, u.username, u.name
               FROM sneak_entries e
               LEFT JOIN "user" u ON u.id = e.user_id
               LEFT JOIN sneak_rounds r ON r.id = e.round_id
               LEFT JOIN sneak_members sm ON sm.room_id = r.room_id AND sm.user_id = e.user_id
              WHERE e.round_id = ?
              ORDER BY sm.joined_at, COALESCE(u.name, u.username, ''), e.user_id`
        )
        .bind(roundId)
        .all();
    return results ?? [];
}

/** @param {Row} entry @param {Lang} locale */
const nameOf = (entry, locale) => guestLabel(String(entry.user_id), locale) ?? entry.name ?? entry.username ?? '·';

/** @param {Db} db @param {string} roomId @param {string} userId */
const isMember = async (db, roomId, userId) =>
    Boolean(await db.prepare('SELECT 1 FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(roomId, userId).first());
/** @param {Db} db @param {string} roomId */
const memberCount = async (db, roomId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_members WHERE room_id = ?', roomId);
/** @param {Db} db @param {string} userId */
const roomsIn = (db, userId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_members WHERE user_id = ?', userId);
/** @param {Db} db @param {string} userId @param {string} day */
const roomsStartedOn = (db, userId, day) =>
    count(db, 'SELECT COUNT(*) AS n FROM sneak_rooms WHERE created_by = ? AND start_day = ?', userId, day);

/**
 * Count a look at a room the player is not in. A code cannot be searched
 * for: after SNEAK.joinMissesPerDay in a day, the answer is only "enough".
 * @param {Db} db @param {string} userId @param {string} day
 */
async function countMiss(db, userId, day) {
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
 * The room a code names, and a check that the player is in it.
 * @param {Db} db @param {string} userId @param {unknown} code
 * @returns {Promise<Row>}
 */
async function memberRoom(db, userId, code) {
    const wanted = normalizeCode(code);
    const room = isCode(wanted) ? await roomByCode(db, wanted) : null;
    if (!room) throw new DuelError(404, 'no_room');
    if (!(await isMember(db, room.id, userId))) throw new DuelError(403, 'not_a_member');
    return room;
}

// ── Opening a room ─────────────────────────────────────────────────────

/**
 * The room's round for a day, made the first time anyone opens the room
 * that day. Opening the room counts the player in, unless the round is over.
 * While a player is still to lock, or still to read, asking after the room
 * counts as being there.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @returns {Promise<Row>}
 */
async function openToday(db, room, userId, day) {
    let round = await roundOf(db, room.id, day);
    if (!round) {
        try {
            await db
                .prepare('INSERT INTO sneak_rounds (id, room_id, locale, duel_date) VALUES (?, ?, ?, ?)')
                .bind(crypto.randomUUID(), room.id, room.locale, day)
                .run();
        } catch (error) {
            // Two players opened the room at once: the round that won the
            // race is the day's. Anything else is worth hearing about.
            if (!isUniqueError(error)) throw error;
        }
        round = await roundOf(db, room.id, day);
        if (!round) throw new DuelError(503, 'no_round');
    }
    if (round.status === 'writing' || round.status === 'guessing') {
        await db
            .prepare(
                `INSERT INTO sneak_entries (id, round_id, user_id, present) VALUES (?, ?, ?, 1)
                 ON CONFLICT (round_id, user_id)
                 DO UPDATE SET present = 1, updated_at = datetime('now')
                  WHERE sneak_entries.locked_at IS NULL OR sneak_entries.guessed_at IS NULL`
            )
            .bind(crypto.randomUUID(), round.id, userId)
            .run();
    }
    return round;
}

/**
 * The day's Smuggle page for the room's language: its stimulus, and the
 * hidden piece every hand is dealt from. Made once a day for the whole site.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 * @returns {Promise<Row>}
 */
async function dayOf(db, ai, round) {
    const locale = /** @type {Lang} */ (round.locale);
    if (round.day_id) {
        const row = await db.prepare('SELECT * FROM smuggle_days WHERE id = ?').bind(String(round.day_id)).first();
        if (row) return row;
    }
    let dayRow;
    try {
        dayRow = await ensureSmuggleDay(db, ai, String(round.duel_date), locale);
    } catch (error) {
        if (error instanceof DuelError) throw error;
        console.error('[sneak] day failed:', reason(error));
        throw new DuelError(503, 'prompt_failed', reason(error));
    }
    await db.prepare("UPDATE sneak_rounds SET day_id = ?, updated_at = datetime('now') WHERE id = ?").bind(String(dayRow.id), round.id).run();
    return dayRow;
}

/**
 * Deal this player their five words, if they have none yet. A hand is fixed
 * the moment it is dealt, and is never dealt to anyone else in the room.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round @param {string} userId
 * @returns {Promise<string[]>}
 */
async function dealFor(db, ai, round, userId) {
    const mine = await entryOf(db, round.id, userId);
    /** @type {string[]} */
    const held = parseJson(mine?.words, []);
    if (mine?.words && held.length) return held;
    if (!ai) throw new DuelError(503, 'no_engine');

    const dayRow = await dayOf(db, ai, round);
    const locale = /** @type {Lang} */ (round.locale);
    const pool = sneakPool(String(dayRow.gulliver_piece), String(dayRow.prompt_text), locale, SNEAK.maxPlayers);
    if (pool.length < SNEAK.wordsPerPlayer) throw new DuelError(503, 'draft_failed', 'too few words to deal');
    const hands = dealWords(pool, SNEAK.maxPlayers, String(round.id));

    // The first hand nobody in the room holds yet.
    const { results } = await db.prepare('SELECT words FROM sneak_entries WHERE round_id = ? AND words IS NOT NULL').bind(round.id).all();
    const taken = new Set((results ?? []).map((row) => JSON.stringify(parseJson(row.words, []))));
    const hand = hands.find((one) => !taken.has(JSON.stringify(one))) ?? hands[0];

    await db
        .prepare("UPDATE sneak_entries SET words = ?, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND words IS NULL")
        .bind(JSON.stringify(hand), round.id, userId)
        .run();
    // Two asks at once dealt two hands: the one that landed is the player's.
    return parseJson((await entryOf(db, round.id, userId))?.words, hand);
}

/**
 * Check the words a reader picked in a piece: five, each one word of that
 * piece, no two of them the same word.
 * @param {string} story
 * @param {unknown} words
 * @param {Lang} locale
 * @returns {string[]}
 */
function checkedGuesses(story, words, locale) {
    if (!Array.isArray(words)) throw new DuelError(400, 'words_missing');
    const tokens = tokenize(story, locale, POLICY).map((tok) => ({ tok, keys: smuggleKeys(tok.form, locale, tok.key) }));
    /** @type {string[]} */
    const picked = [];
    for (const raw of words) {
        const word = String(raw ?? '').trim().toLowerCase();
        const keys = smuggleKeys(word, locale);
        const inPiece = word && !/\s/.test(word) && tokens.some((one) => keysOverlap(keys, one.keys));
        if (!inPiece) throw new DuelError(400, 'word_not_in_piece', word);
        if (picked.some((other) => keysOverlap(smuggleKeys(other, locale), keys))) throw new DuelError(400, 'word_twice', word);
        picked.push(word);
    }
    if (picked.length !== SNEAK.wordsPerPlayer) throw new DuelError(400, 'words_count');
    return picked;
}

// ── Resolving a round ──────────────────────────────────────────────────

/**
 * Stop waiting for whoever has been away. A player the room waits for whose
 * last look at it was SNEAK.staleWaitMinutes ago or more is left out, as they
 * would be at the end of the day. Someone who has only just arrived never is.
 * @param {Db} db @param {string} roundId @param {'writing' | 'guessing'} phase
 */
async function leaveOutNoShows(db, roundId, phase) {
    const stillTo = phase === 'writing' ? 'locked_at IS NULL' : 'locked_at IS NOT NULL AND guessed_at IS NULL';
    await db
        .prepare(
            `UPDATE sneak_entries SET present = 0, updated_at = datetime('now')
              WHERE round_id = ? AND present = 1 AND ${stillTo}
                AND datetime(updated_at) <= datetime('now', ?)`
        )
        .bind(roundId, `-${SNEAK.staleWaitMinutes} minutes`)
        .run();
}

/**
 * Carry a round as far as it will go. From writing to reading once enough
 * have locked and nobody counted in is still to write; from reading to the
 * table once every reader has read. Whoever has been away too long is not
 * waited for.
 * @param {Db} db @param {Row} round
 */
async function settleIfReady(db, round) {
    if (round.status === 'writing') {
        if ((await lockedIn(db, round.id)) < SNEAK.minPlayers) return;
        if ((await waitingWriters(db, round.id)) > 0) {
            await leaveOutNoShows(db, round.id, 'writing');
            if ((await waitingWriters(db, round.id)) > 0) return;
        }
        await db
            .prepare("UPDATE sneak_rounds SET status = 'guessing', opened_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'writing'")
            .bind(round.id)
            .run();
    }
    if (round.status === 'writing' || round.status === 'guessing') {
        if ((await waitingReaders(db, round.id)) > 0) {
            await leaveOutNoShows(db, round.id, 'guessing');
            if ((await waitingReaders(db, round.id)) > 0) return;
        }
        await resolveRound(db, round.id);
    }
}

/** Resolve the room's rounds from earlier days, whose day has ended. @param {Db} db @param {string} roomId @param {string} day */
async function settlePast(db, roomId, day) {
    const { results } = await db
        .prepare("SELECT id, status FROM sneak_rounds WHERE room_id = ? AND duel_date < ? AND status IN ('writing', 'guessing') ORDER BY duel_date")
        .bind(roomId, day)
        .all();
    for (const row of results ?? []) {
        const round = /** @type {Row} */ (await roundById(db, String(row.id)));
        await settleIfReady(db, round);
        // A day that ended with someone still to write had no round.
        if (row.status === 'writing') {
            await db
                .prepare("UPDATE sneak_rounds SET status = 'lapsed', resolved_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'writing'")
                .bind(String(row.id))
                .run();
        }
    }
}

/**
 * Score what every reader picked, and keep each player's points. Readers who
 * never read do not count for or against a writer.
 * @param {Db} db @param {Row} round @param {Row[]} entries The locked entries
 * @param {Lang} locale
 */
async function scoredOf(db, round, entries, locale) {
    const { results } = await db.prepare('SELECT * FROM sneak_guesses WHERE round_id = ?').bind(round.id).all();
    const byEntryId = new Map(entries.map((entry) => [String(entry.id), String(entry.user_id)]));
    return scoreSneak({
        entries: entries.map((entry) => ({ userId: String(entry.user_id), words: parseJson(entry.words, []), story: String(entry.story ?? '') })),
        guesses: (results ?? []).map((guess) => ({
            entryUserId: byEntryId.get(String(guess.entry_id)) ?? '',
            readerId: String(guess.user_id),
            words: parseJson(guess.words, [])
        })),
        lang: locale
    });
}

/** Score a round once every reader has read. @param {Db} db @param {string} roundId */
async function resolveRound(db, roundId) {
    const round = await roundById(db, roundId);
    if (!round || round.status !== 'guessing') return;
    const entries = (await entriesOf(db, roundId)).filter((entry) => entry.locked_at);
    if (entries.length < SNEAK.minPlayers) {
        await db
            .prepare("UPDATE sneak_rounds SET status = 'lapsed', resolved_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
            .bind(roundId)
            .run();
        return;
    }
    const locale = /** @type {Lang} */ (round.locale);
    const scored = await scoredOf(db, round, entries, locale);
    for (const player of scored.players) {
        await db
            .prepare('UPDATE sneak_entries SET smuggled = ?, caught = ?, score = ?, updated_at = datetime(\'now\') WHERE round_id = ? AND user_id = ?')
            .bind(player.smuggled, player.caught, player.score, roundId, player.userId)
            .run();
    }
    const byUserId = new Map(entries.map((entry) => [String(entry.user_id), String(entry.id)]));
    for (const piece of scored.pieces) {
        for (const read of piece.reads) {
            await db
                .prepare("UPDATE sneak_guesses SET hits = ?, misses = ?, points = ?, detail = ? WHERE round_id = ? AND entry_id = ? AND user_id = ?")
                .bind(
                    read.hits.length,
                    read.decoys.length,
                    read.points,
                    JSON.stringify({ hits: read.hits, decoys: read.decoys }),
                    roundId,
                    byUserId.get(piece.userId) ?? '',
                    read.readerId
                )
                .run();
        }
    }
    await db
        .prepare("UPDATE sneak_rounds SET status = 'resolved', players = ?, resolved_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'guessing'")
        .bind(entries.length, roundId)
        .run();
}

// ── What a player may see ──────────────────────────────────────────────

/**
 * The result of a resolved round, as one player sees it: the table, and every
 * piece with its five words revealed and each reader's picks.
 * @param {Db} db @param {Row} round @param {Row[]} entries @param {string} userId
 * @param {Lang} locale
 * @returns {Promise<NonNullable<SneakView['result']>>}
 */
async function resultOf(db, round, entries, userId, locale) {
    const locked = entries.filter((entry) => entry.locked_at);
    const scored = await scoredOf(db, round, locked, locale);
    const names = locked.map((entry) => ({ userId: String(entry.user_id), name: nameOf(entry, locale) }));
    const called = new Map(names.map((one) => [one.userId, one.name]));
    const mine = scored.players.find((player) => player.userId === userId) ?? null;
    return {
        players: locked.length,
        table: sneakTable(scored, names, userId),
        mine: mine ? { smuggled: mine.smuggled, caught: mine.caught, score: mine.score } : null,
        pieces: scored.pieces.map((piece) => {
            const entry = locked.find((one) => String(one.user_id) === piece.userId);
            return {
                userId: piece.userId,
                name: called.get(piece.userId) ?? '·',
                story: String(entry?.story ?? ''),
                words: piece.words.map((one) => one.word),
                smuggled: piece.words.filter((one) => one.caughtBy.length === 0).map((one) => one.word),
                spotted: piece.words.filter((one) => one.caughtBy.length > 0).map((one) => one.word),
                decoys: [...new Set(piece.reads.flatMap((read) => read.decoys))],
                caughtBy: piece.words.map((one) => ({ word: one.word, names: one.caughtBy.map((reader) => called.get(reader) ?? '·') })),
                reads: piece.reads.map((read) => ({
                    readerId: read.readerId,
                    name: called.get(read.readerId) ?? '·',
                    mine: read.readerId === userId,
                    hits: read.hits,
                    decoys: read.decoys,
                    points: read.points
                }))
            };
        })
    };
}

/**
 * The room as one player sees it.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @param {Row} [known] The day's round, if the caller has it
 * @returns {Promise<SneakView>}
 */
async function viewOf(db, room, userId, day, known) {
    const round = known !== undefined ? known : await roundOf(db, room.id, day);
    const entries = round ? await entriesOf(db, round.id) : [];
    const mine = entries.find((entry) => entry.user_id === userId) ?? null;
    const status = /** @type {SneakView['status']} */ (round?.status ?? 'writing');
    const writing = status === 'writing';
    const reading = status === 'guessing' || status === 'resolved';
    const over = status === 'resolved' || status === 'lapsed';
    const locale = /** @type {Lang} */ (room.locale);

    let prompt = '';
    if (round?.day_id) {
        const dayRow = await db.prepare('SELECT prompt_text FROM smuggle_days WHERE id = ?').bind(String(round.day_id)).first();
        prompt = String(dayRow?.prompt_text ?? '');
    }

    const you = /** @type {SneakView['you']} */ (
        !mine
            ? over
                ? 'late'
                : 'none'
            : !mine.locked_at
              ? over
                  ? 'late'
                  : mine.present
                    ? 'writing'
                    : 'out'
              : over
                ? 'done'
                : mine.guessed_at
                  ? 'guessed'
                  : mine.present
                    ? 'guessing'
                    : 'out'
    );

    /** @type {{ userId: string, name: string, story: string, guessed: boolean }[]} */
    let pieces = [];
    if (reading) {
        const { results } = await db.prepare('SELECT entry_id FROM sneak_guesses WHERE round_id = ? AND user_id = ?').bind(round?.id ?? '', userId).all();
        const read = new Set((results ?? []).map((row) => String(row.entry_id)));
        pieces = entries
            .filter((entry) => entry.locked_at && entry.user_id !== userId)
            .map((entry) => ({ userId: String(entry.user_id), name: nameOf(entry, locale), story: String(entry.story ?? ''), guessed: read.has(String(entry.id)) }));
    }

    /** @type {SneakView} */
    const view = {
        code: String(room.code),
        locale,
        date: day,
        status,
        you,
        prompt,
        promptReady: Boolean(prompt),
        words: parseJson(mine?.words, []),
        locked: entries.filter((entry) => entry.locked_at).length,
        present: entries.filter((entry) => entry.present && !entry.locked_at).length,
        players: entries
            .filter((entry) => entry.locked_at || (entry.present && writing))
            .map((entry) => ({
                userId: String(entry.user_id),
                name: nameOf(entry, locale),
                locked: Boolean(entry.locked_at),
                mine: entry.user_id === userId,
                guessed: Boolean(entry.guessed_at)
            })),
        pieces,
        result: null,
        earlier: []
    };
    if (status === 'resolved' && round) view.result = await resultOf(db, round, entries, userId, locale);
    const { results } = await db
        .prepare(
            `SELECT r.duel_date, r.status, e.score
               FROM sneak_rounds r
               LEFT JOIN sneak_entries e ON e.round_id = r.id AND e.user_id = ?
              WHERE r.room_id = ? AND r.duel_date < ? AND r.status IN ('resolved', 'lapsed')
              ORDER BY r.duel_date DESC
              LIMIT 7`
        )
        .bind(userId, room.id, day)
        .all();
    view.earlier = (results ?? []).map((row) => ({
        date: String(row.duel_date),
        status: row.status === 'resolved' ? 'resolved' : 'lapsed',
        score: row.score === null || row.score === undefined ? null : Number(row.score)
    }));
    return view;
}

// ── What the pages and the endpoints call ──────────────────────────────

/**
 * Start a room, in the player's language, and count them in for today.
 * @param {Db} db @param {{ userId: string, locale: unknown, day?: string, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<SneakView>}
 */
export async function createRoom(db, { userId, locale, day = today(), startLimitKey = null, joinLimitKey = null }) {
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
                .prepare('INSERT INTO sneak_rooms (id, code, locale, created_by, start_day) VALUES (?, ?, ?, ?, ?)')
                .bind(id, newCode(), locale, userId, day)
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
    await openToday(db, room, userId, day);
    return viewOf(db, room, userId, day);
}

/**
 * Enter a room with its code, and count the player in for today. A code
 * that is nobody's is not told apart from a room the player is not in.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<SneakView>}
 */
export async function joinRoom(db, { userId, code, day = today(), missKey = null, joinLimitKey = null }) {
    const wanted = normalizeCode(code);
    const room = isCode(wanted) ? await roomByCode(db, wanted) : null;
    const member = room ? await isMember(db, room.id, userId) : false;
    if (!room || !member) await countMiss(db, missKey || userId, day);
    if (!room) throw new DuelError(404, 'no_room');
    if (!member) {
        if ((await memberCount(db, room.id)) >= SNEAK.maxPlayers) throw new DuelError(409, 'room_full');
        if ((await roomsIn(db, userId)) >= SNEAK.roomsPerMember) throw new DuelError(429, 'too_many_rooms');
        if (joinLimitKey && (await overAddressLimit(db, joinLimitKey, day, SNEAK.roomsPerMember))) {
            throw new DuelError(429, 'too_many_rooms');
        }
        await db.prepare('INSERT INTO sneak_members (room_id, user_id) VALUES (?, ?)').bind(room.id, userId).run();
    }
    const round = await openToday(db, room, userId, day);
    return viewOf(db, room, userId, day, round);
}

/**
 * What a player may see of a room, read only: a page's first paint, before
 * it has asked to be dealt in. Anyone who is not in the room learns only
 * enough to decide to join, and that look counts as a try against their
 * account or address.
 * @param {Db} db @param {string | null} userId @param {unknown} code @param {string} [day]
 * @param {{ missKey?: string | null }} [options]
 * @returns {Promise<{ view: SneakView | null, preview: { locale: Lang, members: number, full: boolean, status: SneakView['status'] } | null } | null>}
 */
export async function readSneak(db, userId, code, day = today(), { missKey = null } = {}) {
    const wanted = normalizeCode(code);
    const room = isCode(wanted) ? await roomByCode(db, wanted) : null;
    if (!room) return null;
    if (userId && (await isMember(db, room.id, userId))) return { view: await viewOf(db, room, userId, day), preview: null };
    await countMiss(db, missKey || userId || 'anon', day);
    const members = await memberCount(db, room.id);
    const round = await roundOf(db, room.id, day);
    return {
        view: null,
        preview: {
            locale: /** @type {Lang} */ (room.locale),
            members,
            full: members >= SNEAK.maxPlayers,
            status: /** @type {SneakView['status']} */ (round?.status ?? 'writing')
        }
    };
}

/**
 * The room as it stands, once the page has asked: earlier days are settled,
 * the player is counted in for today, and today's round is carried as far as
 * it will go.
 * @param {Db} db @param {string} userId @param {unknown} code @param {string} [day]
 * @returns {Promise<SneakView>}
 */
export async function stateOf(db, userId, code, day = today()) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    const round = await openToday(db, room, userId, day);
    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Deal the player their words, and give them the stimulus to write from.
 * Returns only what this player may know: never another hand, never a piece.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<{ prompt: { id: string | null, text: string }, words: string[] }>}
 */
export async function prepareSneak(db, ai, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    const round = await openToday(db, room, userId, day);
    /** @type {string[]} */
    let words = parseJson((await entryOf(db, round.id, userId))?.words, []);
    if (round.status === 'writing' && words.length < SNEAK.wordsPerPlayer) {
        words = await dealFor(db, ai, round, userId);
    }
    const dayRow = round.status === 'writing' || round.day_id ? await dayOf(db, ai, round) : null;
    return {
        prompt: { id: dayRow ? String(dayRow.id) : null, text: String(dayRow?.prompt_text ?? '') },
        words: /** @type {string[]} */ (words)
    };
}

/**
 * Lock a player's piece for the day. The piece and the five words are
 * checked again here, whatever the page sent. When this was the last player
 * counted in, the round opens for reading here and now.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, story: unknown }} input
 * @returns {Promise<SneakView>}
 */
export async function lockSneak(db, { userId, code, day = today(), story }) {
    const room = await memberRoom(db, userId, code);
    const round = await roundOf(db, room.id, day);
    if (!round) throw new DuelError(404, 'no_round');
    if (round.status !== 'writing') throw new DuelError(409, 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    if (!mine) throw new DuelError(403, 'not_a_member');
    if (mine.locked_at) throw new DuelError(409, 'already_locked');

    const locale = /** @type {Lang} */ (room.locale);
    /** @type {string[]} */
    const words = parseJson(mine.words, []);
    if (words.length < SNEAK.wordsPerPlayer) throw new DuelError(409, 'no_words');
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');
    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > SMUGGLE.maxChars) throw new DuelError(400, 'story_too_long');
    const wc = countWords(clean);
    if (wc < SMUGGLE.minWords) throw new DuelError(400, 'story_too_short');
    if (wc > SMUGGLE.maxWords) throw new DuelError(400, 'story_too_long');
    const checked = checkSubmission(clean, words, locale);
    if (checked.missing.length > 0) throw new DuelError(400, 'words_missing', checked.missing.join(', '));

    const saved = await db
        .prepare(
            `UPDATE sneak_entries SET story = ?, word_count = ?, locked_at = datetime('now'), present = 1, updated_at = datetime('now')
              WHERE round_id = ? AND user_id = ? AND locked_at IS NULL`
        )
        .bind(clean, wc, round.id, userId)
        .run();
    // Someone else's tab locked first.
    if (saved.meta?.changes !== 1) throw new DuelError(409, 'already_locked');

    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Lock a reader's five picks in one piece. When this was the last pick the
 * round waited for, it is scored here and now.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, target: unknown, words: unknown }} input
 * @returns {Promise<SneakView>}
 */
export async function guessSneak(db, { userId, code, day = today(), target, words }) {
    const room = await memberRoom(db, userId, code);
    const round = await roundOf(db, room.id, day);
    if (!round) throw new DuelError(404, 'no_round');
    if (round.status !== 'guessing') throw new DuelError(409, round.status === 'writing' ? 'not_yet' : 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    // Only someone whose own piece is locked reads the others'.
    if (!mine?.locked_at) throw new DuelError(409, 'not_in');
    const whose = String(target ?? '');
    if (whose === userId) throw new DuelError(400, 'own_piece');
    const theirs = await entryOf(db, round.id, whose);
    if (!theirs?.locked_at) throw new DuelError(404, 'no_piece');

    const picked = checkedGuesses(String(theirs.story ?? ''), words, /** @type {Lang} */ (room.locale));
    try {
        await db
            .prepare('INSERT INTO sneak_guesses (id, round_id, entry_id, user_id, words) VALUES (?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), round.id, theirs.id, userId, JSON.stringify(picked))
            .run();
    } catch (error) {
        if (isUniqueError(error)) throw new DuelError(409, 'already_guessed');
        throw error;
    }

    // Every other piece read: this reader is done.
    const toRead = (await lockedIn(db, round.id)) - 1;
    const read = await count(db, 'SELECT COUNT(*) AS n FROM sneak_guesses WHERE round_id = ? AND user_id = ?', round.id, userId);
    if (read >= toRead) {
        await db
            .prepare("UPDATE sneak_entries SET guessed_at = datetime('now'), present = 1, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND guessed_at IS NULL")
            .bind(round.id, userId)
            .run();
    }
    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Sit out today: while writing, no longer counted in; while reading, give up
 * reading and take nothing from it. Only while there is nothing to keep.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function sitOut(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    const round = await roundOf(db, room.id, day);
    if (round?.status === 'writing') {
        const mine = await entryOf(db, round.id, userId);
        if (mine?.locked_at) throw new DuelError(409, 'already_locked');
        await db
            .prepare("UPDATE sneak_entries SET present = 0, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND locked_at IS NULL")
            .bind(round.id, userId)
            .run();
    } else if (round?.status === 'guessing') {
        await db
            .prepare("UPDATE sneak_entries SET present = 0, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND guessed_at IS NULL")
            .bind(round.id, userId)
            .run();
    }
    if (round) await settleIfReady(db, round);
    return viewOf(db, room, userId, day, round ?? undefined);
}

/**
 * Leave a room for good. A player whose locked piece the others are reading
 * stays in today's result; they can leave tomorrow.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 */
export async function leaveRoom(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    const round = await roundOf(db, room.id, day);
    if (round && (round.status === 'writing' || round.status === 'guessing')) {
        const mine = await entryOf(db, round.id, userId);
        // With others locked in the same round, a locked piece is part of it; alone, a player may always close and leave.
        if (mine?.locked_at && (await lockedIn(db, round.id)) > 1) throw new DuelError(409, 'already_locked');
        await db.prepare('DELETE FROM sneak_guesses WHERE round_id = ? AND user_id = ?').bind(round.id, userId).run();
        await db.prepare('DELETE FROM sneak_entries WHERE round_id = ? AND user_id = ?').bind(round.id, userId).run();
    }
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
    if (round) await settleIfReady(db, round);
}

/**
 * Every Sneakle room the player currently belongs to, most recently joined
 * first, so `/sneakle` can show their rooms to re-enter, copy, or leave.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<import('#lib/oulipo/types.js').SneakRoomRow[]>}
 */
export async function listRooms(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT rm.code, rm.locale,
                    (SELECT COUNT(*) FROM sneak_members sm WHERE sm.room_id = rm.id) AS members,
                    r.status AS round_status,
                    (SELECT COUNT(*) FROM sneak_entries e WHERE e.round_id = r.id AND e.present = 1) AS present,
                    (SELECT COUNT(*) FROM sneak_entries e WHERE e.round_id = r.id AND e.locked_at IS NOT NULL) AS locked,
                    (SELECT e.locked_at FROM sneak_entries e WHERE e.round_id = r.id AND e.user_id = m.user_id) AS my_locked,
                    (SELECT e.guessed_at FROM sneak_entries e WHERE e.round_id = r.id AND e.user_id = m.user_id) AS my_guessed
               FROM sneak_members m
               JOIN sneak_rooms rm ON rm.id = m.room_id
               LEFT JOIN sneak_rounds r ON r.room_id = rm.id AND r.duel_date = ?
              WHERE m.user_id = ?
              ORDER BY m.joined_at DESC, rm.created_at DESC`
        )
        .bind(day, userId)
        .all();
    return (results ?? []).map((row) => {
        const status = /** @type {import('#lib/oulipo/types.js').SneakRoomRow['status']} */ (row.round_status || 'idle');
        const youLocked = Boolean(row.my_locked);
        const underWay = status === 'writing' || status === 'guessing';
        return {
            code: String(row.code),
            locale: /** @type {Lang} */ (row.locale),
            members: Number(row.members ?? 0),
            status,
            present: Number(row.present ?? 0),
            locked: Number(row.locked ?? 0),
            youLocked,
            youGuessed: Boolean(row.my_guessed),
            canLeave: !(underWay && youLocked && Number(row.locked ?? 0) > 1)
        };
    });
}

/**
 * For the landing page: of the player's rooms with a round under way today,
 * how many count them in, and how many of those are waiting on them.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<{ open: number, waiting: number }>}
 */
export async function sneakStatus(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT e.locked_at AS my_locked, e.guessed_at AS my_guessed, r.status,
                    (SELECT COUNT(*) FROM sneak_entries o WHERE o.round_id = r.id AND o.locked_at IS NOT NULL) AS locked
               FROM sneak_members m
               JOIN sneak_rounds r ON r.room_id = m.room_id AND r.duel_date = ? AND r.status IN ('writing', 'guessing')
               JOIN sneak_entries e ON e.round_id = r.id AND e.user_id = m.user_id AND e.present = 1
              WHERE m.user_id = ?`
        )
        .bind(day, userId)
        .all();
    const open = results ?? [];
    return {
        open: open.length,
        waiting: open.filter((row) => (row.status === 'writing' ? !row.my_locked && Number(row.locked) > 0 : row.my_locked && !row.my_guessed)).length
    };
}

/**
 * Today's Sneakle board for a language: what each member took from the
 * rounds that resolved today, most first. Honors the board opt-out; fails
 * closed on a database error.
 * @param {Db} db @param {Lang} locale @param {string} day
 * @param {{ userId?: string | null }} [options]
 * @returns {Promise<import('#lib/oulipo/types.js').SneakBoardRow[]>}
 */
export async function getSneakBoard(db, locale, day, { userId = null } = {}) {
    try {
        const { results } = await db
            .prepare(
                `SELECT e.user_id, u.username, u.name,
                        SUM(e.score) AS score, SUM(e.smuggled) AS smuggled, SUM(e.caught) AS caught,
                        COUNT(*) AS rooms, MIN(r.resolved_at) AS first_at
                   FROM sneak_entries e
                   JOIN sneak_rounds r ON r.id = e.round_id
                   JOIN "user" u ON u.id = e.user_id
                  WHERE r.duel_date = ? AND r.locale = ? AND r.status = 'resolved' AND u.show_in_scoreboard = 1
                  GROUP BY e.user_id
                  ORDER BY score DESC, smuggled DESC, caught DESC, first_at ASC, u.name ASC
                  LIMIT 20`
            )
            .bind(day, locale)
            .all();
        return (results ?? []).map((row, i) => ({
            id: String(row.user_id),
            mine: Boolean(userId) && String(row.user_id) === userId,
            name: String(row.name ?? row.username ?? '·'),
            score: Number(row.score ?? 0),
            smuggled: Number(row.smuggled ?? 0),
            caught: Number(row.caught ?? 0),
            rooms: Number(row.rooms ?? 0),
            rank: i + 1
        }));
    } catch (error) {
        console.error('[sneak] board failed:', reason(error));
        return [];
    }
}
