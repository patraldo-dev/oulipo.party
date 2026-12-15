// src/lib/server/smuggle.js
// Server-side Smuggle flow: one shared daily puzzle per language per day
// (prompt + Gulliver's hidden piece + five distinctive words pulled from it),
// his customs scanner ranking the words on submission (a blind guess when it
// has nothing to go on), and today's board ranked by words smuggled
// (tie-broken by tighter prose).
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').SmuggleDayView} SmuggleDayView */
/** @typedef {import('#lib/oulipo/types.js').SmuggleEntryView} SmuggleEntryView */
/** @typedef {import('#lib/oulipo/types.js').SmuggleBoardRow} SmuggleBoardRow */

import { countWords, isLang } from '#lib/oulipo/engine.js';
import { SMUGGLE, checkSubmission, pickFiveWords, scoreGuesses } from '#lib/oulipo/smuggle-rules.js';
import { writePrompt } from './daily-prompt.js';
import { getToday } from './day.js';
import { DuelError, parseJson } from './oulipo-duel.js';
import { generateDraft } from './oulipo-sappho.js';
import { SAPPHO_MODEL } from './sappho-persona.js';
import { detectiveGuess, detectiveReaction } from './smuggle-gulliver.js';
import { sniffWords } from './sniffer.js';
import { oneWrites } from './once.js';
import { clockMarks, clockOf, closeClock } from './clock.js';

export const smuggleDay = getToday;

/** The round a Smuggle clock belongs to: the day's piece, in one language. @param {string} day @param {Lang} locale */
export const smuggleClockKey = (day, locale) => `${day}:${locale}`;

/** @param {Row} row @returns {SmuggleDayView} */
export function publicDayView(row) {
    return {
        date: String(row.smuggle_date),
        locale: /** @type {Lang} */ (row.locale),
        prompt: String(row.prompt_text),
        words: parseJson(row.words, [])
    };
}

/** @param {Row} entry @param {Row} dayRow @returns {SmuggleEntryView} */
function entryView(entry, dayRow) {
    const words = /** @type {string[]} */ (parseJson(dayRow.words, []));
    const spotted = /** @type {string[]} */ (parseJson(entry.spotted, []));
    const smuggledWords = /** @type {string[]} */ (parseJson(entry.smuggled_words, []));
    return {
        id: String(entry.id),
        date: String(entry.smuggle_date),
        locale: /** @type {Lang} */ (entry.locale),
        prompt: String(dayRow.prompt_text),
        words,
        story: String(entry.story),
        wordCount: Number(entry.word_count),
        guesses: parseJson(entry.guesses, []),
        spotted,
        smuggledWords,
        // A dealt word the piece does not hold: neither caught nor smuggled. A round under the clock need not use all five.
        absent: words.filter((word) => !spotted.includes(word) && !smuggledWords.includes(word)),
        decoys: parseJson(entry.decoys, []),
        smuggled: Number(entry.smuggled),
        spottedCount: Number(entry.spotted_count),
        note: String(entry.note ?? ''),
        /** How Gulliver went about it: 'scan' (the customs scanner ranked the words) or 'blind' (he guessed). */
        scanner: entry.scanner === 'scan' ? /** @type {const} */ ('scan') : /** @type {const} */ ('blind'),
        gulliverPiece: String(dayRow.gulliver_piece),
        /** The minutes this round was given under the clock, and the seconds of writing it took; null without the clock. */
        timedMinutes: entry.timed_minutes == null ? null : Number(entry.timed_minutes),
        clockSeconds: entry.clock_seconds == null ? null : Number(entry.clock_seconds)
    };
}

/**
 * Read today's cached Smuggle puzzle row (fast D1 lookup, never runs AI).
 * @param {Db} db
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<Row | null>}
 */
export function readSmuggleDay(db, day, locale) {
    return db
        .prepare('SELECT * FROM smuggle_days WHERE smuggle_date = ? AND locale = ?')
        .bind(day, locale)
        .first();
}

/**
 * Write a page: the day's opening line, and Gulliver's piece under it. The
 * day's page for the whole site is written with it, and so is the page a
 * Sneakle round has to itself (src/lib/server/sneak.js).
 * @param {Engine} ai
 * @param {Lang} locale
 * @returns {Promise<{ promptText: string, gulliverPiece: string }>}
 */
export async function writeSmugglePage(ai, locale) {
    let promptText;
    try {
        promptText = await writePrompt(ai, locale);
    } catch (error) {
        throw new DuelError(503, 'prompt_failed', error instanceof Error ? error.message : String(error));
    }

    let gulliverPiece;
    try {
        gulliverPiece = await generateDraft(ai, locale, promptText);
    } catch (error) {
        throw new DuelError(503, 'draft_failed', error instanceof Error ? error.message : String(error));
    }
    return { promptText, gulliverPiece };
}

/**
 * Read today's Smuggle puzzle, or generate and cache it once per (day, locale).
 * One request writes it and the others wait (once.js); the unique index
 * would settle a collision all the same.
 *
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<Row>}
 */
