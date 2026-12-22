// src/lib/server/sneak.js
// Sneakle: Smuggle against people.
//
// A room is entered with a code, and keeps that code from day to day. Whoever
// started it runs it: they may take a player out of it, at any moment, and
// hand it on. Its first round of the day is on the day's stimulus; any round
// after it has a stimulus of its own, and anyone in the room may open it once
// the one before is over. Every player is dealt five words of their own, from
// the same hidden piece the round's words come from, writes a piece hiding
// them and locks. When all who are counted in have locked, the round opens for
// reading: each player reads the others' pieces and picks five words in each.
// When all have read, the round is scored (src/lib/oulipo/sneak-rules.js) and
// the table shown.
//
// Everything here takes `db` and `ai` as arguments and imports nothing from
// the runtime, so the whole flow runs under node:test against SQLite.
// Before a round resolves, a player's words are theirs alone, and nobody's
// piece leaves the server until the round is open for reading. The room
// itself — its code, who is in it, who runs it — is in rooms.js, and Basta
// plays in rooms of the same kind.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').SneakView} SneakView */

import { countWords, tokenize } from '#lib/oulipo/engine.js';
import { SMUGGLE, checkSubmission, keysOverlap, smuggleKeys } from '#lib/oulipo/smuggle-rules.js';
import { SNEAK, dealWords, scoreSneak, sneakPool, sneakTable } from '#lib/oulipo/sneak-rules.js';
import { ROOM_CLOCK, clockPhase, roomClockOf } from '#lib/oulipo/clock-rules.js';
import { guestLabel } from './guest.js';
import { DuelError, duelDay, parseJson } from './oulipo-duel.js';
import { ensureSmuggleDay, writeSmugglePage } from './smuggle.js';
import { oneWrites } from './once.js';
import { closeClock, closeRoundClocks, clockMarks, clockOf } from './clock.js';
import { lightRoomClock, putOutRoomClock, roomClockView, stopRoomClock } from './room-clock.js';
import { challengeVerdict } from './sneak-gulliver.js';
import { GAMES, atTable, dropVoice, enterRoom, handRoom, hostOf, isHere, lookAtRoom, memberCount, memberRoom as roomOfMember, seen, startRoom, takeOut } from './rooms.js';

/** The game's day, as every function here counts it unless given one. */
const today = () => duelDay();

const POLICY = Object.freeze({ verbs: /** @type {const} */ ('families') });

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));
/** @param {unknown} error */
const isUniqueError = (error) => error instanceof Error && /unique/i.test(error.message);

// ── Reading ────────────────────────────────────────────────────────────

/** @param {Db} db @param {string} id */
const roundById = (db, id) => db.prepare('SELECT * FROM sneak_rounds WHERE id = ?').bind(id).first();
/** The room's latest round, which is the one under way or the last one over. @param {Db} db @param {string} roomId */
const latestRound = (db, roomId) => db.prepare('SELECT * FROM sneak_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1').bind(roomId).first();
/** A round's own page, once it is written. @param {Db} db @param {string} roundId */
const ownPageOf = (db, roundId) =>
    db
        .prepare('SELECT id, prompt_text, gulliver_piece FROM sneak_rounds WHERE id = ? AND prompt_text IS NOT NULL AND gulliver_piece IS NOT NULL')
        .bind(roundId)
        .first();
/** @param {Db} db @param {string} roundId @param {string} userId */
const entryOf = (db, roundId, userId) => db.prepare('SELECT * FROM sneak_entries WHERE round_id = ? AND user_id = ?').bind(roundId, userId).first();

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);
/** Whether the player of an entry is still in the room its round belongs to. @param {string} e The entry's alias in the query */
const stillInRoom = (e) => `EXISTS (SELECT 1 FROM sneak_rounds r JOIN sneak_members m ON m.room_id = r.room_id WHERE r.id = ${e}.round_id AND m.user_id = ${e}.user_id)`;
/** @param {Db} db @param {string} roundId */
const lockedIn = (db, roundId) => count(db, 'SELECT COUNT(*) AS n FROM sneak_entries WHERE round_id = ? AND locked_at IS NOT NULL', roundId);
/**
 * Counted in, and still to lock a piece. Whoever has been taken out of the
 * room, or left it, is not waited for, whatever their entry says: a page of
 * theirs may have asked once more in the very moment they went.
 * @param {Db} db @param {string} roundId */
const waitingWriters = (db, roundId) =>
    count(db, `SELECT COUNT(*) AS n FROM sneak_entries e WHERE e.round_id = ? AND e.present = 1 AND e.locked_at IS NULL AND ${stillInRoom('e')}`, roundId);
/**
 * Counted in, locked a piece, and still to read the others'.
 * @param {Db} db @param {string} roundId */
const waitingReaders = (db, roundId) =>
    count(
        db,
        `SELECT COUNT(*) AS n FROM sneak_entries e WHERE e.round_id = ? AND e.present = 1 AND e.locked_at IS NOT NULL AND e.guessed_at IS NULL AND ${stillInRoom('e')}`,
        roundId
    );
/**
 * Writers counted in whose page asked after the room a moment ago: those at
 * their sheet with the room open now.
 * @param {Db} db @param {string} roundId
 */
const writingHere = (db, roundId) =>
    count(
        db,
        `SELECT COUNT(*) AS n FROM sneak_entries e WHERE e.round_id = ? AND e.present = 1 AND e.locked_at IS NULL AND ${stillInRoom('e')}
            AND datetime(e.updated_at) >= datetime('now', ?)`,
        roundId,
        `-${ROOM_CLOCK.openSeconds} seconds`
    );

/**
 * A round's entries in the order the players entered the room, so the list a
 * room watches never shifts as pieces lock. Two who entered in the same
 * second stand by name. Each comes with the name its player goes by. A
 * player since taken out of the room keeps their place by when they were
 * counted in.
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
              ORDER BY COALESCE(sm.joined_at, e.created_at), COALESCE(u.name, u.username, ''), e.user_id`
        )
        .bind(roundId)
        .all();
    return results ?? [];
}

/** @param {Row} entry @param {Lang} locale */
const nameOf = (entry, locale) => guestLabel(String(entry.user_id), locale) ?? entry.name ?? entry.username ?? '·';

/** Rounds a room has had in a day, the day's first included. @param {Db} db @param {string} roomId @param {string} day */
const roundsOn = (db, roomId, day) => count(db, 'SELECT COUNT(*) AS n FROM sneak_rounds WHERE room_id = ? AND duel_date = ?', roomId, day);

/** The Sneakle room a code names, and a check that the player is in it. @param {Db} db @param {string} userId @param {unknown} code */
const memberRoom = (db, userId, code) => roomOfMember(db, userId, code, GAMES.sneak);

/** The round a Sneakle clock belongs to: the room's latest round, the one under way. @param {string} roundId */
export const sneakClockKey = (roundId) => `round:${roundId}`;
/** The reading of a round, as a clock of its own knows it. @param {string} roundId */
export const sneakReadClockKey = (roundId) => `read:${roundId}`;

