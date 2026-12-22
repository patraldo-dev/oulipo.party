// src/lib/server/smuggle.js
// Server-side Smuggle flow: one shared daily puzzle per language per day
// (prompt + Gulliver's hidden piece + five distinctive words pulled from it),
// his customs scanner ranking the words on submission (a blind guess when it
// has nothing to go on), and today's board ranked by words smuggled
// (tie-broken by tighter prose).
//
// Since 2026-12-16, while few people play, a player who has handed in the
// day's page may ask for another: written for them alone, with five words of
// its own (smuggle_replays), read as the day's is, and kept — but scoring
// nothing: the board, the card and the copied line count the first page alone.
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
import { overAddressLimit } from './guest.js';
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
export async function takeAnonymousSlot(db, ipHash, day) {
    // The count is made where it stands: asks that arrive together each take a slot before any is judged, and the address keeps no more than its day's share.
    const { results } = await db
        .prepare(
            'INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, 1) ' +
                'ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = hits + 1 RETURNING hits'
        )
        .bind(ipHash, day)
        .all();
    if (Number(results?.[0]?.hits ?? 0) > SMUGGLE.anonDailyIpLimit) {
        throw new DuelError(429, 'detective_failed');
    }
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
 * Let Gulliver read a piece against a page. His customs scanner goes first:
 * the words that fit their place least well are his suspects. Without a
 * reading — too few words to rank, or the scanner out of reach — he guesses
 * blind, as he used to. Then he reacts truthfully to the real score (best
 * effort: a remark that fails never fails a round). The day's page and a page
 * played again are read the same way.
 * @param {Engine} ai
 * @param {string} clean
 * @param {string} promptText
 * @param {Lang} locale
 * @param {string[]} words
 * @returns {Promise<{ scored: ReturnType<typeof scoreGuesses>, note: string, scanner: 'scan' | 'blind' }>}
 */
async function readPiece(ai, clean, promptText, locale, words) {
    let sniffedRanked = null;
    try {
        sniffedRanked = (await sniffWords(ai, clean, promptText, locale))?.ranked ?? null;
    } catch (error) {
        console.warn('[smuggle] scanner skipped:', error instanceof Error ? error.message : error);
    }

    let guesses = sniffedRanked;
    let note = '';
    if (!guesses) {
        let verdict;
        try {
            verdict = await detectiveGuess(ai, locale, promptText, clean);
        } catch (error) {
            throw new DuelError(503, 'detective_failed', error instanceof Error ? error.message : String(error));
        }
        guesses = verdict.guesses;
        note = verdict.note;
    }

    const scored = scoreGuesses(clean, words, guesses, locale);

    try {
        const reaction = await detectiveReaction(ai, locale, {
            promptText,
            story: clean,
            spotted: scored.spotted,
            smuggledWords: scored.smuggledWords,
            decoys: scored.decoys
        });
        if (reaction) note = reaction;
    } catch (error) {
        console.warn('[smuggle] reaction skipped:', error instanceof Error ? error.message : error);
    }

    return { scored, note, scanner: sniffedRanked ? /** @type {const} */ ('scan') : /** @type {const} */ ('blind') };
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

    const { scored, note, scanner } = await readPiece(ai, clean, String(dayRow.prompt_text), locale, words);

    const id = crypto.randomUUID();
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


// ── Pages played again ─────────────────────────────────────────────────

/** The clock of a page played again: that page, of that day, in one language. @param {string} day @param {Lang} locale @param {number} replay */
export const smuggleReplayClockKey = (day, locale, replay) => `${smuggleClockKey(day, locale)}:again:${replay}`;

/**
 * The page a player has open to play again — written for them, its piece not
 * handed in — or null. At most one stands open at a time.
 * @param {Db} db @param {string} userId @param {string} day @param {Lang} locale
 * @returns {Promise<Row | null>}
 */
export function readOpenReplay(db, userId, day, locale) {
    return db
        .prepare(
            `SELECT * FROM smuggle_replays
              WHERE user_id = ? AND smuggle_date = ? AND locale = ? AND sent_at IS NULL
              ORDER BY replay DESC LIMIT 1`
        )
        .bind(userId, day, locale)
        .first();
}

/** One page played again of a player's day, by its number, sent or not. */
function readReplay(/** @type {Db} */ db, /** @type {string} */ userId, /** @type {string} */ day, /** @type {Lang} */ locale, /** @type {number} */ replay) {
    return db
        .prepare('SELECT * FROM smuggle_replays WHERE user_id = ? AND smuggle_date = ? AND locale = ? AND replay = ?')
        .bind(userId, day, locale, replay)
        .first();
}

/** How many pages a player had written to play again today, in a language. */
function countReplays(/** @type {Db} */ db, /** @type {string} */ userId, /** @type {string} */ day, /** @type {Lang} */ locale) {
    return /** @type {PromiseLike<number>} */ (
        db
            .prepare('SELECT COUNT(*) AS n FROM smuggle_replays WHERE user_id = ? AND smuggle_date = ? AND locale = ?')
            .bind(userId, day, locale)
            .first()
            .then((row) => Number(row?.n ?? 0))
    );
}

/**
 * The player's open page played again with this number, as its clock knows
 * it; null when there is none to put under the clock.
 * @param {Db} db @param {string} userId @param {string} day @param {Lang} locale @param {number} replay
 * @returns {Promise<string | null>}
 */
export async function smuggleReplayClockRound(db, userId, day, locale, replay) {
    const open = await db
        .prepare(
            `SELECT 1 AS one FROM smuggle_replays
              WHERE user_id = ? AND smuggle_date = ? AND locale = ? AND replay = ? AND sent_at IS NULL`
        )
        .bind(userId, day, locale, replay)
        .first();
    return open ? smuggleReplayClockKey(day, locale, replay) : null;
}

/** The page of a replay as it is written under: the opening line and the five words — never the piece. @param {Row} row */
function replayPageView(row) {
    return { ...publicDayView(row), replay: Number(row.replay) };
}

/** A page played again once its piece is handed in: the reveal, as the day's is. @param {Row} row */
function replayEntryView(row) {
    return { ...entryView(row, row), replay: Number(row.replay) };
}

/**
 * Open another page for a player who has handed in the day's: written for
 * them alone, with five words of its own, and numbered in its day — the
 * second page, then the third. A page left open is returned as it stands:
 * nothing is written twice. It is kept and scores nothing: the day's board,
 * card and copied line count the first page alone.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {{ userId: string, locale: unknown, day: string, anonymousIpHash?: string | null }} input
 * @returns {Promise<import('#lib/oulipo/types.js').SmuggleReplayPage>}
 */
export async function prepareReplay(db, ai, { userId, locale, day, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    // Another page comes after the day's own.
    if (!(await readSmuggleEntry(db, userId, day, locale))) throw new DuelError(409, 'first_page_first');

    const open = await readOpenReplay(db, userId, day, locale);
    if (open) return replayPageView(open);
    if (!ai) throw new DuelError(503, 'no_engine');

    // The day's longest day, the same for a guest's address.
    const written = await countReplays(db, userId, day, locale);
    if (written >= SMUGGLE.replaysPerDay) throw new DuelError(429, 'again_limit');
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, SMUGGLE.replaysPerDay))) {
        throw new DuelError(429, 'again_limit');
    }

    // Whoever asks first writes the page; another ask of the same player that arrives meanwhile
    // waits for that writing instead of ordering another (once.js). The unique index would settle a
    // collision all the same.
    return oneWrites(db, `smuggle:again:${day}:${locale}:${userId}`, {
        isDone: async () => {
            const open = await readOpenReplay(db, userId, day, locale);
            return open ? replayPageView(open) : null;
        },
        write: async () => {
        const { promptText, gulliverPiece } = await writeSmugglePage(ai, locale);
        // The number of the page in its day: the day's is the first, the first played again the second.
        const replay = written + 2;
        const words = pickFiveWords(gulliverPiece, promptText, locale, `${day}:${locale}:${userId}:${replay}`);
        if (words.length < SMUGGLE.wordCount) {
            throw new DuelError(503, 'draft_failed', 'too few distinctive words in draft');
        }

        /** @type {Row} */
        const row = {
            id: crypto.randomUUID(),
            user_id: userId,
            locale,
            smuggle_date: day,
            replay,
            prompt_text: promptText,
            gulliver_piece: gulliverPiece,
            words: JSON.stringify(words),
            model: SAPPHO_MODEL
        };
        try {
            await db
                .prepare(
                    'INSERT INTO smuggle_replays (id, user_id, locale, smuggle_date, replay, prompt_text, gulliver_piece, words, model) ' +
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
                )
                .bind(row.id, row.user_id, row.locale, row.smuggle_date, row.replay, row.prompt_text, row.gulliver_piece, row.words, row.model)
                .run();
        } catch (error) {
            // Two requests at once: the page that won the race is the one open.
            const winner = await readOpenReplay(db, userId, day, locale);
            if (winner) return replayPageView(winner);
            throw error;
        }
        return replayPageView(row);
        }
    });
}

