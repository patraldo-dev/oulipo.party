// src/lib/server/miroir.js
// Server flow for Miroir: a pool of ten lines for each of the day's three
// mirrors, written once a day for a language — the lines held to the mirror's
// rule by the code, asked of the language's table of words where a line could
// keep the rule by losing its letters — and a poem made of six of them in the
// order a player chooses, sent purely in code (zero AI calls). A day holds
// one poem in each mirror; after it a player may make others
// (prepareMiroirReplay), kept and counting for nothing. Signed-in members and
// anonymous guests alike (guests' poems go when their day is old and come to
// their account on sign-in).
//
// The pool comes to a page in the order it is shown in, and nothing else: the
// order its lines were kept in is not sent, for Gulliver's poem is the first
// six of it, and it is not seen before the player's poem is sent. A poem is
// kept with the place each of its lines had in the pool as shown, and its lines.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').MiroirEntryView} MiroirEntryView */
/** @typedef {import('#lib/oulipo/types.js').MiroirPoolView} MiroirPoolView */
/** @typedef {import('#lib/oulipo/types.js').MiroirPoemView} MiroirPoemView */
/** @typedef {import('./word-tables.js').Assets} Assets */

import { isLang } from '#lib/oulipo/engine.js';
import { MIROIR, MIRRORS, checkOrder, isMirror, miroirSubject, miroirTerms, shownOrder, validatePool } from '#lib/oulipo/miroir-rules.js';
import { unknownWords } from '#lib/words.js';
import { getToday } from './day.js';
import { overAddressLimit } from './guest.js';
import { hisPoem, writeLines } from './miroir-gulliver.js';
import { DuelError } from './oulipo-duel.js';
import { oneWrites } from './once.js';
import { wordTableFor } from './word-tables.js';

export const miroirDay = getToday;

/** The day's poem is the first; another is told by its number, from 2. */
const DAYS_OWN = 1;

/** What a player may keep, of the two poems: their own or Gulliver's. @type {Set<string>} */
const KEEPS = new Set(['mine', 'gulliver']);

/** The mirrors in their order, from the lightest to the hardest. @type {Map<string, number>} */
const ORDER = new Map(MIRRORS.map((one, index) => [one.id, index]));

/**
 * A column's JSON, as it was kept.
 * @template T
 * @param {unknown} raw
 * @param {T} fallback
 * @returns {T}
 */
const read = (raw, fallback) => {
    try {
        return /** @type {T} */ (JSON.parse(String(raw))) ?? fallback;
    } catch {
        return fallback;
    }
};

/**
 * A pool row's parts, read: the day's terms, the lines in the order they were
 * kept, and the order they are shown in.
 * @param {Row} row
 */
const parts = (row) => ({
    terms: read(row.terms, /** @type {{ first?: string, forbidden?: string }} */ ({})),
    lines: /** @type {string[]} */ (read(row.lines, [])),
    shown: /** @type {number[]} */ (read(row.shown, []))
});

/**
 * A pool as a page may have it before any poem is sent: its lines in the
 * order they are shown in, the day's terms, and its subject.
 * @param {Row} row
 * @returns {MiroirPoolView}
 */
export function poolView(row) {
    const { terms, lines, shown } = parts(row);
    return {
        mirror: String(row.mirror),
        terms: { first: String(terms.first ?? ''), forbidden: String(terms.forbidden ?? '') },
        subject: String(row.subject ?? ''),
        lines: shown.map((/** @type {number} */ place) => String(lines[place] ?? ''))
    };
}

/**
 * Gulliver's poem of a pool: its first six lines as he kept them, with the
 * place each had in the pool as shown, counted from one.
 * @param {Row} row
 * @returns {MiroirPoemView}
 */
export function gulliversPoem(row) {
    const { lines, shown } = parts(row);
    const his = hisPoem(lines);
    return { poem: his.map((place) => String(lines[place] ?? '')), order: his.map((place) => shown.indexOf(place) + 1) };
}

/**
 * A poem a player sent, as they read it.
 * @param {Row} row
 * @returns {MiroirEntryView}
 */
function entryView(row) {
    return {
        id: String(row.id),
        date: String(row.miroir_date),
        locale: /** @type {Lang} */ (row.locale),
        mirror: String(row.mirror),
        replay: Number(row.replay ?? DAYS_OWN),
        poem: /** @type {string[]} */ (read(row.poem, [])),
        order: /** @type {number[]} */ (read(row.places, [])).map((/** @type {number} */ place) => Number(place) + 1),
        choice: /** @type {'' | 'mine' | 'gulliver'} */ (row.choice ?? '')
    };
}