/**
 * The room's latest round, as a clock knows it; null when the room has had
 * none. The reading (`phase` 'read') may have a clock of its own, and only
 * once the round is open for it.
 * @param {Db} db @param {string} userId @param {unknown} code @param {string} day
 * @param {'write' | 'read'} [phase]
 * @returns {Promise<string | null>}
 */
export async function sneakClockRound(db, userId, code, day = today(), phase = 'write') {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    const round = await latestRound(db, room.id);
    if (!round) return null;
    if (phase === 'read') return round.status === 'guessing' ? sneakReadClockKey(String(round.id)) : null;
    return sneakClockKey(String(round.id));
}

// ── Opening a room ─────────────────────────────────────────────────────

/**
 * Whether the clock the room lit for a round has run out. From then on the
 * round is written no more: nobody is counted in to write, and whoever has
 * not locked a piece is left out of it (leaveOutAtZero).
 * @param {Row} round
 */
const ranOut = (round) => {
    const clock = roomClockOf(round);
    return clock !== null && Date.now() >= clock.endsAt;
};

/**
 * Count a player into a round under way. While they are still to lock, or
 * still to read, asking after the room counts as being there; never so for
 * one who stepped out of the round, who stays out until they come back in,
 * nor for one who is no longer in the room, whose page may ask once more
 * after they were taken out. And never to write once the clock the room lit
 * for the round has run out.
 * @param {Db} db @param {Row} room @param {Row} round @param {string} userId
 */
async function countIn(db, room, round, userId) {
    // Once the clock the room lit for the round has run out, whoever holds no locked piece is of the round for good: a page of theirs asking — once the round is open for reading too — does not bring them back.
    if (ranOut(round) && !(await entryOf(db, round.id, userId))?.locked_at) return;
    await db
        .prepare(
            `INSERT INTO sneak_entries (id, round_id, user_id, present)
             SELECT ?, ?, ?, 1 WHERE EXISTS (SELECT 1 FROM sneak_members WHERE room_id = ? AND user_id = ?)
             ON CONFLICT (round_id, user_id)
             DO UPDATE SET present = 1, updated_at = datetime('now')
              WHERE sneak_entries.sat_out = 0 AND (sneak_entries.locked_at IS NULL OR sneak_entries.guessed_at IS NULL)
                AND EXISTS (SELECT 1 FROM sneak_members WHERE room_id = ? AND user_id = ?)`
        )
        .bind(crypto.randomUUID(), round.id, userId, room.id, userId, room.id, userId)
        .run();
}

/**
 * Start the room's next round, numbered after its last. Two asks at once
 * start one: the round that won the race is the room's.
 * @param {Db} db @param {Row} room @param {string} day @param {boolean} ownPage Whether the round has a page of its own
 * @returns {Promise<Row>}
 */
