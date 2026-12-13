// src/lib/server/basta.js
// Server flow for Basta, the paper game of categories played once a day, in
// the variants of its second wall. The day's letter comes from code; Gulliver's
// own sheet is written once a day for a language and a variant and kept until
// a round closes; each closed sheet is refereed by him and scored against a
// table: himself and the last players to close a round of that variant in
// that language. Supports signed-in members and anonymous guests alike
// (guests stay off the daily board until they sign in and claim it).
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').BastaEntryView} BastaEntryView */
/** @typedef {import('#lib/oulipo/types.js').BastaBoardRow} BastaBoardRow */
/** @typedef {import('#lib/oulipo/types.js').BastaRowView} BastaRowView */
/** @typedef {import('#lib/oulipo/basta-rules.js').Variant} Variant */

import { isLang } from '#lib/oulipo/engine.js';
import {
    BASTA,
    checkSheet,
    dailyLetter,
    forbiddenLetter,
    linesOf,
    namedVariant,
    scoreSheet,
    secondsOf,
    totalOf,
    wordKey
} from '#lib/oulipo/basta-rules.js';
import { getToday } from './day.js';
import { overAddressLimit } from './guest.js';
import { DuelError, parseJson } from './oulipo-duel.js';
import { gulliverPlays, refereeVerdicts } from './basta-gulliver.js';
import { SAPPHO_MODEL } from './sappho-persona.js';
import { oneWrites } from './once.js';

export const bastaDay = getToday;

/**
 * Read the day's row for a variant: its letter and Gulliver's sheet. Never runs AI.
 * @param {Db} db
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {Promise<Row | null>}
 */
export function readBastaDay(db, day, locale, variant = 'classico') {
    return db
        .prepare('SELECT * FROM basta_days WHERE basta_date = ? AND locale = ? AND variant = ?')
        .bind(day, locale, variant)
        .first();
}

/**
 * Keep of Gulliver's sheet what follows the variant's rule: each answer
 * cleaned, and empty where it is missing or the code can tell it does not
 * follow. Null when nothing is left.
 * @param {{ [line: string]: string } | null} sheet
 * @param {string} letter
 * @param {Variant} variant
 * @param {string} forbidden
 * @returns {{ [line: string]: string } | null}
 */
function tidySheet(sheet, letter, variant, forbidden) {
    if (!sheet) return null;
    /** @type {{ [line: string]: string }} */
    const kept = {};
    let filled = 0;
    for (const row of checkSheet(/** @type {Record<string, unknown>} */ (sheet), letter, variant.id, forbidden)) {
        // Two of his lines that are one word keep the first.
        const good = row.fault === 'repeated' ? '' : row.fault === '' ? row.word : '';
        if (good) filled++;
        kept[row.id] = good;
    }
    return filled > 0 ? kept : null;
}

/**
 * Have Gulliver write the sheet of `letter` in a variant. He writes it once;
 * if some of it does not follow the rule, he writes it once more, and the
 * better of the two is kept. What follows the variant's rule, cleaned; null
 * when nothing does. A call he does not answer is given up at once.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {string} letter
 * @param {Variant} one
 * @param {string} forbidden
 * @returns {Promise<{ [line: string]: string } | null>}
 */
export async function writeGulliverSheet(ai, locale, letter, one, forbidden) {
    /** @type {{ [line: string]: string } | null} */
    let sheet = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        let written;
        try {
            written = await gulliverPlays(ai, locale, letter, one.id, forbidden);
        } catch (error) {
            throw new DuelError(503, 'sheet_failed', error instanceof Error ? error.message : String(error));
        }
        const kept = tidySheet(written, letter, one, forbidden);
        if (kept && Object.values(kept).every(Boolean)) return kept;
        if (!sheet || (kept && Object.values(kept).filter(Boolean).length > Object.values(sheet).filter(Boolean).length)) {
            sheet = kept;
        }
    }
    return sheet;
}

/**
 * Read the day's sheet for `(day, locale, variant)`, or have Gulliver write it
 * once. Whoever asks first writes it and anyone who arrives meanwhile waits for
 * that writing instead of ordering another (once.js); the unique index would
 * settle a collision all the same.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {Promise<Row>}
 */
