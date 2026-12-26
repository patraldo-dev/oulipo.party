// src/lib/server/customs.js
// Server flow for the Aduana (Customs), a memory game: the day's text — a
// fable, a sonnet, the opening of a novel, a speech, the lead of an article —
// with five words changed, worked out from the date alone (customs-rules.js
// reads the bank): nothing is written the night before and nothing is asked of
// a model. The inspections made on it are kept in customs_rounds. While nobody
// has inspected, the page has the text and its words and nothing that says
// which five were changed. A member or an anonymous guest may take the hints
// of a text of the bank one at a time — the count is kept with the round, so
// the table and the line of sharing say honestly how many were taken — and
// inspects once; asked for twice, it is the same inspection.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').CustomsDayView} CustomsDayView */
/** @typedef {import('#lib/oulipo/types.js').CustomsSourceView} CustomsSourceView */
/** @typedef {import('#lib/oulipo/types.js').CustomsRoundView} CustomsRoundView */
/** @typedef {import('#lib/oulipo/types.js').CustomsMine} CustomsMine */
/** @typedef {import('#lib/oulipo/types.js').CustomsBoardRow} CustomsBoardRow */
/** @typedef {import('#lib/oulipo/types.js').CustomsFake} CustomsFake */

import { isLang } from '#lib/oulipo/engine.js';
import { CUSTOMS, countFound, judgeMarks, printLines, squaresOf } from '#lib/oulipo/customs-rules.js';
import { customsText, hintOf } from '#lib/oulipo/canon/deal.js';
import { getToday } from './day.js';
import { DuelError, parseJson } from './oulipo-duel.js';

export const customsDay = getToday;

/**
 * The day's text in a language, as the rules make it from the date.
 * @param {string} locale
 * @param {string} day
 */
export const dayText = (locale, day) => {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    return customsText(locale, day);
};

/**
 * What the page may see of the day before an inspection: the text with every
 * word a piece of one shape — what stands in a changed word's place, and the
 * word itself where nothing was changed, indistinguishable — the hints it may
 * give, and, for a lead of the encyclopedia, its credit. Never which five were
 * changed, nor what they said.
 * @param {string} locale
 * @param {string} day
 * @returns {CustomsDayView}
 */
export function customsDayView(locale, day) {
    const text = dayText(locale, day);
    return {
        date: day,
        locale: /** @type {Lang} */ (locale),
        register: text.register,
        flow: text.flow,
        lines: printLines(text, { every: true }),
        hints: text.register === 'text' ? CUSTOMS.hints : 0,
        credit: text.register === 'encyclopedia' ? { title: text.title, link: text.link } : null
    };
}

/**
 * Where the day's text comes from — shown once the inspection is made.
 * @param {string} locale
 * @param {string} day
 * @returns {CustomsSourceView}
 */
export function customsSourceView(locale, day) {
    const text = dayText(locale, day);
    return { register: text.register, kind: text.kind, title: text.title, author: text.author, anonymous: text.anonymous, year: text.year, century: text.century, link: text.link };
}

/**
 * An inspection as the player sees it once it is made.
 * @param {Row} row
 * @returns {CustomsRoundView}
 */
export function customsRoundView(row) {
    /** @type {CustomsFake[]} */
    const fakes = parseJson(row.words, []).map((/** @type {Omit<CustomsFake, 'found'>} */ one) => ({ ...one, found: false }));
    /** @type {string[]} */
    const marks = parseJson(row.marks, []);
    for (const one of fakes) one.found = marks.includes(one.k);
    return {
        id: String(row.id),
        date: String(row.customs_date),
        locale: /** @type {Lang} */ (row.locale),
        count: countFound(fakes),
        hints: Number(row.hints ?? 0),
        fakes,
        marks,
        wrong: marks.filter((k) => !fakes.some((one) => one.k === k)),
        squares: squaresOf(fakes)
    };
}

/**
 * The player's row of the day in `locale`, or null: the hints they took, and
 * their inspection once it is made.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<Row | null>}
 */
export const readCustomsRoundRow = (db, userId, day, locale) => db.prepare('SELECT * FROM customs_rounds WHERE user_id = ? AND customs_date = ? AND locale = ?').bind(userId, day, locale).first();

/**
 * What the player has of the day: how many hints they took, and their
 * inspection once it is made.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<CustomsMine>}
 */