/**
 * The day's pool of a mirror in a language, or null when it is not written.
 * @param {Db} db
 * @param {string} day
 * @param {string} locale
 * @param {string} mirror
 * @returns {Promise<Row | null>}
 */
export const readMiroirPool = (db, day, locale, mirror) =>
    db.prepare('SELECT * FROM miroir_pools WHERE miroir_date = ? AND locale = ? AND mirror = ?').bind(day, locale, mirror).first();

/**
 * The day's pools in a language, by the mirrors' ids.
 * @param {Db} db
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<Record<string, Row>>}
 */
export async function readMiroirPools(db, day, locale) {
    const res = await db.prepare('SELECT * FROM miroir_pools WHERE miroir_date = ? AND locale = ?').bind(day, locale).all();
    /** @type {Record<string, Row>} */
    const pools = {};
    for (const row of res.results ?? []) pools[String(row.mirror)] = row;
    return pools;
}

/**
 * Read the day's pool of a mirror, or have Gulliver write it once. Whoever
 * asks first writes it and anyone who arrives meanwhile waits for that
 * writing instead of ordering another (once.js); the unique index would
 * settle a collision all the same. A letter left out takes the model that
 * thinks a minute and may be asked three times, so the wait for it is long.
 * @param {Db} db
 * @param {Engine | null | undefined} ai
 * @param {string} day
 * @param {Lang} locale
 * @param {string} mirror
 * @param {Assets} [assets] The Worker's own assets, for the language's table of words.
 * @returns {Promise<Row>}
 */
export async function ensureMiroirPool(db, ai, day, locale, mirror, assets = undefined) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isMirror(mirror)) throw new DuelError(400, 'bad_mirror');
    const existing = await readMiroirPool(db, day, locale, mirror);
    if (existing) return existing;
    if (!ai) throw new DuelError(503, 'no_engine');

    const terms = miroirTerms(day, locale);
    return oneWrites(db, `miroir:${day}:${locale}:${mirror}`, {
        isDone: () => readMiroirPool(db, day, locale, mirror),
        ...(mirror === 'lipogram' ? { patienceMs: 200000 } : {}),
        write: async () => {
            // Only ●●● No letter reads the dictionary: the other two mirrors never ask it of the Worker's assets.
            const table = mirror === 'lipogram' ? await wordTableFor(locale, assets) : null;
            const unknownOf = table ? (/** @type {string} */ text) => unknownWords(table, text, { lang: locale }) : null;
            const written = await writeLines(ai, locale, mirror, terms, miroirSubject(day, locale, mirror), unknownOf);
            const verdict = validatePool(written.lines, mirror, terms, unknownOf);
            if (!verdict.ok) throw new DuelError(503, 'pool_failed', `${verdict.reason}: ${written.lines.length} lines that hold the rule`);

            const id = crypto.randomUUID();
            try {
                await db
                    .prepare('INSERT INTO miroir_pools (id, locale, miroir_date, mirror, terms, subject, lines, shown, model, reserved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    .bind(
                        id,
                        locale,
                        day,
                        mirror,
                        JSON.stringify(terms),
                        miroirSubject(day, locale, mirror),
                        JSON.stringify(written.lines),
                        JSON.stringify(shownOrder(day, locale, mirror)),
                        written.model,
                        written.reserved
                    )
                    .run();
            } catch (error) {
                // Another writing got there first: the row that won is the day's pool.
                const winner = await readMiroirPool(db, day, locale, mirror);
                if (winner) return winner;
                throw error;
            }

            const created = await readMiroirPool(db, day, locale, mirror);
            if (!created) throw new DuelError(500, 'server_error');
            return created;
        }
    });
}

/**
 * A player's poems of the day in `locale`: the one that counts in each
 * mirror, the mirrors in their order. Those made again are kept apart.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<MiroirEntryView[]>}
 */
export async function readMiroirEntries(db, userId, day, locale) {
    const res = await db.prepare('SELECT * FROM miroir_entries WHERE user_id = ? AND miroir_date = ? AND locale = ? AND replay = ?').bind(userId, day, locale, DAYS_OWN).all();
    return (res.results ?? [])
        .sort((a, b) => (ORDER.get(String(a.mirror)) ?? MIRRORS.length) - (ORDER.get(String(b.mirror)) ?? MIRRORS.length))
        .map((row) => entryView(row));
}

/**
 * Compact status for the front-page card: the mirrors whose day's poem the
 * player has sent, of the three a day holds.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<{ played: number, total: number } | null>}
 */