export async function ensureBastaDay(db, ai, day, locale, variant = 'classico') {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const one = namedVariant(variant);
    if (!one) throw new DuelError(400, 'bad_variant');
    const existing = await readBastaDay(db, day, locale, one.id);
    if (existing) return existing;
    if (!ai) throw new DuelError(503, 'no_engine');

    const letter = dailyLetter(day, locale, one.id);
    const forbidden = forbiddenLetter(day, locale, one.id);
    return oneWrites(db, `basta:${day}:${locale}:${one.id}`, {
        isDone: () => readBastaDay(db, day, locale, one.id),
        write: async () => {
            const sheet = await writeGulliverSheet(ai, locale, letter, one, forbidden);
            if (!sheet) throw new DuelError(503, 'sheet_failed', 'nothing in the sheet follows the rule');

            const id = crypto.randomUUID();
            try {
                await db
                    .prepare('INSERT INTO basta_days (id, locale, basta_date, letter, answers, model, variant) VALUES (?, ?, ?, ?, ?, ?, ?)')
                    .bind(id, locale, day, letter, JSON.stringify(sheet), SAPPHO_MODEL, one.id)
                    .run();
            } catch (error) {
                // Another writing got there first: the row that won is today's sheet.
                const winner = await readBastaDay(db, day, locale, one.id);
                if (winner) return winner;
                throw error;
            }

            const created = await readBastaDay(db, day, locale, one.id);
            if (!created) throw new DuelError(500, 'server_error');
            return created;
        }
    });
}

/**
 * A closed round as the player reads it: each answer with its verdict, what
 * Gulliver wrote on that line, how many others at the table wrote the same,
 * and its points.
 * @param {Row} entry
 * @param {Row | null} dayRow
 * @returns {BastaEntryView | null}
 */
function entryView(entry, dayRow) {
    const sheet = /** @type {Record<string, unknown>} */ (dayRow ? parseJson(dayRow.answers, {}) : {});
    const variant = namedVariant(entry.variant);
    if (!variant) return null;
    const rows = /** @type {any[]} */ (parseJson(entry.rows, [])).map((row) => ({
        id: String(row?.id ?? ''),
        word: String(row?.word ?? ''),
        fault: /** @type {BastaRowView['fault']} */ (String(row?.fault ?? 'blank')),
        valid: row?.valid === true,
        why: String(row?.why ?? ''),
        others: Number(row?.others ?? 0),
        points: Number(row?.points ?? 0),
        gulliver: String(sheet?.[row?.id] ?? '')
    }));
    return {
        id: String(entry.id),
        date: String(entry.basta_date),
        locale: /** @type {Lang} */ (entry.locale),
        variant: variant.id,
        letter: String(entry.letter),
        // The letter a round could not hold is read back from its day, where it was fixed.
        forbidden: forbiddenLetter(String(entry.basta_date), /** @type {Lang} */ (entry.locale), variant.id),
        seconds: Number(entry.seconds),
        score: Number(entry.score),
        rows,
        /** How many were at the table besides the player: Gulliver, always, and as many of the day's earlier players as there were. */
        table: Number(entry.table_size ?? BASTA.tableSize)
    };
}

/**
 * The round this player closed today in `locale` and `variant`, if any.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {Promise<BastaEntryView | null>}
 */
export async function readBastaEntry(db, userId, day, locale, variant = 'classico') {
    const entry = await db
        .prepare('SELECT * FROM basta_entries WHERE user_id = ? AND basta_date = ? AND locale = ? AND variant = ?')
        .bind(userId, day, locale, variant)
        .first();
    if (!entry) return null;
    const dayRow = await readBastaDay(db, day, locale, String(entry.variant ?? 'classico'));
    return entryView(entry, dayRow);
}

/**
 * Compact status for the cards: the score of today's round of one variant.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @param {string} [variant]
 * @returns {Promise<{ score: number } | null>}
 */