export async function ensureSmuggleDay(db, ai, day, locale) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const existing = await readSmuggleDay(db, day, locale);
    if (existing) return existing;
    if (!ai) throw new DuelError(503, 'no_engine');

    // Whoever asks first writes the day; anyone who arrives meanwhile waits for
    // that writing instead of ordering another (once.js).
    return oneWrites(db, `smuggle:${day}:${locale}`, {
        isDone: () => readSmuggleDay(db, day, locale),
        write: async () => {
            const { promptText, gulliverPiece } = await writeSmugglePage(ai, locale);

            const words = pickFiveWords(gulliverPiece, promptText, locale, `${day}:${locale}`);
            if (words.length < SMUGGLE.wordCount) {
                throw new DuelError(503, 'draft_failed', 'too few distinctive words in draft');
            }

            const id = crypto.randomUUID();
            try {
                await db
                    .prepare(
                        'INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) ' +
                            'VALUES (?, ?, ?, ?, ?, ?, ?)'
                    )
                    .bind(id, locale, day, promptText, gulliverPiece, JSON.stringify(words), SAPPHO_MODEL)
                    .run();
            } catch (error) {
                // Another writing got there first: the row that won is today's puzzle.
                const winner = await readSmuggleDay(db, day, locale);
                if (winner) return winner;
                throw error;
            }

            const created = await readSmuggleDay(db, day, locale);
            if (!created) throw new DuelError(500, 'server_error');
            return created;
        }
    });
}

/**
 * Read a member's completed Smuggle entry for today in `locale`, if any.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<SmuggleEntryView | null>}
 */
export async function readSmuggleEntry(db, userId, day, locale) {
    const entry = await db
        .prepare('SELECT * FROM smuggle_entries WHERE user_id = ? AND smuggle_date = ? AND locale = ?')
        .bind(userId, day, locale)
        .first();
    if (!entry) return null;
    const dayRow = await db
        .prepare('SELECT * FROM smuggle_days WHERE id = ?')
        .bind(String(entry.day_id))
        .first();
    if (!dayRow) return null;
    return entryView(entry, dayRow);
}

/**
 * Enforce and count the daily per-IP cap for anonymous Smuggle submissions.
 * Throttled attempts return the same terse code as any other detective failure
 * so bots learn nothing about windows or thresholds.
 * @param {Db} db
 * @param {string} ipHash
 * @param {string} day
 */
async function takeAnonymousSlot(db, ipHash, day) {
    const row = await db
        .prepare('SELECT hits FROM smuggle_guest_limits WHERE ip_hash = ? AND limit_date = ?')
        .bind(ipHash, day)
        .first();
    if (Number(row?.hits ?? 0) >= SMUGGLE.anonDailyIpLimit) {
        throw new DuelError(429, 'detective_failed');
    }
    await db
        .prepare(
            'INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, 1) ' +
                'ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = hits + 1'
        )
        .bind(ipHash, day)
        .run();
}

/**
 * Move any anonymous Smuggle entries belonging to `guestUserId` onto a real
 * member account once they sign up or sign in on the same browser. If the
 * member already played that day/language, keeps the member's own entry.
 *
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousSmuggle(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    const res = await db
        .prepare('SELECT id FROM smuggle_entries WHERE user_id = ?')
        .bind(guestUserId)
        .all();
    const rows = res.results ?? [];
    let claimed = 0;
    for (const row of rows) {
        try {
            const updated = await db
                .prepare('UPDATE smuggle_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberUserId, String(row.id), guestUserId)
                .run();
            if (updated.meta?.changes === 1) claimed++;
        } catch {
            // The member already has an entry for that (day, locale): keep theirs and drop the guest duplicate.
            await db.prepare('DELETE FROM smuggle_entries WHERE id = ? AND user_id = ?').bind(String(row.id), guestUserId).run();
        }
    }
    return claimed;
}

/**
 * Validate a piece (from either a member or an anonymous guest cookie), let
 * Gulliver's scanner pick the words he suspects, store the scored entry, and
 * return the full reveal (including Gulliver's piece).
 *
 * A round under the clock (`timed`, with a clock open for it) is not held to
 * the five words: one the piece does not hold is neither caught nor smuggled.
 *
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {{ userId: string, locale: Lang, day: string, story: unknown, anonymousIpHash?: string | null, timed?: boolean }} input
 * @returns {Promise<SmuggleEntryView>}
 */
