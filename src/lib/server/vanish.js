// src/lib/server/vanish.js
// Server flow for Vanish: three escalating daily lipograms checked purely in
// code (zero AI calls). Supports signed-in members and anonymous guests alike
// (guests stay off the daily board until they sign in and claim their steps).
//
// A step may be written under the clock (src/lib/server/clock.js). Until the
// clock runs out the rules are the game's; when it does, the step is taken as
// it stands. One that is not cleared is kept as an attempt that was not, and
// the day ends there.
//
// Since 2026-12-16, while few people play, a player whose day is done for can
// ask for another pass (prepareVanishReplay): another consonant and another
// vowel, and E again, each step kept in vanish_replays — never among the
// day's entries, so the board, the card and the copied line count the first
// pass alone.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').VanishEntryView} VanishEntryView */
/** @typedef {import('#lib/oulipo/types.js').VanishBoardRow} VanishBoardRow */

import { isLang } from '#lib/oulipo/engine.js';
import { VANISH, checkVanish, dailyLetters, replayLetters } from '#lib/oulipo/vanish-rules.js';
import { getToday } from './day.js';
import { DuelError } from './oulipo-duel.js';
import { overAddressLimit } from './guest.js';
import { clockMarks, clockOf, closeClock } from './clock.js';

export const vanishDay = getToday;

/** The round a Vanish clock belongs to: one step of the day, in one language. @param {string} day @param {Lang} locale @param {number} step */
export const vanishClockKey = (day, locale, step) => `${day}:${locale}:${step}`;

/** @param {Row} row @returns {VanishEntryView} */
function entryView(row) {
    return {
        id: String(row.id),
        date: String(row.vanish_date),
        locale: /** @type {Lang} */ (row.locale),
        step: Number(row.step),
        letter: String(row.banned_letter),
        story: String(row.story),
        wordCount: Number(row.word_count),
        // A step sent as the clock ran out may not have been cleared. (A row from before the clock is one that was.)
        cleared: row.cleared === null || row.cleared === undefined ? true : Boolean(row.cleared),
        slips: Number(row.slips ?? 0),
        /** The minutes this step was given under the clock, and the seconds of writing it took; null without the clock. */
        timedMinutes: row.timed_minutes == null ? null : Number(row.timed_minutes),
        clockSeconds: row.clock_seconds == null ? null : Number(row.clock_seconds)
    };
}

/**
 * Read every Vanish step this player has sent today in `locale`, ordered 1..3:
 * those cleared, and the attempt that was not, if the clock ended the day.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<VanishEntryView[]>}
 */
export async function readVanishEntries(db, userId, day, locale) {
    const res = await db
        .prepare('SELECT * FROM vanish_entries WHERE user_id = ? AND vanish_date = ? AND locale = ? ORDER BY step ASC')
        .bind(userId, day, locale)
        .all();
    return (res.results ?? []).map(entryView);
}

/**
 * Compact status for the front-page card: how many of today's three steps the
 * player has cleared in `locale`.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<{ cleared: number, total: number } | null>}
 */
export async function vanishStatus(db, userId, day, locale) {
    const row = await db
        .prepare("SELECT COUNT(*) AS cleared FROM vanish_entries WHERE user_id = ? AND vanish_date = ? AND locale = ? AND cleared = 1")
        .bind(userId, day, locale)
        .first();
    const cleared = Number(row?.cleared ?? 0);
    return cleared > 0 ? { cleared, total: VANISH.steps } : null;
}

/**
 * Enforce the daily per-IP cap for anonymous Vanish submissions.
 * @param {Db} db
 * @param {string} ipHash
 * @param {string} day
 */