export async function miroirStatus(db, userId, day, locale) {
    const row = await db
        .prepare('SELECT COUNT(*) AS played FROM miroir_entries WHERE user_id = ? AND miroir_date = ? AND locale = ? AND replay = ?')
        .bind(userId, day, locale, DAYS_OWN)
        .first();
    const played = Number(row?.played ?? 0);
    return played > 0 ? { played, total: MIRRORS.length } : null;
}

/**
 * The poems a player sent today in `locale`, the day's and those made again.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<Row[]>}
 */
async function readRows(db, userId, day, locale) {
    const res = await db.prepare('SELECT * FROM miroir_entries WHERE user_id = ? AND miroir_date = ? AND locale = ?').bind(userId, day, locale).all();
    return res.results ?? [];
}

/**
 * Check a poem and keep it, the day's or one made again: six places of the
 * pool as it is shown, each taken once.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, mirror: string, replay: number, order: unknown, pool: Row | undefined, anonymousIpHash?: string | null }} poem
 * @returns {Promise<MiroirEntryView>}
 */
async function keepPoem(db, { userId, locale, day, mirror, replay, order, pool, anonymousIpHash = null }) {
    if (!pool) throw new DuelError(503, 'pool_missing');
    const { lines, shown } = parts(pool);
    const places = Array.isArray(order) ? order.map(Number) : [];
    if (!checkOrder(places)) throw new DuelError(400, 'bad_order');
    const poem = places.map((place) => String(lines[shown[place]] ?? ''));

    // A guest's address may send so many poems a day; only what is stored counts, for a refusal costs nothing.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, MIROIR.anonDailyIpLimit))) {
        throw new DuelError(429, 'miroir_limit');
    }

    const id = crypto.randomUUID();
    try {
        await db
            .prepare('INSERT INTO miroir_entries (id, user_id, locale, miroir_date, mirror, replay, places, poem) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(id, userId, locale, day, mirror, replay, JSON.stringify(places), JSON.stringify(poem))
            .run();
    } catch {
        // Two sends of one poem: the one that got there first is the poem.
        throw new DuelError(409, 'already_submitted');
    }

    const saved = await db.prepare('SELECT * FROM miroir_entries WHERE id = ?').bind(id).first();
    if (!saved) throw new DuelError(500, 'server_error');
    return entryView(saved);
}

/**
 * Validate and store the day's poem of a mirror. One a day in each mirror,
 * and the one that counts. Gulliver's poem comes back with it, for it is
 * not seen before.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, mirror: unknown, order: unknown, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ entry: MiroirEntryView, gulliver: MiroirPoemView, days: MiroirEntryView[] }>}
 */
export async function submitMiroir(db, { userId, locale, day, mirror, order, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isMirror(mirror)) throw new DuelError(400, 'bad_mirror');
    const language = /** @type {Lang} */ (locale);
    const one = /** @type {string} */ (mirror);
    if ((await readMiroirEntries(db, userId, day, language)).some((entry) => entry.mirror === one)) {
        throw new DuelError(409, 'already_submitted');
    }
    const pools = await readMiroirPools(db, day, language);
    const entry = await keepPoem(db, { userId, locale: language, day, mirror: one, replay: DAYS_OWN, order, pool: pools[one], anonymousIpHash });
    if (!pools[one]) throw new DuelError(500, 'server_error');
    return { entry, gulliver: gulliversPoem(pools[one]), days: await readMiroirEntries(db, userId, day, language) };
}

// ── Poems made again ─────────────────────────────────────────────────

/**
 * Open another poem in a mirror for a player whose day's poem there is sent.
 * It is told by its number in the day, and nothing is written until it is:
 * asked for twice, the number is the same. Kept, and counting nothing.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, mirror: unknown, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ mirror: string, replay: number }>}
 */
export async function prepareMiroirReplay(db, { userId, locale, day, mirror, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isMirror(mirror)) throw new DuelError(400, 'bad_mirror');
    const language = /** @type {Lang} */ (locale);
    const one = /** @type {string} */ (mirror);
    // Another poem comes after the day's.
    if (!(await readMiroirEntries(db, userId, day, language)).some((entry) => entry.mirror === one)) throw new DuelError(409, 'first_poem_first');

    const mine = (await readRows(db, userId, day, language)).filter((row) => String(row.mirror) === one && Number(row.replay ?? DAYS_OWN) > DAYS_OWN);
    const replay = (mine.length ? Math.max(...mine.map((row) => Number(row.replay))) : DAYS_OWN) + 1;
    if (replay > MIROIR.replaysPerDay + 1) throw new DuelError(429, 'again_limit');
    // A player's day is thirty in a mirror; an address's is far more, for players behind one address are many.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, MIROIR.replaysPerAddress))) {
        throw new DuelError(429, 'again_limit');
    }
    return { mirror: one, replay };
}