export async function bastaStatus(db, userId, day, locale, variant = 'classico') {
    const row = await db
        .prepare('SELECT score FROM basta_entries WHERE user_id = ? AND basta_date = ? AND locale = ? AND variant = ?')
        .bind(userId, day, locale, variant)
        .first();
    return row ? { score: Number(row.score) } : null;
}

/**
 * What this player closed today in `locale`, by variant: its score, or
 * nothing where the variant was not played. Read once for the whole wall.
 * @param {Db} db
 * @param {string | null | undefined} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<{ [variant: string]: { score: number } }>}
 */
export async function bastaDayStatus(db, userId, day, locale) {
    if (!userId) return {};
    try {
        const res = await db
            .prepare('SELECT variant, score FROM basta_entries WHERE user_id = ? AND basta_date = ? AND locale = ?')
            .bind(userId, day, locale)
            .all();
        /** @type {{ [variant: string]: { score: number } }} */
        const played = {};
        for (const row of /** @type {any[]} */ (res.results ?? [])) played[String(row.variant ?? 'classico')] = { score: Number(row.score) };
        return played;
    } catch (error) {
        console.error('[basta] day status failed:', error instanceof Error ? error.message : error);
        return {};
    }
}

/**
 * What the others at the table wrote, by line: the keys of the answers
 * Gulliver let pass in the last rounds of `variant` closed today in this
 * language, other than the player's own; and how many players that makes.
 * @param {Db} db
 * @param {string} day
 * @param {Lang} locale
 * @param {string} userId
 * @param {Variant} variant
 * @param {number} seats
 * @returns {Promise<{ table: { [line: string]: string[] }, players: number }>}
 */
async function tableOf(db, day, locale, userId, variant, seats) {
    const res = await db
        .prepare(
            'SELECT rows FROM basta_entries WHERE basta_date = ? AND locale = ? AND variant = ? AND user_id != ? ' +
                'ORDER BY created_at DESC, rowid DESC LIMIT ?'
        )
        .bind(day, locale, variant.id, userId, seats)
        .all();
    /** @type {{ [line: string]: string[] }} */
    const table = {};
    for (const { id } of linesOf(variant)) table[id] = [];
    const mates = res.results ?? [];
    for (const row of mates) {
        for (const line of /** @type {any[]} */ (parseJson(row.rows, []))) {
            if (line?.valid === true && line.key && Array.isArray(table[line.id])) table[line.id].push(String(line.key));
        }
    }
    return { table, players: mates.length };
}

/**
 * Close a round: read the sheet as code can, have Gulliver referee the rest,
 * score it against the table, and store it. Nothing is stored if his verdicts
 * do not come.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {{ userId: string, locale: Lang, day: string, variant?: string, answers: unknown, seconds?: unknown, anonymousIpHash?: string | null }} input
 * @returns {Promise<BastaEntryView>}
 */