export async function takeAnonymousSlot(db, ipHash, day) {
    // The count is made where it stands: asks that arrive together each take a slot before any is judged, and the address keeps no more than its day's share.
    const { results } = await db
        .prepare(
            'INSERT INTO vanish_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, 1) ' +
                'ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = hits + 1 RETURNING hits'
        )
        .bind(ipHash, day)
        .all();
    if (Number(results?.[0]?.hits ?? 0) > VANISH.anonDailyIpLimit) {
        throw new DuelError(429, 'vanish_limit');
    }
}

/** The two tables a step is kept in: the day's, and the passes played again. @typedef {'vanish_entries' | 'vanish_replays'} StepsTable */

/**
 * Check a step and keep it, in the table of its pass. The rules are the
 * game's under either: word bounds, no occurrence of the step's banned
 * letter, sequential unlocking. Under the clock (`timed`, with a clock open
 * for the step) they hold until the clock runs out; then the step is taken as
 * it stands — a piece that is not cleared is kept, said so, and its pass ends
 * there.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, step: number, story: string, timed: boolean, letter: string, clockKey: string, table: StepsTable, pass: number, existing: VanishEntryView[], anonymousIpHash?: string | null }} step
 * @returns {Promise<{ entry: VanishEntryView, entries: VanishEntryView[] }>}
 */
async function keepStep(db, { userId, locale, day, step: stepNum, story, timed, letter, clockKey, table, pass, existing, anonymousIpHash = null }) {
    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > VANISH.maxChars) throw new DuelError(400, 'story_too_long');

    const checked = checkVanish(clean, letter);

    // Under the clock — a clock open for this step — the rules hold until it runs out.
    const clock = await clockOf(db, { userId, game: 'vanish', roundKey: clockKey, timed });
    const ranOut = clock !== null && Date.now() >= clock.endsAt;

    if (!ranOut) {
        if (checked.tooShort) throw new DuelError(400, 'story_too_short');
        if (checked.tooLong) throw new DuelError(400, 'story_too_long');
        if (!checked.clean) throw new DuelError(400, 'banned_letter', letter);
    }
    const cleared = checked.clean && !checked.tooShort && !checked.tooLong;

    if (existing.some((e) => e.step === stepNum)) {
        throw new DuelError(409, 'already_submitted');
    }
    if (stepNum > 1 && !existing.some((e) => e.step === stepNum - 1 && e.cleared)) {
        throw new DuelError(409, 'step_locked');
    }

    // The day's steps are bounded by the address; a pass played again was counted when it was asked for.
    if (anonymousIpHash) {
        await takeAnonymousSlot(db, anonymousIpHash, day);
    }

    const marks = clockMarks(clock, Date.now());
    const id = crypto.randomUUID();
    try {
        if (table === 'vanish_entries') {
            await db
                .prepare(
                    'INSERT INTO vanish_entries (id, user_id, locale, vanish_date, step, banned_letter, story, word_count, cleared, slips, timed_minutes, clock_seconds) ' +
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                )
                .bind(id, userId, locale, day, stepNum, letter, clean, checked.wordCount, cleared ? 1 : 0, checked.slips, marks.timedMinutes, marks.clockSeconds)
                .run();
        } else {
            await db
                .prepare(
                    'INSERT INTO vanish_replays (id, user_id, locale, vanish_date, pass, step, banned_letter, story, word_count, cleared, slips, timed_minutes, clock_seconds) ' +
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                )
                .bind(id, userId, locale, day, pass, stepNum, letter, clean, checked.wordCount, cleared ? 1 : 0, checked.slips, marks.timedMinutes, marks.clockSeconds)
                .run();
        }
    } catch {
        throw new DuelError(409, 'already_submitted');
    }
    if (clock) await closeClock(db, clock);

    const entries = table === 'vanish_entries' ? await readVanishEntries(db, userId, day, locale) : await readReplayEntries(db, userId, day, locale, pass);
    const saved = entries.find((e) => e.step === stepNum);
    if (!saved) throw new DuelError(500, 'server_error');
    return { entry: saved, entries };
}