/**
 * Hand in the piece of a page played again, told by its number in the day.
 * It is read as the day's is — the
 * scanner, the guesses, what he makes of it — and kept, scoring nothing.
 * Under the clock the five words are not required. A page sent already is
 * returned as it was kept, never judged twice.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {{ userId: string, locale: unknown, day: string, replay: unknown, story: unknown, timed?: boolean }} input
 * @returns {Promise<import('#lib/oulipo/types.js').SmuggleEntryView>}
 */
export async function submitReplay(db, ai, { userId, locale, day, replay, story, timed = false }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');

    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > SMUGGLE.maxChars) throw new DuelError(400, 'story_too_long');

    const wc = countWords(clean);
    if (wc < SMUGGLE.minWords) throw new DuelError(400, 'story_too_short');
    if (wc > SMUGGLE.maxWords) throw new DuelError(400, 'story_too_long');

    // Sent already — a second press: here is what was kept.
    const kept = async () => {
        const sent = await readReplay(db, userId, day, /** @type {Lang} */ (locale), Number(replay));
        return sent ? replayEntryView(sent) : null;
    };

    const row = await readOpenReplay(db, userId, day, /** @type {Lang} */ (locale));
    if (!row || Number(row.replay) !== Number(replay)) {
        const sent = await kept();
        if (sent) return sent;
        throw new DuelError(409, 'no_page');
    }
    const words = /** @type {string[]} */ (parseJson(row.words, []));
    // Under the clock — a clock open for this page — the five words are not required.
    const clock = await clockOf(db, {
        userId,
        game: 'smuggle',
        roundKey: smuggleReplayClockKey(day, /** @type {Lang} */ (locale), Number(row.replay)),
        timed
    });
    const checked = checkSubmission(clean, words, locale);
    if (!clock && checked.missing.length > 0) {
        throw new DuelError(400, 'words_missing', checked.missing.join(', '));
    }
    if (!ai) throw new DuelError(503, 'no_engine');

    const { scored, note, scanner } = await readPiece(ai, clean, String(row.prompt_text), /** @type {Lang} */ (locale), words);
    const marks = clockMarks(clock, Date.now());

    const saved = await db
        .prepare(
            `UPDATE smuggle_replays
                SET story = ?, word_count = ?, guesses = ?, spotted = ?, smuggled_words = ?, decoys = ?,
                    smuggled = ?, spotted_count = ?, note = ?, scanner = ?, timed_minutes = ?, clock_seconds = ?,
                    sent_at = datetime('now')
              WHERE id = ? AND sent_at IS NULL`
        )
        .bind(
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
            marks.clockSeconds,
            String(row.id)
        )
        .run();
    if (saved.meta?.changes !== 1) {
        // Sent already, by another request: here is what was kept.
        const sent = await kept();
        if (sent) return sent;
        throw new DuelError(409, 'no_page');
    }
    if (clock) await closeClock(db, clock);

    const done = await readReplay(db, userId, day, /** @type {Lang} */ (locale), Number(row.replay));
    if (!done) throw new DuelError(500, 'server_error');
    return replayEntryView(done);
}