/**
 * Store a poem made again, told by its number in the day. Judged in code as
 * the day's poem is; kept apart from it, and counting nothing. Only the poem
 * that may be made now takes one.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, mirror: unknown, replay: unknown, order: unknown }} input
 * @returns {Promise<{ entry: MiroirEntryView, gulliver: MiroirPoemView, days: MiroirEntryView[] }>}
 */
export async function submitMiroirReplay(db, { userId, locale, day, mirror, replay, order }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isMirror(mirror)) throw new DuelError(400, 'bad_mirror');
    const language = /** @type {Lang} */ (locale);
    const one = /** @type {string} */ (mirror);
    const no = Number(replay);
    if (!Number.isInteger(no) || no <= DAYS_OWN || no > MIROIR.replaysPerDay + 1) throw new DuelError(409, 'no_poem');
    if (!(await readMiroirEntries(db, userId, day, language)).some((entry) => entry.mirror === one)) throw new DuelError(409, 'first_poem_first');

    // The poem asked for is the one to make now, or one just made (it stays the player's).
    const mine = (await readRows(db, userId, day, language)).filter((row) => String(row.mirror) === one);
    const top = Math.max(DAYS_OWN, ...mine.map((row) => Number(row.replay ?? DAYS_OWN)));
    if (no > top + 1) throw new DuelError(409, 'no_poem');
    const pools = await readMiroirPools(db, day, language);
    const entry = await keepPoem(db, { userId, locale: language, day, mirror: one, replay: no, order, pool: pools[one] });
    if (!pools[one]) throw new DuelError(500, 'server_error');
    return { entry, gulliver: gulliversPoem(pools[one]), days: await readMiroirEntries(db, userId, day, language) };
}

/**
 * Keep one of the two poems of a mirror as the player's choice: their own or
 * Gulliver's. It may be changed until the day is over.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, mirror: unknown, replay?: unknown, choice: unknown }} input
 * @returns {Promise<MiroirEntryView>}
 */
export async function keepMiroir(db, { userId, locale, day, mirror, replay, choice }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isMirror(mirror)) throw new DuelError(400, 'bad_mirror');
    const keep = String(choice ?? '');
    if (!KEEPS.has(keep)) throw new DuelError(400, 'bad_choice');
    const no = Number(replay) || DAYS_OWN;
    if (!Number.isInteger(no) || no < DAYS_OWN || no > MIROIR.replaysPerDay + 1) throw new DuelError(409, 'no_poem');

    const updated = await db
        .prepare('UPDATE miroir_entries SET choice = ?, updated_at = datetime(\'now\') WHERE user_id = ? AND miroir_date = ? AND locale = ? AND mirror = ? AND replay = ?')
        .bind(keep, userId, day, locale, mirror, no)
        .run();
    if (Number(updated.meta?.changes) !== 1) throw new DuelError(409, 'no_poem');
    const saved = await db
        .prepare('SELECT * FROM miroir_entries WHERE user_id = ? AND miroir_date = ? AND locale = ? AND mirror = ? AND replay = ?')
        .bind(userId, day, locale, mirror, no)
        .first();
    if (!saved) throw new DuelError(500, 'server_error');
    return entryView(saved);
}

/**
 * Move the poems a guest made onto their account once they sign up or sign
 * in on the same browser. A poem the account already has — the same day,
 * language, mirror and number — stays the account's, and the guest's goes.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousMiroir(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    // What the account holds already, read before anything moves: a poem moved a moment ago is not the account's own.
    const { results: mine } = await db.prepare('SELECT DISTINCT miroir_date, locale, mirror, replay FROM miroir_entries WHERE user_id = ?').bind(memberUserId).all();
    const held = new Set((mine ?? []).map((row) => `${row.miroir_date}|${row.locale}|${row.mirror}|${Number(row.replay ?? DAYS_OWN)}`));
    const res = await db.prepare('SELECT id, miroir_date, locale, mirror, replay FROM miroir_entries WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        const date = String(row.miroir_date);
        const language = String(row.locale);
        const mirror = String(row.mirror);
        const replay = Number(row.replay ?? DAYS_OWN);
        if (held.has(`${date}|${language}|${mirror}|${replay}`)) {
            await db.prepare('DELETE FROM miroir_entries WHERE user_id = ? AND miroir_date = ? AND locale = ? AND mirror = ? AND replay = ?').bind(guestUserId, date, language, mirror, replay).run();
            continue;
        }
        const updated = await db.prepare('UPDATE miroir_entries SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberUserId, String(row.id), guestUserId).run();
        if (updated.meta?.changes === 1) claimed++;
    }
    return claimed;
}
