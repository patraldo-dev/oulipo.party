// src/lib/server/snowball.js
// Server flow for Snowball: a daily snowball in three forms — one more word a
// line, one more letter a line, one word a line — checked purely in code (zero
// AI calls). A day holds one ball in each form: it earns its medals at 5, 7
// and 10 lines clean, and may roll on to fourteen. Signed-in members and
// anonymous guests alike (guests stay off the day's boards until they sign in
// and claim their balls).
//
// A ball may be written under the clock (src/lib/server/clock.js). The server
// keeps the clock and reads it whatever a page says: a ball is under the
// clock when a clock is open for it. Until the clock runs out the rules are
// the game's; when it does, the ball is taken as it stands, with the medals
// of the lines it rolled clean.
//
// While few people play, a player whose day's ball is sent may roll another
// in that form (prepareSnowballReplay): kept with its number, never among the
// day's balls, so the board, the card and the copied line count the first
// alone.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').SnowballEntryView} SnowballEntryView */
/** @typedef {import('#lib/oulipo/types.js').SnowballBoardRow} SnowballBoardRow */
/** @typedef {import('./word-tables.js').Assets} Assets */

import { isLang } from '#lib/oulipo/engine.js';
import { FORMS, SNOWBALL, checkSnowball, isForm, wordsOf } from '#lib/oulipo/snowball-rules.js';
import { getToday } from './day.js';
import { DuelError } from './oulipo-duel.js';
import { clockMarks, closeClock, readClock } from './clock.js';
import { overAddressLimit } from './guest.js';
import { wordTableFor } from './word-tables.js';

export const snowballDay = getToday;

/**
 * The round a Snowball clock belongs to: a ball of one form of the day, in
 * one language — the day's by its number 1, another by its own.
 * @param {string} day @param {Lang} locale @param {string} form @param {number} replay
 */
export const snowballClockKey = (day, locale, form, replay = 1) =>
    replay <= 1 ? `${day}:${locale}:${form}` : `${day}:${locale}:${form}:again:${replay}`;

/** The forms in their order, from the lightest to the hardest. */
/** @type {Map<string, number>} */
const ORDER = new Map(FORMS.map((one, index) => [/** @type {string} */ (one.id), index]));
/** The day's ball is the first; another is told by its number, from 2. */
const DAYS_OWN = 1;

/** @param {Row} row @returns {SnowballEntryView} */
function entryView(row) {
    return {
        id: String(row.id),
        date: String(row.snowball_date),
        locale: /** @type {Lang} */ (row.locale),
        form: String(row.form),
        replay: Number(row.replay ?? DAYS_OWN),
        story: String(row.story),
        lineCount: Number(row.line_count),
        reached: Number(row.reached),
        medals: Number(row.medals),
        wordCount: Number(row.word_count),
        letterCount: Number(row.letter_count),
        slips: Number(row.slips ?? 0),
        /** The minutes this ball was given under the clock, and the seconds of writing it took; null without the clock. */
        timedMinutes: row.timed_minutes == null ? null : Number(row.timed_minutes),
        clockSeconds: row.clock_seconds == null ? null : Number(row.clock_seconds)
    };
}

/**
 * Every ball this player has sent today in `locale`: the forms in their
 * order, and in each the day's ball first, then those rolled again.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {string} locale
 * @returns {Promise<Row[]>}
 */
async function readRows(db, userId, day, locale) {
    const res = await db
        .prepare('SELECT * FROM snowball_entries WHERE user_id = ? AND snowball_date = ? AND locale = ?')
        .bind(userId, day, locale)
        .all();
    return (res.results ?? []).sort(
        (a, b) => (ORDER.get(String(a.form)) ?? FORMS.length) - (ORDER.get(String(b.form)) ?? FORMS.length) || Number(a.replay ?? 1) - Number(b.replay ?? 1)
    );
}

/**
 * The player's balls of the day in `locale`, the forms in their order: the
 * one that counts in each, never one rolled again.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<SnowballEntryView[]>}
 */
export async function readSnowballEntries(db, userId, day, locale) {
    const rows = await readRows(db, userId, day, locale);
    return rows.filter((row) => Number(row.replay ?? DAYS_OWN) === DAYS_OWN).map(entryView);
}

/**
 * Compact status for the front-page card: the medals the player's balls of
 * the day have earned in `locale`, of the nine a day holds.
 * @param {Db} db
 * @param {string} userId
 * @param {string} day
 * @param {Lang} locale
 * @returns {Promise<{ medals: number, total: number } | null>}
 */