export async function submitBasta(db, ai, { userId, locale, day, variant = 'classico', answers, seconds, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    const one = namedVariant(variant);
    if (!one) throw new DuelError(400, 'bad_variant');
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new DuelError(400, 'answers_missing');

    const existing = await readBastaEntry(db, userId, day, locale, one.id);
    if (existing) throw new DuelError(409, 'already_played');

    const letter = dailyLetter(day, locale, one.id);
    const forbidden = forbiddenLetter(day, locale, one.id);
    const rows = checkSheet(/** @type {Record<string, unknown>} */ (answers), letter, one.id, forbidden);
    const hopeful = rows.filter((row) => row.fault === '');

    if (!ai) throw new DuelError(503, 'no_engine');

    // Before anything is asked of the model: a guest's rounds are counted by their address.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, BASTA.anonDailyIpLimit))) {
        throw new DuelError(429, 'basta_limit');
    }

    const dayRow = await ensureBastaDay(db, ai, day, locale, one.id);

    /** @type {{ [key: string]: { ok: boolean, why: string } }} */
    const verdicts = {};
    if (hopeful.length > 0) {
        let given = null;
        try {
            given = await refereeVerdicts(
                ai,
                locale,
                letter,
                hopeful.map(({ id, word }) => ({ id, word })),
                one.id
            );
        } catch (error) {
            throw new DuelError(503, 'referee_failed', error instanceof Error ? error.message : String(error));
        }
        if (!given) throw new DuelError(503, 'referee_failed', 'no verdicts read');
        hopeful.forEach((row, i) => {
            const verdict = given?.[i];
            if (!verdict) throw new DuelError(503, 'referee_failed', `no verdict for ${row.id}`);
            verdicts[row.key] = { ok: verdict.ok === true, why: verdict.ok === true ? '' : verdict.why };
        });
    }

    // The table: Gulliver, and the last rounds of this variant closed today before this one.
    const { table, players } = await tableOf(db, day, locale, userId, one, BASTA.tableSize - 1);
    const sheet = /** @type {Record<string, unknown>} */ (parseJson(dayRow.answers, {}));
    for (const { id } of linesOf(one)) {
        const his = String(sheet?.[id] ?? '');
        if (his) table[id].push(wordKey(his));
    }

    const scored = scoreSheet(rows, verdicts, table);
    const score = totalOf(scored);
    const taken = Math.max(0, Math.min(secondsOf(one), Math.round(Number(seconds) || 0)));

    const id = crypto.randomUUID();
    try {
        await db
            .prepare(
                'INSERT INTO basta_entries (id, user_id, locale, basta_date, day_id, letter, seconds, score, rows, table_size, variant) ' +
                    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(id, userId, locale, day, String(dayRow.id), letter, taken, score, JSON.stringify(scored), 1 + players, one.id)
            .run();
    } catch (error) {
        // Two sends of one round: the entry that already landed is the round.
        const raced = await readBastaEntry(db, userId, day, locale, one.id);
        if (raced) return raced;
        throw error;
    }

    const saved = await readBastaEntry(db, userId, day, locale, one.id);
    if (!saved) throw new DuelError(500, 'server_error');
    return saved;
}

/**
 * Today's board for `(locale, variant)`, honoring `user.show_in_scoreboard`.
 * Guests (`anon:*`) have no row in `"user"` and stay off the board until they
 * sign in. Ranked by score, then by the round closed faster, then by the earliest.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null, variant?: string }} [options]
 * @returns {Promise<BastaBoardRow[]>}
 */
export async function getBastaBoard(db, locale, day, { userId = null, variant = 'classico' } = {}) {
    const one = namedVariant(variant);
    if (!one) return [];
    try {
        const res = await db
            .prepare(
                'SELECT e.user_id, e.score, e.seconds, u.username, u.name ' +
                    'FROM basta_entries e ' +
                    'JOIN "user" u ON u.id = e.user_id ' +
                    'WHERE e.basta_date = ? AND e.locale = ? AND e.variant = ? AND u.show_in_scoreboard = 1 ' +
                    'ORDER BY e.score DESC, e.seconds ASC, e.created_at ASC ' +
                    'LIMIT ?'
            )
            .bind(day, locale, one.id, BASTA.boardSize)
            .all();
        return (res.results ?? []).map((row) => ({
            id: String(row.user_id),
            mine: Boolean(userId && String(row.user_id) === userId),
            name: String(row.name || row.username || ''),
            score: Number(row.score),
            seconds: Number(row.seconds)
        }));
    } catch (error) {
        console.error('[basta] board failed:', error instanceof Error ? error.message : error);
        return [];
    }
}

/**
 * Move any anonymous Basta round belonging to `guestUserId` onto a real member
 * account once they sign in or sign up on the same browser. If the member
 * already closed that day's round of a variant, keep the member's own.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousBasta(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    const res = await db
        .prepare('SELECT id FROM basta_entries WHERE user_id = ?')
        .bind(guestUserId)
        .all();
    const rows = res.results ?? [];
    let claimed = 0;
    for (const row of rows) {
        try {
            const updated = await db
                .prepare('UPDATE basta_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberUserId, String(row.id), guestUserId)
                .run();
            if (updated.meta?.changes === 1) claimed++;
        } catch {
            await db.prepare('DELETE FROM basta_entries WHERE id = ? AND user_id = ?').bind(String(row.id), guestUserId).run();
        }
    }
    return claimed;
}
