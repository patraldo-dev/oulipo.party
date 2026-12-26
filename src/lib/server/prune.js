// src/lib/server/prune.js
// What each day's warming throws away (src/lib/server/warm.js): the clocks of rounds
// two days over; the day's counters — of an address's tries, of wrong codes —
// thirty days over; a day's pools of Miroir and the phrases of Ruleta, thirty
// days over; and the solo
// prose a visitor played without an account and never brought to one, thirty
// days over (the cookie that kept it lasts
// seven). Never touched: the rooms of Sneakle, Siege and Basta and their
// history, anything of a member's, and Gulliver's pages, prompts and drafts.
// Each statement is tried apart: one that cannot run does not keep the
// others, and nothing here is worth a page's failing for.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */

import { ANON_PREFIX } from './guest.js';

export const PRUNE = Object.freeze({
    /** Days past a clock's end before it goes. */
    clockDays: 2,
    /** Days past a day's counters, and a guest's unclaimed play, before they go. */
    guestDays: 30
});

const DAY_MS = 86_400_000;
/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The site's day, `days` before a moment, on Mexico City's calendar — as
 * the games write their days.
 * @param {number} now
 * @param {number} days
 * @returns {string}
 */
function dayBefore(now, days) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
        new Date(now - days * DAY_MS)
    );
    /** @type {Record<string, string>} */
    const by = {};
    for (const part of parts) if (part.type !== 'literal') by[part.type] = part.value;
    return `${by.year}-${by.month}-${by.day}`;
}

/** One thing that goes, and when: said by a count, or done by a delete, with the same holes filled. @typedef {{ name: string, group: 'clocks' | 'counters' | 'guests', count: string, drop: string, with: unknown[] }} Sweeping */

/**
 * Everything the day's cleaning may throw away, with what tells each row
 * stale: a moment for the clocks (kept in milliseconds), a day for the rest.
 * @param {number} now
 * @returns {Sweeping[]}
 */
function sweepings(now) {
    const oldDay = dayBefore(now, PRUNE.guestDays);
    const guests = `${ANON_PREFIX}%`;
    /** A day's counter — of an address's tries, of wrong codes — by its day, whoever's it was. @param {string} table @param {string} column */
    const ofTheCounter = (table, column) => ({
        name: table,
        group: /** @type {'counters'} */ ('counters'),
        count: `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} < ?`,
        drop: `DELETE FROM ${table} WHERE ${column} < ?`,
        with: [oldDay]
    });
    /** A guest's rows of a table keyed by their day. @param {string} table @param {string} column */
    const ofTheDay = (table, column) => ({
        name: table,
        group: /** @type {'guests'} */ ('guests'),
        count: `SELECT COUNT(*) AS n FROM ${table} WHERE user_id LIKE ? AND ${column} < ?`,
        drop: `DELETE FROM ${table} WHERE user_id LIKE ? AND ${column} < ?`,
        with: [guests, oldDay]
    });
    return [
        {
            name: 'writing_clocks',
            group: 'clocks',
            count: 'SELECT COUNT(*) AS n FROM writing_clocks WHERE ends_at < ?',
            drop: 'DELETE FROM writing_clocks WHERE ends_at < ?',
            with: [now - PRUNE.clockDays * DAY_MS]
        },
        ofTheCounter('smuggle_guest_limits', 'limit_date'),
        ofTheCounter('vanish_guest_limits', 'limit_date'),
        ofTheCounter('siege_join_misses', 'miss_date'),
        // A day's pools of Miroir are nobody's play: they go with the month, for nothing is made from an old pool and every poem keeps its own lines.
        {
            name: 'miroir_pools',
            group: /** @type {'counters'} */ ('counters'),
            count: 'SELECT COUNT(*) AS n FROM miroir_pools WHERE miroir_date < ?',
            drop: 'DELETE FROM miroir_pools WHERE miroir_date < ?',
            with: [oldDay]
        },
        // The phrases of Ruleta are nobody's play either: every round keeps its own.
        {
            name: 'ruleta_days',
            group: /** @type {'counters'} */ ('counters'),
            count: 'SELECT COUNT(*) AS n FROM ruleta_days WHERE ruleta_date < ?',
            drop: 'DELETE FROM ruleta_days WHERE ruleta_date < ?',
            with: [oldDay]
        },
        ofTheDay('smuggle_entries', 'smuggle_date'),
        ofTheDay('smuggle_replays', 'smuggle_date'),
        ofTheDay('vanish_entries', 'vanish_date'),
        ofTheDay('vanish_replays', 'vanish_date'),
        ofTheDay('basta_entries', 'basta_date'),
        ofTheDay('basta_replays', 'basta_date'),
        ofTheDay('snowball_entries', 'snowball_date'),
        ofTheDay('miroir_entries', 'miroir_date'),
        ofTheDay('ruleta_rounds', 'ruleta_date'),
        ofTheDay('customs_rounds', 'customs_date'),
        // The Duel: what hangs off a round goes before the round does.
        ofTheDay('duel_ledger', 'duel_date'),
        ofTheDay('duel_wagers', 'duel_date'),
        ofTheDay('oulipo_duel_rounds', 'duel_date'),
        // A purse has no day of its own: it is as old as the last time it was touched.
        {
            name: 'duel_purse',
            group: 'guests',
            count: 'SELECT COUNT(*) AS n FROM duel_purse WHERE user_id LIKE ? AND datetime(updated_at) < datetime(?)',
            drop: 'DELETE FROM duel_purse WHERE user_id LIKE ? AND datetime(updated_at) < datetime(?)',
            with: [guests, new Date(now - PRUNE.guestDays * DAY_MS).toISOString()]
        }
    ];
}

/** What a cleaning came to, by group and by table. @typedef {{ clocks: number, counters: number, guests: number, tables: Record<string, number> }} Swept */

/**
 * Run the day's cleaning, and say what it threw away. `count` only asks;
 * `prune` deletes.
 * @param {Db} db
 * @param {number} now
 * @param {boolean} count
 * @returns {Promise<Swept>}
 */
async function sweep(db, now, count) {
    /** @type {Swept} */
    const out = { clocks: 0, counters: 0, guests: 0, tables: {} };
    for (const one of sweepings(now)) {
        try {
            if (count) {
                out.tables[one.name] = Number((await db.prepare(one.count).bind(...one.with).first())?.n ?? 0);
            } else {
                out.tables[one.name] = Number((await db.prepare(one.drop).bind(...one.with).run())?.meta?.changes ?? 0);
            }
            out[one.group] += out.tables[one.name];
        } catch (error) {
            // Nothing here is worth a page's failing for: the row is left for another day.
            out.tables[one.name] = 0;
            console.warn(`[prune] ${one.name} was not ${count ? 'counted' : 'swept'}:`, reason(error));
        }
    }
    return out;
}

/**
 * What the day's cleaning would throw away, table by table, touched by
 * nobody. Asked of a live database before anything is deployed.
 * @param {Db} db
 * @param {number} [now]
 * @returns {Promise<Swept>}
 */
export const countStale = (db, now = Date.now()) => sweep(db, now, true);

/**
 * The day's cleaning. Called by the warming of each day, after the pages are
 * written.
 * @param {Db} db
 * @param {number} [now]
 * @returns {Promise<Swept>}
 */
export const prune = (db, now = Date.now()) => sweep(db, now, false);