export async function snowballStatus(db, userId, day, locale) {
    const row = await db
        .prepare('SELECT COALESCE(SUM(medals), 0) AS medals FROM snowball_entries WHERE user_id = ? AND snowball_date = ? AND locale = ? AND replay = ?')
        .bind(userId, day, locale, DAYS_OWN)
        .first();
    const medals = Number(row?.medals ?? 0);
    return medals > 0 ? { medals, total: SNOWBALL.medals.length * FORMS.length } : null;
}

/**
 * The balls a player rolled again today in one form, in their order.
 * @param {Db} db @param {string} userId @param {string} day @param {string} locale @param {string} form
 * @returns {Promise<Row[]>}
 */
async function readReplayRows(db, userId, day, locale, form) {
    const rows = await readRows(db, userId, day, locale);
    return rows.filter((row) => String(row.form) === form && Number(row.replay ?? DAYS_OWN) > DAYS_OWN);
}

/** The number of the next ball to roll again in a form: one past the last kept — 2 while none was. @param {Row[]} rows */
const nextReplay = (rows) => (rows.length ? Number(rows[rows.length - 1].replay) + 1 : DAYS_OWN + 1);

/**
 * Check a ball and keep it, the day's or one rolled again. The rules are the
 * game's under either: every line one more than the last, a word of the
 * language in ●●● Una palabra. Under the clock — a clock open for the ball —
 * they hold until the clock runs out; then the ball is taken as it stands.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, form: string, replay: number, story: string, assets: Assets, anonymousIpHash?: string | null }} ball
 * @returns {Promise<SnowballEntryView>}
 */
async function keepBall(db, { userId, locale, day, form, replay, story, assets, anonymousIpHash = null }) {
    const clean = story.trim();
    if (!clean) throw new DuelError(400, 'story_missing');
    if (clean.length > SNOWBALL.maxChars) throw new DuelError(400, 'story_too_long');

    const checked = checkSnowball(clean, form, form === 'single' ? await wordTableFor(locale, assets) : null);

    // The server keeps the clock, and asks it of no page: a ball is under the clock when a clock is open for it.
    const clock = await readClock(db, { userId, game: 'snowball', roundKey: snowballClockKey(day, locale, form, replay) });
    const now = Date.now();
    const ranOut = clock !== null && now >= clock.endsAt;

    if (!ranOut) {
        if (checked.tooLong) throw new DuelError(400, 'story_too_long');
        if (!checked.empty && !checked.clean) {
            const first = checked.slips[0];
            throw new DuelError(400, first.unknown ? 'snowball_words' : 'snowball_slips', first.unknown ? (wordsOf(clean.slice(first.start, first.end))[0]?.word ?? '') : String(first.n));
        }
        if (checked.tooShort) throw new DuelError(400, 'snowball_short');
    }

    // A guest's address may send so many balls a day; only what is stored counts, for a refusal costs nothing.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, SNOWBALL.anonDailyIpLimit))) {
        throw new DuelError(429, 'snowball_limit');
    }

    const marks = clockMarks(clock, now);
    const id = crypto.randomUUID();
    try {
        await db
            .prepare(
                'INSERT INTO snowball_entries (id, user_id, locale, snowball_date, form, replay, story, line_count, reached, medals, word_count, letter_count, slips, timed_minutes, clock_seconds) ' +
                    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(
                id,
                userId,
                locale,
                day,
                form,
                replay,
                clean,
                checked.lineCount,
                checked.reached,
                checked.medals,
                checked.wordCount,
                checked.letterCount,
                checked.slips.length,
                marks.timedMinutes,
                marks.clockSeconds
            )
            .run();
    } catch {
        // Two sends of one ball: the one that got there first is the ball.
        throw new DuelError(409, 'already_submitted');
    }
    if (clock) await closeClock(db, clock, now);

    const saved = await db.prepare('SELECT * FROM snowball_entries WHERE id = ?').bind(id).first();
    if (!saved) throw new DuelError(500, 'server_error');
    return entryView(saved);
}

/**
 * Validate and store the day's ball of one form. One a day in each form, and
 * the one that counts: the board, the card and the copied line are its own.
 * @param {Db} db
 * @param {{ userId: string, locale: Lang, day: string, form: unknown, story: unknown, assets?: Assets, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ entry: SnowballEntryView, days: SnowballEntryView[] }>}
 */