export async function submitSmuggle(db, ai, { userId, locale, day, story, anonymousIpHash = null, timed = false }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');

    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > SMUGGLE.maxChars) throw new DuelError(400, 'story_too_long');

    const wc = countWords(clean);
    if (wc < SMUGGLE.minWords) throw new DuelError(400, 'story_too_short');
    if (wc > SMUGGLE.maxWords) throw new DuelError(400, 'story_too_long');

    const existing = await readSmuggleEntry(db, userId, day, locale);
    if (existing) throw new DuelError(409, 'already_submitted');

    const dayRow = await ensureSmuggleDay(db, ai, day, locale);
    const words = /** @type {string[]} */ (parseJson(dayRow.words, []));
    // Under the clock — a clock open for this day and language — the five words are not required.
    const clock = await clockOf(db, { userId, game: 'smuggle', roundKey: smuggleClockKey(day, locale), timed });
    const checked = checkSubmission(clean, words, locale);
    if (!clock && checked.missing.length > 0) {
        throw new DuelError(400, 'words_missing', checked.missing.join(', '));
    }

    if (!ai) throw new DuelError(503, 'no_engine');

    if (anonymousIpHash) {
        await takeAnonymousSlot(db, anonymousIpHash, day);
    }

    // His customs scanner goes first: the words that fit their place least well
    // are his suspects. Without a reading — too few words to rank, or the
    // scanner out of reach — he guesses blind, as he used to.
    let sniffedRanked = null;
    try {
        sniffedRanked = (await sniffWords(ai, clean, String(dayRow.prompt_text), locale))?.ranked ?? null;
    } catch (error) {
        console.warn('[smuggle] scanner skipped:', error instanceof Error ? error.message : error);
    }

    let guesses = sniffedRanked;
    let note = '';
    if (!guesses) {
        let verdict;
        try {
            verdict = await detectiveGuess(ai, locale, String(dayRow.prompt_text), clean);
        } catch (error) {
            throw new DuelError(503, 'detective_failed', error instanceof Error ? error.message : String(error));
        }
        guesses = verdict.guesses;
        note = verdict.note;
    }

    const scored = scoreGuesses(clean, words, guesses, locale);

    // Step 2: let Gulliver react truthfully to the real score (best-effort —
    // never fail a player's round if the follow-up remark hiccups).
    try {
        const reaction = await detectiveReaction(ai, locale, {
            promptText: String(dayRow.prompt_text),
            story: clean,
            spotted: scored.spotted,
            smuggledWords: scored.smuggledWords,
            decoys: scored.decoys
        });
        if (reaction) note = reaction;
    } catch (error) {
        console.warn('[smuggle] reaction skipped:', error instanceof Error ? error.message : error);
    }

    const id = crypto.randomUUID();
    const scanner = sniffedRanked ? /** @type {const} */ ('scan') : /** @type {const} */ ('blind');
    const marks = clockMarks(clock, Date.now());

    try {
        await db
            .prepare(
                'INSERT INTO smuggle_entries ' +
                    '(id, user_id, locale, smuggle_date, day_id, story, word_count, guesses, spotted, smuggled_words, decoys, smuggled, spotted_count, note, scanner, timed_minutes, clock_seconds) ' +
                    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(
                id,
                userId,
                locale,
                day,
                String(dayRow.id),
                clean,
                wc,
                JSON.stringify(scored.guesses),
                JSON.stringify(scored.spotted),
                JSON.stringify(scored.smuggledWords),
                JSON.stringify(scored.decoys),
                scored.smuggled,
                scored.spottedCount,
                note,
                scanner,
                marks.timedMinutes,
                marks.clockSeconds
            )
            .run();
    } catch (error) {
        // Double-click race: return the entry that already landed.
        const raced = await readSmuggleEntry(db, userId, day, locale);
        if (raced) return raced;
        throw error;
    }
    if (clock) await closeClock(db, clock);

    const saved = await readSmuggleEntry(db, userId, day, locale);
    if (!saved) throw new DuelError(500, 'server_error');
    return saved;
}

/**
 * Today's Smuggle board for a language: ranked by words smuggled (5 → 0),
 * tie-broken by tighter piece (fewer words), then earliest finish.
 * Honors each member's `show_in_scoreboard` opt-out; fails closed on DB error.
 *
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null }} [options]
 * @returns {Promise<SmuggleBoardRow[]>}
 */
export async function getSmuggleBoard(db, locale, day, { userId = null } = {}) {
    try {
        const res = await db
            .prepare(
                'SELECT e.user_id, e.smuggled, e.word_count, e.timed_minutes, e.clock_seconds, u.username, u.name ' +
                    'FROM smuggle_entries e ' +
                    'JOIN "user" u ON u.id = e.user_id ' +
                    'WHERE e.smuggle_date = ? AND e.locale = ? AND u.show_in_scoreboard = 1 ' +
                    'ORDER BY e.smuggled DESC, e.word_count ASC, e.created_at ASC ' +
                    'LIMIT ?'
            )
            .bind(day, locale, SMUGGLE.boardSize)
            .all();
        return (res.results ?? []).map((row) => ({
            id: String(row.user_id),
            mine: Boolean(userId && String(row.user_id) === userId),
            name: String(row.name || row.username || ''),
            smuggled: Number(row.smuggled),
            wordCount: Number(row.word_count),
            // The minutes this round was given under the clock, and the seconds of writing it took; null without the clock.
            timedMinutes: row.timed_minutes == null ? null : Number(row.timed_minutes),
            clockSeconds: row.clock_seconds == null ? null : Number(row.clock_seconds)
        }));
    } catch (error) {
        console.error('[smuggle] board failed:', error instanceof Error ? error.message : error);
        return [];
    }
}