async function startRound(db, room, day, ownPage) {
    const latest = await latestRound(db, room.id);
    try {
        await db
            .prepare('INSERT INTO sneak_rounds (id, room_id, locale, duel_date, round_no, own_page) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), room.id, room.locale, day, Number(latest?.round_no ?? 0) + 1, ownPage ? 1 : 0)
            .run();
    } catch (error) {
        // Two players opened the room at once: the round that won the race is the day's.
        if (!isUniqueError(error)) throw error;
    }
    const round = await latestRound(db, room.id);
    if (!round || round.duel_date !== day) throw new DuelError(503, 'no_round');
    return round;
}

/**
 * The room's latest round, and today's if today has none yet: made the first
 * time anyone opens the room that day, on the day's page. Opening the room
 * counts the player into a round under way, and into no round that is over.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @returns {Promise<Row>}
 */
async function openRoom(db, room, userId, day) {
    let round = await latestRound(db, room.id);
    if (!round || round.duel_date !== day) round = await startRound(db, room, day, false);
    if (round.status === 'writing' || round.status === 'guessing') await countIn(db, room, round, userId);
    return round;
}

/**
 * The page a round is written from: its stimulus, and the hidden piece every
 * hand is dealt from. The first round of a day is on the day's Smuggle page,
 * made once a day for the whole site. Any other round has a page of its own,
 * written for it the first time anybody is dealt in it.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 * @returns {Promise<{ id: string, prompt_text: string, gulliver_piece: string }>}
 */
async function pageOf(db, ai, round) {
    const locale = /** @type {Lang} */ (round.locale);
    if (!round.own_page) {
        if (round.day_id) {
            const row = await db.prepare('SELECT * FROM smuggle_days WHERE id = ?').bind(String(round.day_id)).first();
            if (row) return /** @type {any} */ (row);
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
        return /** @type {any} */ (dayRow);
    }

    // The round's own page: written once, by whoever is dealt first.
    const own = () => ownPageOf(db, round.id);
    let page = await own();
    if (page) return /** @type {any} */ (page);
    if (!ai) throw new DuelError(503, 'no_engine');
    try {
        page = await oneWrites(db, `sneak:page:${round.id}`, {
            isDone: own,
            write: async () => {
                const { promptText, gulliverPiece } = await writeSmugglePage(ai, locale);
                await db
                    .prepare("UPDATE sneak_rounds SET prompt_text = ?, gulliver_piece = ?, updated_at = datetime('now') WHERE id = ?")
                    .bind(promptText, gulliverPiece, round.id)
                    .run();
                return own();
            }
        });
    } catch (error) {
        if (error instanceof DuelError) throw error;
        console.error('[sneak] page failed:', reason(error));
        throw new DuelError(503, 'prompt_failed', reason(error));
    }
    if (!page) throw new DuelError(503, 'prompt_failed');
    return /** @type {any} */ (page);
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

    const page = await pageOf(db, ai, round);
    const locale = /** @type {Lang} */ (round.locale);
    const pool = sneakPool(String(page.gulliver_piece), String(page.prompt_text), locale, SNEAK.maxPlayers);
    if (pool.length < SNEAK.wordsPerPlayer) throw new DuelError(503, 'draft_failed', 'too few words to deal');
    const hands = dealWords(pool, SNEAK.maxPlayers, String(round.id));

    // The hand of the player's place at the table: two who ask at once hold two hands, never one.
    // Where that hand is held already, the first hand nobody holds.
    const { results } = await db.prepare('SELECT user_id, words FROM sneak_entries WHERE round_id = ? ORDER BY rowid').bind(round.id).all();
    const seats = results ?? [];
    const at = seats.findIndex((row) => String(row.user_id) === userId);
    const taken = new Set(seats.filter((row) => String(row.user_id) !== userId && row.words).map((row) => JSON.stringify(parseJson(row.words, []))));
    const seatHand = at >= 0 && at < hands.length && !taken.has(JSON.stringify(hands[at])) ? hands[at] : undefined;
    const hand = seatHand ?? hands.find((one) => !taken.has(JSON.stringify(one))) ?? hands[0];

    await db
        .prepare("UPDATE sneak_entries SET words = ?, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND words IS NULL")
        .bind(JSON.stringify(hand), round.id, userId)
        .run();
    // Two asks at once dealt two hands: the one that landed is the player's.
    return parseJson((await entryOf(db, round.id, userId))?.words, hand);
}

/**
 * Check the words a reader picked in a piece: five, each one word of that
 * piece, no two of them the same word. `loose` is a reading whose clock has
 * run out: what was picked goes as it stands, from nothing to five.
 * @param {string} story
 * @param {unknown} words
 * @param {Lang} locale
 * @param {{ loose?: boolean }} [rules]
 * @returns {string[]}
 */
function checkedGuesses(story, words, locale, { loose = false } = {}) {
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
    if (picked.length > SNEAK.wordsPerPlayer || (!loose && picked.length !== SNEAK.wordsPerPlayer)) throw new DuelError(400, 'words_count');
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
 * Leave out of the round whoever locked nothing, once the clock the room lit
 * for it has run out and a moment has passed for the last sheets to arrive:
 * from then on nobody waits for them. A round without a clock, or before
 * that moment, waits as it always did.
 * @param {Db} db @param {Row} round
 */
async function leaveOutAtZero(db, round) {
    const clock = roomClockOf(round);
    if (!clock || Date.now() < clock.endsAt + ROOM_CLOCK.graceSeconds * 1000) return;
    await db
        .prepare("UPDATE sneak_entries SET present = 0, updated_at = datetime('now') WHERE round_id = ? AND present = 1 AND locked_at IS NULL")
        .bind(round.id)
        .run();
}

/**
 * Whether a round under way is going nowhere: nobody is left to lock a piece,
 * and fewer than SNEAK.minPlayers are locked, so it can neither open for
 * reading nor end before the day does. Whoever has stayed away is not waited
 * for here either.
 * @param {Db} db @param {Row} round
 */
async function isStuck(db, round) {
    if (round.status !== 'writing') return false;
    await leaveOutAtZero(db, round);
    await leaveOutNoShows(db, round.id, 'writing');
    return (await lockedIn(db, round.id)) < SNEAK.minPlayers && (await waitingWriters(db, round.id)) === 0;
}

/**
 * Carry a round as far as it will go. From writing to reading once enough
 * have locked and nobody counted in is still to write; from reading to the
 * table once every reader has read. Whoever has been away too long is not
 * waited for.
 * @param {Db} db @param {Row} round
 */
async function settleIfReady(db, round) {
    // The round as it stands now: the caller read it a moment ago, and it may have gone on since.
    const standing = (await roundById(db, String(round.id))) ?? round;
    if (standing.status === 'writing') {
        // Whoever locked nothing is not waited for once the clock the room lit has run out.
        await leaveOutAtZero(db, standing);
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
    if (standing.status === 'writing' || standing.status === 'guessing') {
        if (standing.status === 'guessing') {
            // A piece brought to Gulliver is ruled before the round can end; and a piece he took from the round counts as read by everybody.
            if (await rulingPending(db, String(round.id))) return;
            const taken = await takenFrom(db, String(round.id));
            if (taken.size > 0) await finishReadersOf(db, standing, taken);
        }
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
    // The pieces Gulliver took from the round on a challenge: read, but earning nobody anything.
    const taken = await takenFrom(db, String(round.id));
    return scoreSneak({
        entries: entries.map((entry) => ({
            userId: String(entry.user_id),
            words: parseJson(entry.words, []),
            story: String(entry.story ?? ''),
            bonus: Number(entry.bonus ?? 0),
            voided: taken.has(String(entry.user_id))
        })),
        guesses: (results ?? []).map((guess) => ({
            entryUserId: byEntryId.get(String(guess.entry_id)) ?? '',
            readerId: String(guess.user_id),
            words: parseJson(guess.words, [])
        })),
        lang: locale
    });
}

/**
 * The pieces Gulliver took from a round on a challenge: read like the
 * others, and earning nobody anything.
 * @param {Db} db @param {string} roundId
 * @returns {Promise<Set<string>>}
 */
async function takenFrom(db, roundId) {
    const { results } = await db.prepare("SELECT target FROM sneak_challenges WHERE round_id = ? AND verdict = 'out'").bind(roundId).all();
    return new Set((results ?? []).map((row) => String(row.target)));
}

/**
 * How long a challenge may wait for Gulliver. One that has waited longer is
 * a call that never came back: it is forgotten, and nobody waits on it.
 */
const CHALLENGE_SECONDS = 60;

/**
 * Whether a piece of the round is still before Gulliver. A challenge that
 * has waited too long is dropped first, so that a round never hangs on a
 * call that died.
 * @param {Db} db @param {string} roundId
 */
async function rulingPending(db, roundId) {
    await db
        .prepare("DELETE FROM sneak_challenges WHERE round_id = ? AND verdict = 'pending' AND datetime(created_at) <= datetime('now', ?)")
        .bind(roundId, `-${CHALLENGE_SECONDS} seconds`)
        .run();
    return (await count(db, "SELECT COUNT(*) AS n FROM sneak_challenges WHERE round_id = ? AND verdict = 'pending'", roundId)) > 0;
}

/**
 * When a piece is taken from a round, whoever had read all there is left to
 * read is done reading: a reader who lacked only that piece is not kept
 * waiting for it, and the clock of their reading is closed.
 * @param {Db} db @param {Row} round @param {Set<string>} taken
 */
async function finishReadersOf(db, round, taken) {
    const locked = await lockedIn(db, String(round.id));
    const { results } = await db
        .prepare('SELECT user_id FROM sneak_entries WHERE round_id = ? AND locked_at IS NOT NULL AND present = 1 AND guessed_at IS NULL')
        .bind(round.id)
        .all();
    for (const row of results ?? []) {
        const reader = String(row.user_id);
        // What is left for this reader: the pieces that are neither theirs nor taken.
        const left = locked - 1 - [...taken].filter((one) => one !== reader).length;
        const read = await count(db, 'SELECT COUNT(*) AS n FROM sneak_guesses WHERE round_id = ? AND user_id = ?', round.id, reader);
        if (read < left) continue;
        const readClock = await clockOf(db, { userId: reader, game: 'sneak-read', roundKey: sneakReadClockKey(String(round.id)), timed: true });
        const marks = clockMarks(readClock, Date.now());
        await db
            .prepare("UPDATE sneak_entries SET guessed_at = datetime('now'), read_timed_minutes = ?, read_clock_seconds = ?, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND guessed_at IS NULL")
            .bind(marks.timedMinutes, marks.clockSeconds, round.id, reader)
            .run();
        if (readClock) await closeClock(db, readClock);
    }
}

/**
 * The stimulus a round was written from: the day's, or the one written for
 * the round.
 * @param {Db} db @param {Row} round
 */
async function stimulusOf(db, round) {
    if (round.day_id) {
        const dayRow = await db.prepare('SELECT prompt_text FROM smuggle_days WHERE id = ?').bind(String(round.day_id)).first();
        return String(dayRow?.prompt_text ?? '');
    }
    return String(round.prompt_text ?? '');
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
    const own = locked.find((one) => String(one.user_id) === userId) ?? null;
    const { results: brought } = await db.prepare('SELECT challenger, target, verdict, why FROM sneak_challenges WHERE round_id = ?').bind(round.id).all();
    const rulings = (brought ?? []).filter((row) => row.verdict !== 'pending');
    /** Gulliver's ruling on a piece, if it was brought to him: who brought it, and what he said. @param {string} target */
    const rulingOn = (target) => {
        const one = rulings.find((row) => String(row.target) === target);
        if (!one) return null;
        return {
            by: called.get(String(one.challenger)) ?? '·',
            mine: String(one.challenger) === userId,
            verdict: /** @type {'in' | 'out'} */ (one.verdict === 'out' ? 'out' : 'in'),
            why: String(one.why ?? '')
        };
    };
    /** The minutes a locked piece's round was given under the clock, and the seconds it took; null without the clock. @param {Row} entry */
    const timed = (entry) => ({
        timedMinutes: entry.timed_minutes == null ? null : Number(entry.timed_minutes),
        clockSeconds: entry.clock_seconds == null ? null : Number(entry.clock_seconds)
    });
    /** The minutes this reader's reading was given under a clock, and the seconds it took; null without one. @param {Row | null} entry */
    const readTimed = (entry) => ({
        readTimedMinutes: entry?.read_timed_minutes == null ? null : Number(entry.read_timed_minutes),
        readClockSeconds: entry?.read_clock_seconds == null ? null : Number(entry.read_clock_seconds)
    });
    return {
        players: locked.length,
        table: sneakTable(scored, names, userId),
        mine: mine
            ? { smuggled: mine.smuggled, caught: mine.caught, score: mine.score, bonus: mine.bonus, ...(own ? { ...timed(own), ...readTimed(own) } : { timedMinutes: null, clockSeconds: null, readTimedMinutes: null, readClockSeconds: null }) }
            : null,
        pieces: scored.pieces.map((piece) => {
            const entry = locked.find((one) => String(one.user_id) === piece.userId);
            return {
                userId: piece.userId,
                voided: piece.voided,
                challenge: rulingOn(piece.userId),
                name: called.get(piece.userId) ?? '·',
                story: String(entry?.story ?? ''),
                words: piece.words.map((one) => one.word),
                // A piece taken from the round: its words got past nobody and were caught by nobody, whatever was picked in it.
                smuggled: piece.voided ? [] : piece.words.filter((one) => !one.absent && one.caughtBy.length === 0).map((one) => one.word),
                // A dealt word the piece does not hold: nobody's. A round under the clock need not use all five.
                absent: piece.words.filter((one) => one.absent).map((one) => one.word),
                spotted: piece.voided ? [] : piece.words.filter((one) => one.caughtBy.length > 0).map((one) => one.word),
                decoys: piece.voided ? [] : [...new Set(piece.reads.flatMap((read) => read.decoys))],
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
 * @param {Row} [known] The room's latest round, if the caller has it
 * @returns {Promise<SneakView>}
 */
async function viewOf(db, room, userId, day, known) {
    const round = known !== undefined ? known : await latestRound(db, room.id);
    const entries = round ? await entriesOf(db, round.id) : [];
    const mine = entries.find((entry) => entry.user_id === userId) ?? null;
    const status = /** @type {SneakView['status']} */ (round?.status ?? 'writing');
    const writing = status === 'writing';
    const reading = status === 'guessing' || status === 'resolved';
    const over = status === 'resolved' || status === 'lapsed';
    const locale = /** @type {Lang} */ (room.locale);
    /** The moment this view is true at: the room's clock is read against it. */
    const now = Date.now();

    // The first round of a day is written from the day's page; any other, from its own.
    let prompt = '';
    if (round?.day_id) {
        const dayRow = await db.prepare('SELECT prompt_text FROM smuggle_days WHERE id = ?').bind(String(round.day_id)).first();
        prompt = String(dayRow?.prompt_text ?? '');
    } else if (round) prompt = String(round.prompt_text ?? '');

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

    /** @type {SneakView['pieces']} */
    let pieces = [];
    /** The pieces brought to Gulliver in this round, and what he said of them. @type {SneakView['challenges']} */
    let challenges = [];
    /** Whether this player may still bring a piece to Gulliver: only while the round is read, and once. */
    let canChallenge = false;
    if (reading && round) {
        const { results } = await db.prepare('SELECT entry_id FROM sneak_guesses WHERE round_id = ? AND user_id = ?').bind(round.id, userId).all();
        const read = new Set((results ?? []).map((row) => String(row.entry_id)));
        pieces = entries
            .filter((entry) => entry.locked_at && entry.user_id !== userId)
            .map((entry) => ({ userId: String(entry.user_id), name: nameOf(entry, locale), story: String(entry.story ?? ''), guessed: read.has(String(entry.id)), voided: false, challenge: null }));
        const { results: brought } = await db.prepare('SELECT challenger, target, verdict, why FROM sneak_challenges WHERE round_id = ?').bind(round.id).all();
        const ruled = (brought ?? []).filter((row) => row.verdict !== 'pending');
        const called = new Map(entries.map((entry) => [String(entry.user_id), nameOf(entry, locale)]));
        challenges = ruled.map((row) => ({
            target: String(row.target),
            challenger: String(row.challenger),
            verdict: row.verdict === 'out' ? 'out' : 'in',
            why: String(row.why ?? ''),
            mine: String(row.challenger) === userId
        }));
        const taken = new Set(challenges.filter((one) => one.verdict === 'out').map((one) => one.target));
        pieces = pieces.map((piece) => {
            const one = challenges.find((ruling) => ruling.target === piece.userId) ?? null;
            return one
                ? { ...piece, voided: taken.has(piece.userId), challenge: { by: called.get(one.challenger) ?? '·', mine: one.mine, verdict: one.verdict, why: one.why } }
                : { ...piece, voided: false, challenge: null };
        });
        canChallenge = status === 'guessing' && Boolean(mine?.locked_at && mine.present) && !(brought ?? []).some((row) => String(row.challenger) === userId);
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
        roundId: round ? String(round.id) : '',
        roundNo: Number(round?.round_no ?? 0),
        roundDate: round ? String(round.duel_date) : day,
        members: [],
        host: false,
        canTakeHost: false,
        canNext: false,
        nextWhy: '',
        earlier: [],
        clock: null,
        canOpenClock: false,
        canDropClock: false,
        challenges,
        canChallenge,
        serverNow: now
    };
    if (status === 'resolved' && round) view.result = await resultOf(db, round, entries, userId, locale);

    // Everyone in the room, in the order they entered it, and who runs it.
    const host = await hostOf(db, room.id);
    const { results: inRoom } = await db
        .prepare(
            `SELECT sm.user_id, sm.seen_at, u.username, u.name,
                    datetime(sm.seen_at) >= datetime('now', ?) AS here
               FROM sneak_members sm
               LEFT JOIN "user" u ON u.id = sm.user_id
              WHERE sm.room_id = ?
              ORDER BY sm.joined_at, COALESCE(u.name, u.username, ''), sm.user_id`
        )
        .bind(`-${SNEAK.awayMinutes} minutes`, room.id)
        .all();
    view.members = (inRoom ?? []).map((row) => {
        const entry = entries.find((one) => one.user_id === row.user_id) ?? null;
        // Whoever stepped out of the round is of it no more, locked piece or not.
        const out = Boolean(entry && entry.sat_out);
        return {
            userId: String(row.user_id),
            name: nameOf(row, locale),
            host: String(row.user_id) === host,
            mine: row.user_id === userId,
            here: Boolean(row.here),
            playing: Boolean(entry && !out && !over && (entry.locked_at || entry.present)),
            out,
            locked: Boolean(entry?.locked_at),
            guessed: Boolean(entry?.guessed_at)
        };
    });
    view.host = host === userId;
    view.canTakeHost = !view.host && !(host && (await isHere(db, room.id, host)));

    // The clock of the room, kept by the round itself. While the round is written and has none, anyone at their sheet may light it — two at least with the room open. Once it is lit, whoever lit it or runs the room may put it out, before its sheet opens.
    const clock = round ? roomClockOf(round) : null;
    view.clock = roomClockView(clock, now);
    if (clock) view.canDropClock = now < clock.startsAt - ROOM_CLOCK.lastSeconds * 1000 && (clock.by === userId || host === userId);
    else if (round && writing && mine?.present && !mine.locked_at && !mine.sat_out && round.duel_date === day) {
        view.canOpenClock = (await writingHere(db, String(round.id))) >= ROOM_CLOCK.minPlayers;
    }

    // Another round may be opened once this one is over, or is going nowhere: by two at the table at
    // least, and no more than SNEAK.roundsPerDay in a day.
    const othersHere = view.members.filter((one) => !one.mine && one.here).length;
    if (round && round.duel_date === day && (over || (await isStuck(db, round)))) {
        if ((await roundsOn(db, room.id, day)) >= SNEAK.roundsPerDay) view.nextWhy = 'limit';
        else if (othersHere + 1 < SNEAK.minPlayers) view.nextWhy = 'alone';
        else {
            view.canNext = true;
            view.nextWhy = '';
        }
    }

    // The rounds before this one, those that ended.
    if (round) {
        const { results } = await db
            .prepare(
                `SELECT r.round_no, r.duel_date, r.status, e.score
                   FROM sneak_rounds r
                   LEFT JOIN sneak_entries e ON e.round_id = r.id AND e.user_id = ?
                  WHERE r.room_id = ? AND r.round_no < ? AND r.status IN ('resolved', 'lapsed')
                  ORDER BY r.round_no DESC
                  LIMIT 8`
            )
            .bind(userId, room.id, round.round_no)
            .all();
        view.earlier = (results ?? []).map((row) => ({
            no: Number(row.round_no),
            date: String(row.duel_date),
            status: row.status === 'resolved' ? 'resolved' : 'lapsed',
            score: row.score === null || row.score === undefined ? null : Number(row.score)
        }));
    }
    return view;
}

// ── What the pages and the endpoints call ──────────────────────────────

/**
 * Start a room, in the player's language, and count them in for today.
 * @param {Db} db @param {{ userId: string, locale: unknown, day?: string, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<SneakView>}
 */
export async function createRoom(db, { userId, locale, day = today(), startLimitKey = null, joinLimitKey = null }) {
    const room = await startRoom(db, { userId, locale, day, game: GAMES.sneak, startLimitKey, joinLimitKey });
    await openRoom(db, room, userId, day);
    return viewOf(db, room, userId, day);
}

/**
 * Enter a room with its code, and count the player in for today. A code
 * that is nobody's is not told apart from a room the player is not in.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<SneakView>}
 */
export async function joinRoom(db, { userId, code, day = today(), missKey = null, joinLimitKey = null }) {
    const room = await enterRoom(db, { userId, code, day, game: GAMES.sneak, missKey, joinLimitKey });
    const latest = await latestRound(db, room.id);
    // Coming in is coming back, for whoever stepped out of the round under way — not once the clock the room lit for it has run out.
    if (!latest || !(latest.status === 'writing' && ranOut(latest))) {
        await db
            .prepare(
                `UPDATE sneak_entries SET sat_out = 0, present = 1, updated_at = datetime('now')
                  WHERE round_id = (SELECT id FROM sneak_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1)
                    AND user_id = ? AND sat_out = 1 AND (locked_at IS NULL OR guessed_at IS NULL)`
            )
            .bind(room.id, userId)
            .run();
    }
    const round = await openRoom(db, room, userId, day);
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
    const looked = await lookAtRoom(db, userId, code, day, GAMES.sneak, { missKey });
    if (!looked) return null;
    const { room, member } = looked;
    if (member) return { view: await viewOf(db, room, /** @type {string} */ (userId), day), preview: null };
    const members = await memberCount(db, room.id);
    const round = await latestRound(db, room.id);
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
 * the player is counted in for a round under way, and it is carried as far as
 * it will go.
 * @param {Db} db @param {string} userId @param {unknown} code @param {string} [day]
 * @returns {Promise<SneakView>}
 */
export async function stateOf(db, userId, code, day = today()) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await openRoom(db, room, userId, day);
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
    await seen(db, room.id, userId);
    const round = await openRoom(db, room, userId, day);
    const mine = await entryOf(db, round.id, userId);
    // Once the clock the room lit for the round has run out there is nothing left to write in it: whoever is not in already is told so.
    if (round.status === 'writing' && ranOut(round) && !mine?.present) throw new DuelError(409, 'clock_room_over');
    /** @type {string[]} */
    let words = parseJson(mine?.words, []);
    if (round.status === 'writing' && words.length < SNEAK.wordsPerPlayer) {
        words = await dealFor(db, ai, round, userId);
    }
    const page = round.status === 'writing' || !round.own_page ? await pageOf(db, ai, round) : null;
    return {
        prompt: { id: page ? String(page.id) : null, text: String(page?.prompt_text ?? '') },
        words: /** @type {string[]} */ (words)
    };
}

/**
 * A piece as it goes in: trimmed, and of a piece's length. What is not one
 * is refused as a piece is refused.
 * @param {unknown} story
 * @returns {{ clean: string, wc: number }}
 */
function pieceOf(story) {
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');
    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > SMUGGLE.maxChars) throw new DuelError(400, 'story_too_long');
    const wc = countWords(clean);
    if (wc < SMUGGLE.minWords) throw new DuelError(400, 'story_too_short');
    if (wc > SMUGGLE.maxWords) throw new DuelError(400, 'story_too_long');
    return { clean, wc };
}

/**
 * Lock a player's piece in the round under way. The piece and the five words
 * are checked again here, whatever the page sent. When this was the last
 * player counted in, the round opens for reading here and now.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, story: unknown, timed?: boolean }} input
 * @returns {Promise<SneakView>}
 */
export async function lockSneak(db, { userId, code, day = today(), story, timed = false }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await latestRound(db, room.id);
    if (!round) throw new DuelError(404, 'no_round');
    if (round.status !== 'writing') throw new DuelError(409, 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    if (!mine) throw new DuelError(403, 'not_a_member');
    if (mine.locked_at) throw new DuelError(409, 'already_locked');

    const locale = /** @type {Lang} */ (room.locale);
    /** @type {string[]} */
    const words = parseJson(mine.words, []);
    if (words.length < SNEAK.wordsPerPlayer) throw new DuelError(409, 'no_words');
    const { clean, wc } = pieceOf(story);
    // Under the clock the five words are not required: under the room's, which the round keeps once the room has lit it — it is the clock every piece was written under — or under the player's own, open for this round.
    const roomClock = roomClockOf(round);
    const own = roomClock ? null : await clockOf(db, { userId, game: 'sneak', roundKey: sneakClockKey(String(round.id)), timed });
    const clock = roomClock ?? own;
    const checked = checkSubmission(clean, words, locale);
    if (!clock && checked.missing.length > 0) throw new DuelError(400, 'words_missing', checked.missing.join(', '));

    const marks = clockMarks(clock, Date.now());
    const saved = await db
        .prepare(
            `UPDATE sneak_entries SET story = ?, word_count = ?, locked_at = datetime('now'), present = 1, updated_at = datetime('now'),
                    timed_minutes = ?, clock_seconds = ?
              WHERE round_id = ? AND user_id = ? AND locked_at IS NULL`
        )
        .bind(clean, wc, marks.timedMinutes, marks.clockSeconds, round.id, userId)
        .run();
    // Someone else's tab locked first.
    if (saved.meta?.changes !== 1) throw new DuelError(409, 'already_locked');
    // A clock of the player's own is closed with the piece; the room's stays with its round.
    if (own) await closeClock(db, own);

    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Light the clock of the round under way, for every sheet in the room: two at
 * least must be writing with the room open. The clock a player had opened on
 * their own for the round is closed: from now on the round has the room's.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, minutes: unknown }} input
 * @returns {Promise<SneakView>}
 */
export async function openClock(db, { userId, code, day = today(), minutes }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await openRoom(db, room, userId, day);
    if (!round || round.duel_date !== day || round.status !== 'writing') throw new DuelError(409, 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    if (!mine?.present || mine.locked_at || mine.sat_out) throw new DuelError(403, 'not_in');
    if ((await writingHere(db, String(round.id))) < ROOM_CLOCK.minPlayers) throw new DuelError(409, 'clock_room_alone');
    await lightRoomClock(db, 'sneak_rounds', String(round.id), { userId, minutes });
    await closeRoundClocks(db, { game: 'sneak', roundKey: sneakClockKey(String(round.id)) });
    return viewOf(db, room, userId, day, (await roundById(db, String(round.id))) ?? undefined);
}

/**
 * Put out the clock of the round under way before its sheet opens. Only
 * whoever lit it, or whoever runs the room, may.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function dropClock(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    const round = await latestRound(db, room.id);
    if (!round || round.duel_date !== day) throw new DuelError(404, 'no_round');
    await putOutRoomClock(db, 'sneak_rounds', String(round.id), { userId, mayAlso: await hostOf(db, room.id) });
    return viewOf(db, room, userId, day, (await roundById(db, String(round.id))) ?? undefined);
}

/**
 * Stop the clock of the round under way with a whole piece: the five dealt
 * words in it, and a piece's length. The piece is locked, under the clock it
 * stopped, with the bonus for stopping it; and the clock ends for every sheet
 * at once — the others keep what they hold, as at zero, and whoever holds
 * nothing is left out once the moment the room gives has passed. Only while
 * the room's clock runs, and once: two who stop it together, the one who got
 * there first stopped the clock of the room.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, story: unknown }} input
 * @returns {Promise<SneakView>}
 */
export async function stopClock(db, { userId, code, day = today(), story }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await latestRound(db, room.id);
    if (!round || round.status !== 'writing') throw new DuelError(409, 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    if (!mine?.present || mine.sat_out) throw new DuelError(403, 'not_in');
    if (mine.locked_at) throw new DuelError(409, 'already_locked');
    const clock = roomClockOf(round);
    const now = Date.now();
    // Not before the sheet opens, and not after the clock ran out by itself.
    if (!clock || (clockPhase(clock, now) !== 'run' && clockPhase(clock, now) !== 'low')) throw new DuelError(409, 'clock_room_not_running');

    const locale = /** @type {Lang} */ (room.locale);
    /** @type {string[]} */
    const words = parseJson(mine.words, []);
    if (words.length < SNEAK.wordsPerPlayer) throw new DuelError(409, 'no_words');
    const { clean, wc } = pieceOf(story);
    // A whole piece, by the rule without the clock: whoever stops the clock holds all five.
    const checked = checkSubmission(clean, words, locale);
    if (checked.missing.length > 0) throw new DuelError(400, 'words_missing', checked.missing.join(', '));

    await stopRoomClock(db, 'sneak_rounds', String(round.id), { userId, now });
    const marks = clockMarks(clock, now);
    const kept = await db
        .prepare(
            `UPDATE sneak_entries SET story = ?, word_count = ?, locked_at = datetime('now'), present = 1, updated_at = datetime('now'),
                    timed_minutes = ?, clock_seconds = ?, bonus = ?
              WHERE round_id = ? AND user_id = ? AND locked_at IS NULL`
        )
        .bind(clean, wc, marks.timedMinutes, marks.clockSeconds, SNEAK.stopBonus, round.id, userId)
        .run();
    // Locked already by another page of this player, between the reading and now: the clock was stopped all the same.
    if (Number(kept.meta?.changes) !== 1) throw new DuelError(409, 'already_locked');
    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Lock a reader's picks in one piece: five. When this was the last pick the
 * round waited for, it is scored here and now. A reader whose reading is
 * under a clock (`timed`) sends, once it has run out, what is picked as it
 * stands — fewer than five, or nothing, which is a read that found none — and
 * the reading keeps how long it was given and how long it took.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, target: unknown, words: unknown, timed?: boolean }} input
 * @returns {Promise<SneakView>}
 */
export async function guessSneak(db, { userId, code, day = today(), target, words, timed = false }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await latestRound(db, room.id);
    if (!round) throw new DuelError(404, 'no_round');
    if (round.status !== 'guessing') throw new DuelError(409, round.status === 'writing' ? 'not_yet' : 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    // Only someone whose own piece is locked reads the others'.
    if (!mine?.locked_at) throw new DuelError(409, 'not_in');
    const whose = String(target ?? '');
    if (whose === userId) throw new DuelError(400, 'own_piece');
    const theirs = await entryOf(db, round.id, whose);
    if (!theirs?.locked_at) throw new DuelError(404, 'no_piece');
    // A piece Gulliver took from the round is read by nobody: it earns nothing, whatever five would be picked in it.
    const taken = await takenFrom(db, String(round.id));
    if (taken.has(whose)) throw new DuelError(409, 'piece_taken');

    // The clock of this reader's reading, if they opened one; only once it has run out do fewer than five picks go.
    const readClock = await clockOf(db, { userId, game: 'sneak-read', roundKey: sneakReadClockKey(String(round.id)), timed });
    const outOfTime = readClock !== null && Date.now() >= readClock.endsAt;
    const picked = checkedGuesses(String(theirs.story ?? ''), words, /** @type {Lang} */ (room.locale), { loose: outOfTime });
    try {
        await db
            .prepare('INSERT INTO sneak_guesses (id, round_id, entry_id, user_id, words) VALUES (?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), round.id, theirs.id, userId, JSON.stringify(picked))
            .run();
    } catch (error) {
        if (isUniqueError(error)) throw new DuelError(409, 'already_guessed');
        throw error;
    }

    // Every other piece read — a piece taken from the round is not one to read: this reader is done.
    const toRead = (await lockedIn(db, round.id)) - 1 - [...taken].filter((one) => one !== userId).length;
    const read = await count(db, 'SELECT COUNT(*) AS n FROM sneak_guesses WHERE round_id = ? AND user_id = ?', round.id, userId);
    if (read >= toRead) {
        // The reading is over: what its clock was, if it had one, stays with it.
        const marks = clockMarks(readClock, Date.now());
        await db
            .prepare(
                "UPDATE sneak_entries SET guessed_at = datetime('now'), present = 1, read_timed_minutes = ?, read_clock_seconds = ?, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND guessed_at IS NULL"
            )
            .bind(marks.timedMinutes, marks.clockSeconds, round.id, userId)
            .run();
        if (readClock) await closeClock(db, readClock);
    }
    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Bring another player's piece to Gulliver: the reader holds that it does
 * not answer the round's stimulus. He rules on that alone, and at once. A
 * piece he takes from the round earns its writer and its readers nothing,
 * and whoever brought it gains SNEAK.challengeWon; one he leaves in place
 * costs them SNEAK.challengeLost. Each reader may bring one piece in a
 * round, each piece may be brought once, and only while the round is open
 * for reading. A call that fails costs nothing, and the reader may try again.
 * @param {Db} db @param {Engine} ai
 * @param {{ userId: string, code: unknown, day?: string, target: unknown }} input
 * @returns {Promise<SneakView>}
 */
export async function challengeSneak(db, ai, { userId, code, day = today(), target }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await latestRound(db, room.id);
    if (!round) throw new DuelError(404, 'no_round');
    if (round.status !== 'guessing') throw new DuelError(409, round.status === 'writing' ? 'not_yet' : 'already_resolved');
    const mine = await entryOf(db, round.id, userId);
    // Only someone whose own piece is locked reads the others'.
    if (!mine?.locked_at) throw new DuelError(409, 'not_in');
    const whose = String(target ?? '');
    if (whose === userId) throw new DuelError(400, 'own_piece');
    const theirs = await entryOf(db, round.id, whose);
    if (!theirs?.locked_at) throw new DuelError(404, 'no_piece');

    /** Whether the piece has been before Gulliver, or is there now. */
    const beforeHim = async () => (await count(db, 'SELECT COUNT(*) AS n FROM sneak_challenges WHERE round_id = ? AND target = ?', round.id, whose)) > 0;
    if (await beforeHim()) throw new DuelError(409, (await takenFrom(db, String(round.id))).has(whose) ? 'piece_taken' : 'already_ruled');

    try {
        // Set down only where no challenge of the piece stands: two readers who bring one piece at
        // once make one call of Gulliver, and the other is told the piece is before him.
        const { meta } = await db
            .prepare("INSERT INTO sneak_challenges (round_id, challenger, target, verdict, why, created_at) SELECT ?, ?, ?, 'pending', '', datetime('now') WHERE NOT EXISTS (SELECT 1 FROM sneak_challenges WHERE round_id = ? AND target = ?)")
            .bind(round.id, userId, whose, round.id, whose)
            .run();
        if (Number(meta?.changes) !== 1) {
            if ((await count(db, 'SELECT COUNT(*) AS n FROM sneak_challenges WHERE round_id = ? AND challenger = ?', round.id, userId)) > 0) throw new DuelError(409, 'already_challenged');
            throw new DuelError(409, (await takenFrom(db, String(round.id))).has(whose) ? 'piece_taken' : 'already_ruled');
        }
    } catch (error) {
        if (isUniqueError(error)) throw new DuelError(409, 'already_challenged');
        throw error;
    }
    /** The challenge is not kept when nothing came of it. */
    const forget = () => db.prepare('DELETE FROM sneak_challenges WHERE round_id = ? AND challenger = ? AND verdict = ?').bind(round.id, userId, 'pending').run();

    /** @type {{ answers: boolean, why: string } | null} */
    let ruling = null;
    try {
        ruling = await challengeVerdict(ai, /** @type {Lang} */ (room.locale), { stimulus: await stimulusOf(db, round), piece: String(theirs.story ?? '') });
    } catch (error) {
        console.error('[sneak challenge] Gulliver could not rule:', reason(error));
    }
    // Nothing was ruled, or the round went on without it while Gulliver thought.
    const standing = await roundById(db, String(round.id));
    if (!ruling || !standing || standing.status !== 'guessing') {
        await forget();
        if (!ruling) throw new DuelError(503, 'verdict_failed');
        throw new DuelError(409, 'already_resolved');
    }
    const kept = await db
        .prepare("UPDATE sneak_challenges SET verdict = ?, why = ? WHERE round_id = ? AND challenger = ? AND verdict = 'pending'")
        .bind(ruling.answers ? 'in' : 'out', ruling.why, round.id, userId)
        .run();
    if (kept?.meta?.changes !== 1) {
        // The call took too long, and the challenge was dropped as it waited.
        await forget();
        throw new DuelError(409, (await beforeHim()) ? 'already_ruled' : 'verdict_failed');
    }
    await db
        .prepare("UPDATE sneak_entries SET bonus = bonus + ?, updated_at = datetime('now') WHERE round_id = ? AND user_id = ?")
        .bind(ruling.answers ? SNEAK.challengeLost : SNEAK.challengeWon, round.id, userId)
        .run();
    await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Sit out the round under way: while writing, no longer counted in; while
 * reading, give up reading and take nothing from it. Only while there is
 * nothing to keep.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function sitOut(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    const round = await latestRound(db, room.id);
    if (round?.status === 'writing') {
        const mine = await entryOf(db, round.id, userId);
        if (mine?.locked_at) throw new DuelError(409, 'already_locked');
        await db
            .prepare("UPDATE sneak_entries SET present = 0, sat_out = 1, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND locked_at IS NULL")
            .bind(round.id, userId)
            .run();
    } else if (round?.status === 'guessing') {
        await db
            .prepare("UPDATE sneak_entries SET present = 0, sat_out = 1, updated_at = datetime('now') WHERE round_id = ? AND user_id = ? AND guessed_at IS NULL")
            .bind(round.id, userId)
            .run();
    }
    if (round) await settleIfReady(db, round);
    return viewOf(db, room, userId, day, round ?? undefined);
}

/**
 * Leave a room for good. A player whose locked piece the others are reading
 * stays in the round's result; they can leave once it is scored. Whoever ran
 * the room loses nothing by it: the room passes on of itself.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 */
export async function leaveRoom(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    const round = await latestRound(db, room.id);
    if (round && (round.status === 'writing' || round.status === 'guessing')) {
        const mine = await entryOf(db, round.id, userId);
        // With others locked in the same round, a locked piece is part of it; alone, a player may always close and leave.
        if (mine?.locked_at && (await lockedIn(db, round.id)) > 1) throw new DuelError(409, 'already_locked');
        // Out of the room first: from that moment no page of theirs counts them into anything.
        await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
        await db.prepare('DELETE FROM sneak_guesses WHERE round_id = ? AND user_id = ?').bind(round.id, userId).run();
        await db.prepare('DELETE FROM sneak_entries WHERE round_id = ? AND user_id = ?').bind(round.id, userId).run();
    }
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
    await dropVoice(db, room, userId);
    if (round) await settleIfReady(db, round);
}

/**
 * Take a player out of the room, as whoever runs it may, at any moment. A
 * piece they have not locked goes with them; a piece they have stays in its
 * round, to be read by the others, while the room waits for them no longer.
 * So the round goes on without them the moment they are gone. They may come
 * back with the code.
 * @param {Db} db @param {{ userId: string, code: unknown, target: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function kickPlayer(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    // Out of the room first: from that moment no page of theirs counts them into anything.
    const whose = await takeOut(db, room, { userId, target });

    const round = await latestRound(db, room.id);
    if (round && (round.status === 'writing' || round.status === 'guessing')) {
        const theirs = await entryOf(db, round.id, whose);
        if (theirs && !theirs.locked_at) {
            await db.prepare('DELETE FROM sneak_guesses WHERE round_id = ? AND user_id = ?').bind(round.id, whose).run();
            await db.prepare('DELETE FROM sneak_entries WHERE round_id = ? AND user_id = ?').bind(round.id, whose).run();
        } else if (theirs && !theirs.guessed_at) {
            await db.prepare("UPDATE sneak_entries SET present = 0, updated_at = datetime('now') WHERE round_id = ? AND user_id = ?").bind(round.id, whose).run();
        }
    }
    if (round) await settleIfReady(db, round);
    return viewOf(db, room, userId, day);
}

/**
 * Hand the room to another of its members, as whoever runs it may; or, with
 * nobody named, take it from whoever ran it and whose page has not asked
 * after the room for SNEAK.awayMinutes.
 * @param {Db} db @param {{ userId: string, code: unknown, target?: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function makeHost(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code);
    await seen(db, room.id, userId);
    await handRoom(db, room, { userId, target });
    return viewOf(db, room, userId, day);
}

/**
 * Open the room's next round, on a page of its own. Anybody in the room may,
 * once the round before is over, two at the table at least, and no more than
 * SNEAK.roundsPerDay in a day. A round that is going nowhere is closed here
 * to make room; any other under way has to end first.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<SneakView>}
 */
export async function nextRound(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code);
    await settlePast(db, room.id, day);
    await seen(db, room.id, userId);
    let round = await latestRound(db, room.id);
    // Today has no round yet: opening the room makes it, on the day's page.
    if (!round || round.duel_date !== day) return viewOf(db, room, userId, day, await openRoom(db, room, userId, day));

    const underWay = round.status === 'writing' || round.status === 'guessing';
    if (underWay && !(await isStuck(db, round))) throw new DuelError(409, 'round_open');
    if ((await roundsOn(db, room.id, day)) >= SNEAK.roundsPerDay) throw new DuelError(429, 'too_many_rounds');
    if ((await atTable(db, room.id)) < SNEAK.minPlayers) throw new DuelError(409, 'nobody_here');
    if (underWay) {
        await db
            .prepare("UPDATE sneak_rounds SET status = 'lapsed', resolved_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'writing'")
            .bind(round.id)
            .run();
    }
    round = await startRound(db, room, day, true);
    await countIn(db, room, round, userId);
    return viewOf(db, room, userId, day, round);
}

/**
 * Every Sneakle room the player currently belongs to, most recently joined
 * first, so `/sneakle` can show their rooms to re-enter, copy, or leave. A
 * room of another game is not theirs here.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<import('#lib/oulipo/types.js').SneakRoomRow[]>}
 */
export async function listRooms(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT rm.code, rm.locale,
                    (SELECT COUNT(*) FROM sneak_members sm WHERE sm.room_id = rm.id) AS members,
                    r.status AS round_status, r.duel_date AS round_date,
                    (SELECT COUNT(*) FROM sneak_entries e WHERE e.round_id = r.id AND e.present = 1) AS present,
                    (SELECT COUNT(*) FROM sneak_entries e WHERE e.round_id = r.id AND e.locked_at IS NOT NULL) AS locked,
                    (SELECT e.locked_at FROM sneak_entries e WHERE e.round_id = r.id AND e.user_id = m.user_id) AS my_locked,
                    (SELECT e.guessed_at FROM sneak_entries e WHERE e.round_id = r.id AND e.user_id = m.user_id) AS my_guessed
               FROM sneak_members m
               JOIN sneak_rooms rm ON rm.id = m.room_id AND rm.game = 'sneak'
               LEFT JOIN sneak_rounds r ON r.id = (SELECT x.id FROM sneak_rounds x WHERE x.room_id = rm.id ORDER BY x.round_no DESC LIMIT 1)
              WHERE m.user_id = ?
              ORDER BY m.joined_at DESC, rm.created_at DESC`
        )
        .bind(userId)
        .all();
    return (results ?? []).map((row) => {
        // A round of an earlier day is over, whatever it says.
        const status = /** @type {import('#lib/oulipo/types.js').SneakRoomRow['status']} */ (row.round_date === day ? row.round_status || 'idle' : 'idle');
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
                        COUNT(*) AS rooms, MIN(r.resolved_at) AS first_at, SUM(e.timed_minutes IS NOT NULL) AS timed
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
            // How many of the day's rounds this member wrote under the clock.
            timed: Number(row.timed ?? 0),
            rank: i + 1
        }));
    } catch (error) {
        console.error('[sneak] board failed:', reason(error));
        return [];
    }
}