export async function submitSnowball(db, { userId, locale, day, form, story, assets = undefined, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isForm(form)) throw new DuelError(400, 'bad_form');
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');

    if ((await readSnowballEntries(db, userId, day, locale)).some((one) => one.form === form)) {
        throw new DuelError(409, 'already_submitted');
    }
    const entry = await keepBall(db, { userId, locale, day, form: /** @type {string} */ (form), replay: DAYS_OWN, story, assets, anonymousIpHash });
    return { entry, days: await readSnowballEntries(db, userId, day, locale) };
}

// ── Balls rolled again ────────────────────────────────────────────────

/**
 * Open another ball in a form for a player whose day's ball there is sent.
 * It is told by its number in the day, and nothing is written until it is:
 * asked for twice, the number is the same. Kept, and scoring nothing.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, form: unknown, anonymousIpHash?: string | null }} input
 * @returns {Promise<{ form: string, replay: number }>}
 */
export async function prepareSnowballReplay(db, { userId, locale, day, form, anonymousIpHash = null }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isForm(form)) throw new DuelError(400, 'bad_form');
    const known = /** @type {string} */ (form);
    // Another ball comes after the day's.
    if (!(await readSnowballEntries(db, userId, day, locale)).some((one) => one.form === known)) throw new DuelError(409, 'first_ball_first');

    const replay = nextReplay(await readReplayRows(db, userId, day, locale, known));
    if (replay > SNOWBALL.replaysPerDay + 1) throw new DuelError(429, 'again_limit');
    // A player's day is thirty in a form; an address's is far more, for players behind one address are many.
    if (anonymousIpHash && (await overAddressLimit(db, anonymousIpHash, day, SNOWBALL.replaysPerAddress))) {
        throw new DuelError(429, 'again_limit');
    }
    return { form: known, replay };
}

/**
 * Store a ball rolled again, told by its number in the day. Refereed in code
 * as the day's ball is; kept apart from it, and scoring nothing. Only the
 * ball that may be rolled now takes one.
 * @param {Db} db
 * @param {{ userId: string, locale: unknown, day: string, form: unknown, replay: unknown, story: unknown, assets?: Assets }} input
 * @returns {Promise<{ entry: SnowballEntryView, days: SnowballEntryView[] }>}
 */
export async function submitSnowballReplay(db, { userId, locale, day, form, replay, story, assets = undefined }) {
    if (!isLang(locale)) throw new DuelError(400, 'bad_locale');
    if (!isForm(form)) throw new DuelError(400, 'bad_form');
    if (typeof story !== 'string') throw new DuelError(400, 'story_missing');
    const known = /** @type {string} */ (form);
    const no = Number(replay);
    if (!Number.isInteger(no) || no <= DAYS_OWN || no > SNOWBALL.replaysPerDay + 1) throw new DuelError(409, 'no_ball');
    const language = /** @type {Lang} */ (locale);
    if (!(await readSnowballEntries(db, userId, day, language)).some((one) => one.form === known)) throw new DuelError(409, 'first_ball_first');

    // The ball asked for is the one to roll now, or one just rolled (it stays locked).
    if (no !== nextReplay(await readReplayRows(db, userId, day, language, known))) throw new DuelError(409, 'no_ball');
    const entry = await keepBall(db, { userId, locale: language, day, form: known, replay: no, story, assets });
    return { entry, days: await readSnowballEntries(db, userId, day, language) };
}

/**
 * The round of Snowball a clock is asked for: the day's ball of a form, or
 * another by its number — null for anything that is not a form, or a ball
 * that is not the one to roll now.
 * @returns {Promise<string | null>}
 */
export async function snowballClockRound(
    /** @type {Db} */ db,
    /** @type {string} */ userId,
    /** @type {string} */ day,
    /** @type {Lang} */ locale,
    /** @type {unknown} */ form,
    /** @type {unknown} */ replay
) {
    if (!isForm(form)) return null;
    const known = /** @type {string} */ (form);
    const no = Number(replay) || DAYS_OWN;
    if (!Number.isInteger(no) || no < DAYS_OWN || no > SNOWBALL.replaysPerDay + 1) return null;
    if (no === DAYS_OWN) return snowballClockKey(day, locale, known, no);
    if (!(await readSnowballEntries(db, userId, day, locale)).some((one) => one.form === known)) return null;
    return nextReplay(await readReplayRows(db, userId, day, locale, known)) === no ? snowballClockKey(day, locale, known, no) : null;
}