/**
 * Validate and store one Vanish step (1, 2, or 3) of the day's pass. Enforces
 * sequential unlocking (Step 2 requires Step 1 cleared; Step 3, Step 2), word
 * bounds, and zero occurrences of today's banned letter for that step.
 *
 * Under the clock (`timed`, with a clock open for the step) the rules hold
 * until the clock runs out. Then the step is taken as it stands: a piece
 * that is not cleared is kept, said so, and the day ends there.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, step: unknown, story: unknown, anonymousIpHash?: string | null, timed?: boolean }} input
 * @returns {Promise<{ entry: VanishEntryView, entries: VanishEntryView[] }>}
 */
export async function submitVanish(db, { userId, locale, day, step, story, anonymousIpHash = null, timed = false }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const stepNum = Number(step);
    if (!Number.isInteger(stepNum) || stepNum < 1 || stepNum > VANISH.steps) {
        throw new DuelError(400, 'bad_step');
    }
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');

    const letters = dailyLetters(day, locale);
    const existing = await readVanishEntries(db, userId, day, locale);
    return keepStep(db, {
        userId,
        locale,
        day,
        step: stepNum,
        story,
        timed,
        letter: letters[stepNum - 1],
        clockKey: vanishClockKey(day, locale, stepNum),
        table: 'vanish_entries',
        pass: 1,
        existing,
        anonymousIpHash
    });
}

// ── Passes played again ────────────────────────────────────────────────

/** The key of a Vanish clock for a step of a pass played again. @param {string} day @param {Lang} locale @param {number} pass @param {number} step */
export const vanishReplayClockKey = (day, locale, pass, step) => `${day}:${locale}:again:${pass}:${step}`;

/** Whether a pass is done for: its three steps cleared, or one that was not. @param {VanishEntryView[]} entries */
const isOver = (entries) => entries.length >= VANISH.steps || entries.some((entry) => !entry.cleared);

/** Every step a player kept of the passes they played again today in a language, in the order of pass and step. @returns {Promise<Row[]>} */
async function readReplayRows(
    /** @type {Db} */ db,
    /** @type {string} */ userId,
    /** @type {string} */ day,
    /** @type {string} */ locale
) {
    const res = await db
        .prepare('SELECT * FROM vanish_replays WHERE user_id = ? AND vanish_date = ? AND locale = ? ORDER BY pass ASC, step ASC')
        .bind(userId, day, locale)
        .all();
    return res.results ?? [];
}

/** The steps of one pass played again, as the day's are read. @returns {Promise<VanishEntryView[]>} */
async function readReplayEntries(
    /** @type {Db} */ db,
    /** @type {string} */ userId,
    /** @type {string} */ day,
    /** @type {string} */ locale,
    /** @type {number} */ pass
) {
    const rows = await readReplayRows(db, userId, day, locale);
    return rows.filter((row) => Number(row.pass) === pass).map(entryView);
}

/** The number of the pass a step may still be written for: the one under way, or the one after the last when that is done for — 2 while none was. @param {Row[]} rows */
function passToWrite(rows) {
    const last = rows.length ? Number(rows[rows.length - 1].pass) : 1;
    if (last >= 2 && !isOver(rows.filter((row) => Number(row.pass) === last).map(entryView))) return last;
    return last + 1;
}

/**
 * Open another pass for a player whose day is done for — its three steps
 * cleared, or one the clock did not clear: another consonant and another
 * vowel after the day's, and E again. A pass under way is returned as it
 * stands, its steps and its letters; nothing is drawn twice. Each step is
 * checked in code, kept, and scores nothing: the board, the card and the
 * copied line count the day's pass alone. No row is written until a step is.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, anonymousIpHash?: string | null }} input
 * @returns {Promise<import('#lib/oulipo/types.js').VanishReplayPass>}
 */
