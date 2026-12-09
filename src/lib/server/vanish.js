// src/lib/server/vanish.js
// Server flow for Vanish: three escalating daily lipograms checked purely in
// code (zero AI calls). Supports signed-in members and anonymous guests alike
// (guests stay off the daily board until they sign in and claim their steps).
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').VanishEntryView} VanishEntryView */
/** @typedef {import('#lib/oulipo/types.js').VanishBoardRow} VanishBoardRow */

import { isLang } from '#lib/oulipo/engine.js';
import { VANISH, checkVanish, dailyLetters } from '#lib/oulipo/vanish-rules.js';
import { getToday } from './day.js';
import { DuelError } from './oulipo-duel.js';

export const vanishDay = getToday;

/** @param {Row} row @returns {VanishEntryView} */
function entryView(row) {
    return {
        id: String(row.id),
        date: String(row.vanish_date),
        locale: /** @type {Lang} */ (row.locale),
        step: Number(row.step),
        letter: String(row.banned_letter),
        story: String(row.story),
        wordCount: Number(row.word_count)
    };
}

/**
 * Read every Vanish step this player has cleared today in `locale`, ordered 1..3.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<VanishEntryView[]>}
 */
export async function readVanishEntries(db, userId, day, locale) {
    const res = await db
        .prepare(
            'SELECT id, vanish_date, locale, step, banned_letter, story, word_count ' +
                'FROM vanish_entries WHERE user_id = ? AND vanish_date = ? AND locale = ? ORDER BY step ASC'
        )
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
        .prepare('SELECT COUNT(*) AS cleared FROM vanish_entries WHERE user_id = ? AND vanish_date = ? AND locale = ?')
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
async function takeAnonymousSlot(db, ipHash, day) {
    const row = await db
        .prepare('SELECT hits FROM vanish_guest_limits WHERE ip_hash = ? AND limit_date = ?')
        .bind(ipHash, day)
        .first();
    if (Number(row?.hits ?? 0) >= VANISH.anonDailyIpLimit) {
        throw new DuelError(429, 'vanish_limit');
    }
    await db
        .prepare(
            'INSERT INTO vanish_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, 1) ' +
                'ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = hits + 1'
        )
        .bind(ipHash, day)
        .run();
}

/**
 * Validate and store one Vanish step (1, 2, or 3). Enforces sequential
 * unlocking (Step 2 requires Step 1; Step 3 requires Step 2), word bounds,
 * and zero occurrences of today's banned letter for that step.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, step: unknown, story: unknown, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ entry: VanishEntryView, entries: VanishEntryView[] }>}
 */
export async function submitVanish(db, { userId, locale, day, step, story, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const stepNum = Number(step);
    if (!Number.isInteger(stepNum) || stepNum < 1 || stepNum > VANISH.steps) {
        throw new DuelError(400, 'bad_step');
    }
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');

    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > VANISH.maxChars) throw new DuelError(400, 'story_too_long');

    const letters = dailyLetters(day, locale);
    const letter = letters[stepNum - 1];
    const checked = checkVanish(clean, letter);
    if (checked.tooShort) throw new DuelError(400, 'story_too_short');
    if (checked.tooLong) throw new DuelError(400, 'story_too_long');
    if (!checked.clean) throw new DuelError(400, 'banned_letter', letter);

    const existing = await readVanishEntries(db, userId, day, locale);
    if (existing.some((e) => e.step === stepNum)) {
        throw new DuelError(409, 'already_submitted');
    }
    if (stepNum > 1 && !existing.some((e) => e.step === stepNum - 1)) {
        throw new DuelError(409, 'step_locked');
    }

    if (anonymousIpHash) {
        await takeAnonymousSlot(db, anonymousIpHash, day);
    }

    const id = crypto.randomUUID();
    try {
        await db
            .prepare(
                'INSERT INTO vanish_entries (id, user_id, locale, vanish_date, step, banned_letter, story, word_count) ' +
                    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(id, userId, locale, day, stepNum, letter, clean, checked.wordCount)
            .run();
    } catch {
        throw new DuelError(409, 'already_submitted');
    }

    const entries = await readVanishEntries(db, userId, day, locale);
    const saved = entries.find((e) => e.step === stepNum);
    if (!saved) throw new DuelError(500, 'server_error');
    return { entry: saved, entries };
}

/**
 * Today's Vanish board for `locale`, honoring `user.show_in_scoreboard`.
 * Guests (`anon:*`) have no row in `"user"` and stay off the board until
 * sign-in. Ranked by steps cleared (3 > 2 > 1), then total words written
 * without the vanished letters, then earliest completion.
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
                'WHERE v.vanish_date = ? AND v.locale = ? AND u.show_in_scoreboard = 1 ' +
                'GROUP BY v.user_id ' +
                'ORDER BY steps DESC, total_words DESC, finished_at ASC ' +
                'LIMIT ?'
        )
        .bind(day, locale, VANISH.boardSize)
        .all();
    return (res.results ?? []).map((row) => ({
        id: String(row.user_id),
        mine: Boolean(userId && String(row.user_id) === userId),
        name: String(row.name || row.username || 'writer'),
        steps: Number(row.steps),
        totalWords: Number(row.total_words)
    }));
}

/**
 * Move any anonymous Vanish entries belonging to `guestUserId` onto a real
 * member account once they sign in or sign up on the same browser. If the
 * member already cleared that (day, locale, step), keep the member's own row.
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