/**
 * Today's board of one form for `locale`, honoring `user.show_in_scoreboard`,
 * from the day's balls alone. Guests (`anon:*`) have no row in `"user"` and
 * stay off the board until sign-in. Farthest first; those who came as far
 * share a place, and no time divides them. A ball written under the clock
 * carries its time.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ form: string, userId?: string | null }} opts
 * @returns {Promise<SnowballBoardRow[]>}
 */
export async function getSnowballBoard(db, locale, day, { form, userId = null }) {
    if (!isForm(form)) throw new DuelError(400, 'bad_form');
    const res = await db
        .prepare(
            'SELECT s.user_id, u.username, u.name, s.reached, s.medals, s.timed_minutes, s.clock_seconds ' +
                'FROM snowball_entries s ' +
                'JOIN "user" u ON u.id = s.user_id ' +
                'WHERE s.snowball_date = ? AND s.locale = ? AND s.form = ? AND s.replay = ? AND u.show_in_scoreboard = 1'
        )
        .bind(day, locale, form, DAYS_OWN)
        .all();
    /** @type {(Omit<SnowballBoardRow, 'place'> & { place: number })[]} */
    const rows = (res.results ?? []).map((row) => ({
        id: String(row.user_id),
        mine: Boolean(userId && String(row.user_id) === userId),
        name: String(row.name || row.username || 'writer'),
        reached: Number(row.reached),
        medals: Number(row.medals),
        place: 0,
        clocks: row.timed_minutes == null ? [] : [{ step: DAYS_OWN, timedMinutes: Number(row.timed_minutes), clockSeconds: Number(row.clock_seconds ?? 0) }]
    }));
    rows.sort((a, b) => b.reached - a.reached || a.name.localeCompare(b.name, locale));
    rows.forEach((row, i) => {
        if (i === 0 || row.reached < rows[i - 1].reached) row.place = i + 1;
        else row.place = rows[i - 1].place;
    });
    // As many as the board holds — and never one of a tie without the rest of it.
    const kept = rows.slice(0, SNOWBALL.boardSize);
    const edge = kept[kept.length - 1];
    if (edge) {
        for (const row of rows.slice(SNOWBALL.boardSize)) {
            if (row.reached !== edge.reached) break;
            kept.push(row);
        }
    }
    return kept;
}

/**
 * Today's three boards of `locale`, one per form, by the forms' ids.
 * @param {Db} db
 * @param {Lang} locale
 * @param {string} day
 * @param {{ userId?: string | null }} [opts]
 * @returns {Promise<Record<string, SnowballBoardRow[]>>}
 */
export async function getSnowballBoards(db, locale, day, { userId = null } = {}) {
    /** @type {Record<string, SnowballBoardRow[]>} */
    const boards = {};
    for (const one of FORMS) boards[one.id] = await getSnowballBoard(db, locale, day, { form: one.id, userId });
    return boards;
}

/**
 * Move the balls a guest rolled onto their account once they sign up or sign
 * in on the same browser. A ball the account already has — the same day,
 * language, form and number — stays the account's, and the guest's goes.
 * @param {Db} db
 * @param {string} guestUserId
 * @param {string} memberUserId
 * @returns {Promise<number>}
 */
export async function claimAnonymousSnowball(db, guestUserId, memberUserId) {
    if (!guestUserId || !memberUserId || guestUserId === memberUserId) return 0;
    // What the account holds already, read before anything moves: a ball moved a moment ago is not the account's own.
    const { results: mine } = await db.prepare('SELECT DISTINCT snowball_date, locale, form, replay FROM snowball_entries WHERE user_id = ?').bind(memberUserId).all();
    const held = new Set((mine ?? []).map((row) => `${row.snowball_date}|${row.locale}|${row.form}|${Number(row.replay ?? DAYS_OWN)}`));
    const res = await db.prepare('SELECT id, snowball_date, locale, form, replay FROM snowball_entries WHERE user_id = ?').bind(guestUserId).all();
    let claimed = 0;
    for (const row of res.results ?? []) {
        const date = String(row.snowball_date);
        const language = String(row.locale);
        const form = String(row.form);
        const replay = Number(row.replay ?? DAYS_OWN);
        if (held.has(`${date}|${language}|${form}|${replay}`)) {
            await db.prepare('DELETE FROM snowball_entries WHERE user_id = ? AND snowball_date = ? AND locale = ? AND form = ? AND replay = ?').bind(guestUserId, date, language, form, replay).run();
            continue;
        }
        const updated = await db.prepare('UPDATE snowball_entries SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberUserId, String(row.id), guestUserId).run();
        if (updated.meta?.changes === 1) claimed++;
    }
    return claimed;
}