export async function readCustomsRound(db, userId, day, locale) {
    const row = await readCustomsRoundRow(db, userId, day, locale);
    if (!row) return { hints: 0, round: null };
    return { hints: Number(row.hints ?? 0), round: Number(row.inspected) ? customsRoundView(row) : null };
}

/**
 * Compact status for the page of games: how many of the five the player's
 * inspection of the day found, once it is made.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<{ found: number } | null>}
 */
export async function customsStatus(db, userId, day, locale) {
    const row = await readCustomsRoundRow(db, userId, day, locale);
    return row && Number(row.inspected) ? { found: Number(row.found) } : null;
}

/**
 * The hints a player has taken of the day's text, in their order — what each says, for
 * the page holds neither the title nor the author before the inspection.
 * @param {string} locale
 * @param {string} day
 * @param {number} count
 * @returns {NonNullable<ReturnType<typeof hintOf>>[]}
 */
export function customsHints(locale, day, count) {
    const text = dayText(locale, day);
    /** @type {NonNullable<ReturnType<typeof hintOf>>[]} */
    const taken = [];
    for (let n = 1; n <= Math.min(CUSTOMS.hints, Math.max(0, Math.floor(count) || 0)); n++) {
        const hint = hintOf(text, n);
        if (hint) taken.push(hint);
    }
    return taken;
}

/**
 * Take a hint of the day's text: the first says what it is and when, the
 * second its title, the third who wrote it. Taken one at a time, in that
 * order, three at most, and only of a text of the bank — a lead of the
 * encyclopedia names its subject in its first sentence. The count is kept in
 * the player's row of the day, which is opened here if the inspection has not.
 * An inspection made already is given again, and no hint beside it.
 * @param {Db} db
 * @param {{ userId: string, locale: string, day: string, n: unknown }} asked
 * @returns {Promise<{ hints: number, hint: ReturnType<typeof hintOf>, round: CustomsRoundView | null }>}
 */