/**
 * Move the pages a guest played again onto their account once they sign up
 * or sign in on the same browser. A page the member already has — the same
 * day, language and number — stays the member's, as with the day's entries;
 * and a page the member left open stands, the guest's open one going.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousReplays(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    const { results: open } = await db
        .prepare(
            `SELECT g.id AS id FROM smuggle_replays g JOIN smuggle_replays m
                ON m.user_id = ? AND m.smuggle_date = g.smuggle_date AND m.locale = g.locale AND m.sent_at IS NULL
              WHERE g.user_id = ? AND g.sent_at IS NULL`
        )
        .bind(memberUserId, guestUserId)
        .all();
    for (const row of open ?? []) {
        await db.prepare('DELETE FROM smuggle_replays WHERE id = ? AND user_id = ?').bind(String(row.id), guestUserId).run();
    }

    const res = await db.prepare('SELECT id FROM smuggle_replays WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        try {
            const updated = await db
                .prepare('UPDATE smuggle_replays SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberUserId, String(row.id), guestUserId)
                .run();
            if (updated.meta?.changes === 1) claimed++;
        } catch {
            // The member already has a page of that day, language and number: keep theirs and drop the guest's.
            await db.prepare('DELETE FROM smuggle_replays WHERE id = ? AND user_id = ?').bind(String(row.id), guestUserId).run();
        }
    }
    return claimed;
}

/**
 * Today's Smuggle board for a language: the day's pages alone — one a player,
 * never one played again — ranked by words smuggled (5 → 0),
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