export async function prepareVanishReplay(db, { userId, locale, day, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    // Another pass comes after the day's is done for.
    if (!isOver(await readVanishEntries(db, userId, day, locale))) throw new DuelError(409, 'first_pass_first');

    const rows = await readReplayRows(db, userId, day, locale);
    const pass = passToWrite(rows);
    const own = rows.filter((row) => Number(row.pass) === pass);
    if (own.length) return { pass, letters: replayLetters(day, locale, pass), entries: own.map(entryView) };

    // The day's longest day, the same for a guest's address.
    const written = new Set(rows.map((row) => Number(row.pass))).size;
    if (written >= VANISH.replaysPerDay) throw new DuelError(429, 'again_limit');
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, VANISH.replaysPerDay))) {
        throw new DuelError(429, 'again_limit');
    }
    return { pass, letters: replayLetters(day, locale, pass), entries: [] };
}

/**
 * Store one step of a pass played again, told by its number in the day.
 * Refereed in code as the day's step is, with the pass's own letters; kept
 * apart from the day's entries, and scoring nothing. Only the pass that may
 * be written now takes a step.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, pass: unknown, step: unknown, story: unknown, timed?: boolean }} input
 * @returns {Promise<{ entry: VanishEntryView, entries: VanishEntryView[] }>}
 */
export async function submitVanishReplay(db, { userId, locale, day, pass, step, story, timed = false }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const stepNum = Number(step);
    if (!Number.isInteger(stepNum) || stepNum < 1 || stepNum > VANISH.steps) {
        throw new DuelError(400, 'bad_step');
    }
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');
    const no = Number(pass);
    if (!Number.isInteger(no) || no < 2 || no > VANISH.replaysPerDay + 1) throw new DuelError(409, 'no_pass');
    if (!isOver(await readVanishEntries(db, userId, day, locale))) throw new DuelError(409, 'first_pass_first');

    // The pass asked for is one of the player's — the one under way, the next, or one that just ended (its steps stay locked).
    const rows = await readReplayRows(db, userId, day, locale);
    if (no > passToWrite(rows)) throw new DuelError(409, 'no_pass');
    const letters = replayLetters(day, locale, no);
    return keepStep(db, {
        userId,
        locale,
        day,
        step: stepNum,
        story,
        timed,
        letter: letters[stepNum - 1],
        clockKey: vanishReplayClockKey(day, locale, no, stepNum),
        table: 'vanish_replays',
        pass: no,
        existing: rows.filter((row) => Number(row.pass) === no).map(entryView)
    });
}

/**
 * The player's step of a pass played again, as its clock knows it: null when
 * the day's pass is not done for, or when that is not the pass to write in.
 * @returns {Promise<string | null>}
 */
export async function vanishReplayClockRound(
    /** @type {Db} */ db,
    /** @type {string} */ userId,
    /** @type {string} */ day,
    /** @type {Lang} */ locale,
    /** @type {number} */ pass,
    /** @type {number} */ step
) {
    if (!isOver(await readVanishEntries(db, userId, day, locale))) return null;
    const rows = await readReplayRows(db, userId, day, locale);
    return passToWrite(rows) === pass ? vanishReplayClockKey(day, locale, pass, step) : null;
}