export async function takeCustomsHint(db, { userId, locale, day, n }) {
    const text = dayText(locale, day);
    const existing = await readCustomsRoundRow(db, userId, day, locale);
    if (existing && Number(existing.inspected)) return { hints: Number(existing.hints ?? 0), hint: null, round: customsRoundView(existing) };
    const taken = existing ? Number(existing.hints ?? 0) : 0;
    const number = typeof n === 'number' && Number.isInteger(n) ? n : Number(n);
    if (number !== taken + 1) throw new DuelError(400, 'bad_hint');
    const hint = hintOf(text, number);
    if (!hint) throw new DuelError(400, 'bad_hint');
    try {
        if (existing) {
            await db.prepare('UPDATE customs_rounds SET hints = ? WHERE id = ? AND user_id = ?').bind(number, String(existing.id), userId).run();
        } else {
            await db
                .prepare('INSERT INTO customs_rounds (id, user_id, locale, customs_date, text_id, hints, words, marks, found, inspected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(crypto.randomUUID(), userId, locale, day, text.id, number, '[]', '[]', 0, 0)
                .run();
        }
    } catch (error) {
        // Two hints asked at once: the row that got there first is the player's.
        const mine = await readCustomsRoundRow(db, userId, day, locale);
        if (mine) return readCustomsRound(db, userId, day, locale).then((one) => ({ ...one, hint: null }));
        throw error;
    }
    const saved = await readCustomsRoundRow(db, userId, day, locale);
    if (!saved) throw new DuelError(500, 'server_error');
    // A hint asked twice at the same moment counts once: what the row says is the truth.
    return { hints: Number(saved.hints ?? 0), hint: Number(saved.hints) === number ? hint : null, round: Number(saved.inspected) ? customsRoundView(saved) : null };
}

/**
 * Inspect the day's text: five of its words are marked, and how many of the
 * five changed words they are is kept, with the hints taken before. Nothing is
 * asked of a model. An inspection made already is given again, never another
 * beside it.
 * @param {Db} db
 * @param {{ userId: string, locale: string, day: string, marks: unknown }} inspection
 * @returns {Promise<CustomsRoundView>}
 */
export async function inspectCustoms(db, { userId, locale, day, marks }) {
    const text = dayText(locale, day);
    const existing = await readCustomsRoundRow(db, userId, day, locale);
    if (existing && Number(existing.inspected)) return customsRoundView(existing);

    const judged = judgeMarks(marks, printLines(text, { every: true }), text.swaps);
    if (!judged) throw new DuelError(400, 'bad_marks');
    const hints = existing ? Number(existing.hints ?? 0) : 0;
    const words = JSON.stringify(judged.fakes.map((one) => ({ k: one.k, word: one.word, with: one.with })));
    try {
        if (existing) {
            await db
                .prepare('UPDATE customs_rounds SET text_id = ?, words = ?, marks = ?, found = ?, inspected = 1 WHERE id = ? AND user_id = ? AND inspected = 0')
                .bind(text.id, words, JSON.stringify(judged.chosen), countFound(judged.fakes), String(existing.id), userId)
                .run();
        } else {
            await db
                .prepare('INSERT INTO customs_rounds (id, user_id, locale, customs_date, text_id, hints, words, marks, found, inspected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(crypto.randomUUID(), userId, locale, day, text.id, hints, words, JSON.stringify(judged.chosen), countFound(judged.fakes), 1)
                .run();
        }
    } catch (error) {
        // Two inspections at once: the one that got there first is the day's.
        const mine = await readCustomsRoundRow(db, userId, day, locale);
        if (mine && Number(mine.inspected)) return customsRoundView(mine);
        throw error;
    }
    const saved = await readCustomsRoundRow(db, userId, day, locale);
    if (!saved || !Number(saved.inspected)) throw new DuelError(500, 'server_error');
    return customsRoundView(saved);
}

/**
 * Today's table for `locale`, honoring `user.show_in_scoreboard`, from the
 * day's inspections alone. Guests (`anon:*`) have no row in `"user"` and stay
 * off the table until sign-in. The most found first; among those who found
 * alike, whoever took fewer hints; those who came out alike share a place, and
 * no time divides them.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null }} [opts]
 * @returns {Promise<CustomsBoardRow[]>}
 */
export async function getCustomsBoard(db, locale, day, { userId = null } = {}) {
    const res = await db
        .prepare(
            'SELECT r.user_id, u.username, u.name, r.found, r.hints FROM customs_rounds r ' +
                'JOIN "user" u ON u.id = r.user_id ' +
                'WHERE r.customs_date = ? AND r.locale = ? AND r.inspected = 1 AND u.show_in_scoreboard = 1'
        )
        .bind(day, locale)
        .all();
    /** @type {(Omit<CustomsBoardRow, 'place'> & { place: number })[]} */
    const rows = (res.results ?? []).map((row) => ({
        id: String(row.user_id),
        mine: Boolean(userId && String(row.user_id) === userId),
        name: String(row.name || row.username || 'writer'),
        found: Number(row.found),
        hints: Number(row.hints ?? 0),
        place: 0
    }));
    rows.sort((a, b) => b.found - a.found || a.hints - b.hints || a.name.localeCompare(b.name, locale));
    rows.forEach((row, at) => {
        const before = rows[at - 1];
        row.place = at === 0 || row.found < before.found || row.hints > before.hints ? at + 1 : before.place;
    });
    // As many as the table holds — and never one of a tie without the rest of it.
    const kept = rows.slice(0, CUSTOMS.boardSize);
    const edge = kept[kept.length - 1];
    if (edge) {
        for (const row of rows.slice(CUSTOMS.boardSize)) {
            if (row.found !== edge.found || row.hints !== edge.hints) break;
            kept.push(row);
        }
    }
    return kept;
}

/**
 * Move the rounds a guest made onto their account once they sign up or sign in
 * on the same browser. A round the account already has — the same day and
 * language — stays the account's, and the guest's goes.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousCustoms(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    // What the account holds already, read before anything moves: a round moved a moment ago is not the account's own.
    const { results: mine } = await db.prepare('SELECT DISTINCT customs_date, locale FROM customs_rounds WHERE user_id = ?').bind(memberUserId).all();
    const held = new Set((mine ?? []).map((row) => `${row.customs_date}|${row.locale}`));
    const res = await db.prepare('SELECT id, customs_date, locale FROM customs_rounds WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        const date = String(row.customs_date);
        const language = String(row.locale);
        if (held.has(`${date}|${language}`)) {
            await db.prepare('DELETE FROM customs_rounds WHERE user_id = ? AND customs_date = ? AND locale = ?').bind(guestUserId, date, language).run();
            continue;
        }
        const updated = await db.prepare('UPDATE customs_rounds SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberUserId, String(row.id), guestUserId).run();
        if (updated.meta?.changes === 1) claimed++;
    }
    return claimed;
}