/**
 * Move the steps a guest played again onto their account once they sign up
 * or sign in on the same browser. A pass the account already has something
 * of it — the same day, language and number — stays the account's, and the
 * guest's steps of it go, so no pass is two players' steps mixed.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousVanishReplays(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    // What the account holds already, read before anything moves: a step moved a moment ago is not the account's own.
    const { results: mine } = await db.prepare('SELECT DISTINCT vanish_date, locale, pass FROM vanish_replays WHERE user_id = ?').bind(memberUserId).all();
    const held = new Set((mine ?? []).map((row) => `${row.vanish_date}|${row.locale}|${Number(row.pass)}`));
    const res = await db.prepare('SELECT id, vanish_date, locale, pass FROM vanish_replays WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        const date = String(row.vanish_date);
        const language = String(row.locale);
        const pass = Number(row.pass);
        if (held.has(`${date}|${language}|${pass}`)) {
            await db.prepare('DELETE FROM vanish_replays WHERE user_id = ? AND vanish_date = ? AND locale = ? AND pass = ?').bind(guestUserId, date, language, pass).run();
            continue;
        }
        const updated = await db.prepare('UPDATE vanish_replays SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberUserId, String(row.id), guestUserId).run();
        if (updated.meta?.changes === 1) claimed++;
    }
    return claimed;
}


/**
 * Today's Vanish board for `locale`, honoring `user.show_in_scoreboard`.
 * Guests (`anon:*`) have no row in `"user"` and stay off the board until
 * sign-in. Ranked by steps cleared (3 > 2 > 1), then total words written
 * without the vanished letters, then earliest completion. A step that was not
 * cleared is on none of it.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null }} [opts]
 * @returns {Promise<VanishBoardRow[]>}
 */
export async function getVanishBoard(db, locale, day, { userId = null } = {}) {
    const res = await db
        .prepare(
            'SELECT v.user_id, u.username, u.name, COUNT(*) AS steps, SUM(v.word_count) AS total_words, MAX(v.created_at) AS finished_at ' +
                'FROM vanish_entries v ' +
                'JOIN "user" u ON u.id = v.user_id ' +
                'WHERE v.vanish_date = ? AND v.locale = ? AND v.cleared = 1 AND u.show_in_scoreboard = 1 ' +
                'GROUP BY v.user_id ' +
                'ORDER BY steps DESC, total_words DESC, finished_at ASC ' +
                'LIMIT ?'
        )
        .bind(day, locale, VANISH.boardSize)
        .all();
    // The steps of the board's members that were written under the clock, each with its time.
    const timed = await db
        .prepare(
            'SELECT v.user_id, v.step, v.timed_minutes, v.clock_seconds FROM vanish_entries v ' +
                'JOIN "user" u ON u.id = v.user_id ' +
                'WHERE v.vanish_date = ? AND v.locale = ? AND v.cleared = 1 AND u.show_in_scoreboard = 1 AND v.timed_minutes IS NOT NULL ' +
                'ORDER BY v.step ASC'
        )
        .bind(day, locale)
        .all();
    /** @type {Map<string, { step: number, timedMinutes: number, clockSeconds: number }[]>} */
    const clocks = new Map();
    for (const row of timed.results ?? []) {
        const mine = clocks.get(String(row.user_id)) ?? [];
        mine.push({ step: Number(row.step), timedMinutes: Number(row.timed_minutes), clockSeconds: Number(row.clock_seconds ?? 0) });
        clocks.set(String(row.user_id), mine);
    }
    return (res.results ?? []).map((row) => ({
        id: String(row.user_id),
        mine: Boolean(userId && String(row.user_id) === userId),
        name: String(row.name || row.username || 'writer'),
        steps: Number(row.steps),
        totalWords: Number(row.total_words),
        // Only the steps written under the clock, in the order they come.
        clocks: clocks.get(String(row.user_id)) ?? []
    }));
}

/**
 * Move any anonymous Vanish entries belonging to `guestUserId` onto a real
 * member account once they sign in or sign up on the same browser. If the
 * member already has that (day, locale, step), keep the member's own row.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousVanish(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    const res = await db
        .prepare('SELECT id FROM vanish_entries WHERE user_id = ?')
        .bind(guestUserId)
        .all();
    const rows = res.results ?? [];
    let claimed = 0;
    for (const row of rows) {
        try {
            const updated = await db
                .prepare('UPDATE vanish_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberUserId, String(row.id), guestUserId)
                .run();
            if (updated.meta?.changes === 1) claimed++;
        } catch {
            await db.prepare('DELETE FROM vanish_entries WHERE id = ? AND user_id = ?').bind(String(row.id), guestUserId).run();
        }
    }
    return claimed;
}
