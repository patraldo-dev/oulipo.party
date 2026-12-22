// src/lib/server/basta-room.js
// Basta in a room: the paper game as a table plays it. Whoever is in the room
// opens a round in any variant of the wall; after a countdown one letter
// appears for everybody at the same moment, and one clock runs for the whole
// table. Whoever had the room open when the round opened has a sheet; when
// the clock stops — or they press «¡Basta!» before — their sheet is closed,
// and nobody's is closed for them: each player keeps their whole minute. The
// round is over when every sheet is closed, or when the grace after the clock
// is spent. Gulliver writes the same sheet, behind the round, and then reads
// every sheet, his own among them, and says what stands. Each is scored
// against the others at the table, his among them.
//
// The room itself — its code, who is in it, who runs it — is in rooms.js.
// Everything here takes `db` and `ai` as arguments and imports nothing from
// the runtime, so the whole flow runs under node:test against SQLite. Before
// a round is scored the letter is told to nobody until just before its start,
// and a player's answers are theirs alone.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').BastaRoomView} BastaRoomView */
/** @typedef {import('#lib/oulipo/types.js').BastaRoomLine} BastaRoomLine */
/** @typedef {import('#lib/oulipo/types.js').BastaRoomSheet} BastaRoomSheet */
/** @typedef {import('#lib/oulipo/types.js').BastaRoomTable} BastaRoomTable */
/** @typedef {import('#lib/oulipo/types.js').BastaRoomRow} BastaRoomRow */
/** @typedef {import('#lib/oulipo/basta-rules.js').ScoredLine} ScoredLine */
/** @typedef {import('#lib/oulipo/basta-rules.js').Variant} Variant */

import {
    BASTA_ROOM,
    alphabetOf,
    checkSheet,
    cleanAnswer,
    dailyLetter,
    forbiddenFor,
    linesOf,
    namedVariant,
    roomLetter,
    scoreSheet,
    secondsOf,
    totalOf,
    wordKey
} from '#lib/oulipo/basta-rules.js';
import { SNEAK } from '#lib/oulipo/sneak-rules.js';
import { refereeVerdicts } from './basta-gulliver.js';
import { bastaDay, writeGulliverSheet } from './basta.js';
import { guestLabel } from './guest.js';
import { DuelError, parseJson } from './oulipo-duel.js';
import { oneWrites } from './once.js';
import { GAMES, dropVoice, enterRoom, handRoom, hostOf, isHere, lookAtRoom, memberCount, memberRoom, membersOf, seen, startRoom, takeOut, withRoomOpen } from './rooms.js';

/** The game's day, as every function here counts it unless given one. */
const today = () => bastaDay();

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));

// ── Reading ────────────────────────────────────────────────────────────

/** The room's latest round, which is the one under way or the last one over. @param {Db} db @param {string} roomId */
const latestRoundOf = (db, roomId) => db.prepare('SELECT * FROM basta_room_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1').bind(roomId).first();
/** @param {Db} db @param {string} id */
const roundById = (db, id) => db.prepare('SELECT * FROM basta_room_rounds WHERE id = ?').bind(id).first();
/** @param {Db} db @param {string} id */
const sheetById = (db, id) => db.prepare('SELECT * FROM basta_room_sheets WHERE id = ?').bind(id).first();

/** A round's sheets, in the order they were made, each with the name its player goes by. @param {Db} db @param {string} roundId */
async function sheetsOf(db, roundId) {
    const { results } = await db
        .prepare(
            `SELECT s.*, u.username, u.name
               FROM basta_room_sheets s
               LEFT JOIN "user" u ON u.id = s.user_id
              WHERE s.round_id = ?
              ORDER BY s.created_at, s.user_id, s.id`
        )
        .bind(roundId)
        .all();
    return /** @type {Row[]} */ (results ?? []);
}

/** @param {Row} row @param {Lang} locale */
const nameOf = (row, locale) => guestLabel(String(row.user_id), locale) ?? row.name ?? row.username ?? '·';

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);
/** Rounds a room has opened in a day. @param {Db} db @param {string} roomId @param {string} day */
const roundsOn = (db, roomId, day) => count(db, 'SELECT COUNT(*) AS n FROM basta_room_rounds WHERE room_id = ? AND day = ?', roomId, day);

// ── The clock ──────────────────────────────────────────────────────────

/** When a round's clock starts and ends, in milliseconds from the epoch, as every page at the table reads them. @param {Row} round */
const startsAt = (round) => Date.parse(String(round.starts_at));
/** @param {Row} round */
const endsAt = (round) => Date.parse(String(round.ends_at));
/** When the last sheet may arrive: the clock's end, and the grace after it. @param {Row} round */
const until = (round) => endsAt(round) + BASTA_ROOM.graceSeconds * 1000;

/**
 * Where a round stands for its players. The clock is read rather than a
 * write: 'countdown' until its start and 'playing' after it, until an ask
 * carries the round on to 'judging', and 'scored' once the table is made.
 * @param {Row | null} round
 * @param {number} now
 * @returns {BastaRoomView['status']}
 */
function phaseOf(round, now) {
    if (!round) return 'idle';
    if (round.status === 'scored') return 'scored';
    if (round.status === 'judging') return 'judging';
    return now < startsAt(round) ? 'countdown' : 'playing';
}

/**
 * Whether a round's time is over: every sheet at the table is closed, or the
 * grace after the clock is spent, or there is nobody in it at all. Each sheet
 * keeps its whole minute; once all are in, there is nobody left to wait for.
 * @param {Db} db @param {Row} round
 */
async function pastItsTime(db, round) {
    const sheets = await sheetsOf(db, String(round.id));
    // Nobody has a sheet in it: there is nothing to wait for, not even the start.
    if (sheets.length === 0) return true;
    // A sheet is still to come: the round waits for its clock, and for the grace after it.
    if (sheets.some((sheet) => !sheet.closed_at && !sheet.judged_at)) return Date.now() >= until(round);
    return true;
}

// ── Gulliver ───────────────────────────────────────────────────────────

/**
 * Gulliver's sheet for a round, written once. It is written behind the round
 * when the round opens, and waited for only when the clock has stopped and
 * his sheet is still to come: nobody at the table ever waits for the model.
 * A sheet he cannot write is `{}`: the round plays without him.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 */
async function gulliversSheet(db, ai, round) {
    const id = String(round.id);
    try {
        await oneWrites(db, `basta:room:gulliver:${id}`, {
            isDone: async () => (await roundById(db, id))?.gulliver ?? null,
            write: async () => {
                const one = namedVariant(round.variant);
                /** @type {{ [line: string]: string } | null} */
                let sheet = null;
                if (ai && one) {
                    // Asked twice at the most: a model that does not answer now may answer in a moment.
                    for (let attempt = 0; attempt < 2 && !sheet; attempt++) {
                        try {
                            sheet = await writeGulliverSheet(ai, /** @type {Lang} */ (round.locale), String(round.letter), one, String(round.forbidden ?? ''));
                        } catch (error) {
                            console.error('[basta room] his sheet failed:', reason(error));
                        }
                    }
                }
                const answers = sheet ?? {};
                await db.prepare("UPDATE basta_room_rounds SET gulliver = ?, updated_at = datetime('now') WHERE id = ? AND gulliver IS NULL").bind(JSON.stringify(answers), id).run();
                return answers;
            }
        });
    } catch (error) {
        // The database, most likely. The round goes on without him, and is scored all the same.
        console.error('[basta room] his sheet was not kept:', reason(error));
    }
}

/**
 * Have the referee read Gulliver's own sheet, once, as any other: he is in
 * the standings, and a word of his that would not stand on a player's sheet
 * stands on nobody's. What the code could not settle is asked of him. Behind
 * a round a reading that fails is left for the end of the round; at the end
 * (`final`), one that fails lets nothing of his hopeful lines stand, and the
 * table says so by his points. Never throws.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round @param {boolean} [final]
 */
async function readHisSheet(db, ai, round, final = false) {
    const id = String(round.id);
    try {
        if ((await roundById(db, id))?.gulliver_verdicts) return;
        await oneWrites(db, `basta:room:his-reading:${id}`, {
            isDone: async () => (await roundById(db, id))?.gulliver_verdicts ?? null,
            write: async () => {
                const fresh = await roundById(db, id);
                // Whoever had the lock a moment ago may have read it already.
                if (fresh?.gulliver_verdicts) return fresh.gulliver_verdicts;
                const one = fresh ? namedVariant(fresh.variant) : null;
                const his = fresh?.gulliver ? /** @type {Record<string, unknown>} */ (parseJson(fresh.gulliver, {})) : {};
                if (!fresh || !one || Object.keys(his).length === 0) {
                    // He wrote nothing that can be read: nobody is asked.
                    await db.prepare("UPDATE basta_room_rounds SET gulliver_verdicts = ?, updated_at = datetime('now') WHERE id = ? AND gulliver_verdicts IS NULL").bind('{}', id).run();
                    return;
                }
                const hopeful = checkSheet(his, String(fresh.letter), one.id, String(fresh.forbidden ?? '')).filter((row) => row.fault === '');
                /** @type {{ [key: string]: { ok: boolean, why: string } }} */
                const verdicts = {};
                if (hopeful.length > 0 && ai) {
                    let given = null;
                    try {
                        given = await refereeVerdicts(
                            ai,
                            /** @type {Lang} */ (fresh.locale),
                            String(fresh.letter),
                            hopeful.map(({ id: line, word }) => ({ id: line, word })),
                            String(fresh.variant)
                        );
                    } catch (error) {
                        console.error('[basta room] his own sheet was not read:', reason(error));
                    }
                    if (!given && !final) return;
                    hopeful.forEach((row, i) => {
                        const verdict = given?.[i];
                        verdicts[row.key] = verdict ? { ok: verdict.ok === true, why: verdict.ok === true ? '' : String(verdict.why ?? '') } : { ok: false, why: '' };
                    });
                }
                await db.prepare("UPDATE basta_room_rounds SET gulliver_verdicts = ?, updated_at = datetime('now') WHERE id = ? AND gulliver_verdicts IS NULL").bind(JSON.stringify(verdicts), id).run();
            }
        });
    } catch (error) {
        // The database, most likely. He is scored on what code settled alone.
        console.error('[basta room] his own sheet was not kept as read:', reason(error));
        try {
            await db.prepare("UPDATE basta_room_rounds SET gulliver_verdicts = ?, updated_at = datetime('now') WHERE id = ? AND gulliver_verdicts IS NULL").bind('{}', id).run();
        } catch {
            // Nothing more can be done here; the table stands on what there is.
        }
    }
}

/**
 * His sheet and its reading, both behind a round: by the time the clock stops
 * there is nothing of his left to wait for.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 */
async function gulliversWork(db, ai, round) {
    await gulliversSheet(db, ai, round);
    await readHisSheet(db, ai, round);
}

/**
 * Have Gulliver read every sheet he has not read. A sheet is read by one ask
 * at a time: the claim is a write, so several pages asking at once make one
 * call and not many.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 */
async function judge(db, ai, round) {
    const sheets = (await sheetsOf(db, String(round.id))).filter((sheet) => !sheet.judged_at);
    await Promise.all(sheets.map((sheet) => judgeOne(db, ai, round, sheet)));
}

/**
 * Have Gulliver read one sheet. Only what the code could not settle is asked
 * of him. A sheet he does not answer is left for another ask, up to
 * BASTA_ROOM.judgeTries; then what he could not read does not stand.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round @param {Row} sheet
 */
async function judgeOne(db, ai, round, sheet) {
    // The claim is held for half a minute: an ask that is cut off does not keep the sheet forever.
    const { meta } = await db
        .prepare(
            `UPDATE basta_room_sheets SET tries = tries + 1, claimed_at = datetime('now'), updated_at = datetime('now')
              WHERE id = ? AND judged_at IS NULL AND (claimed_at IS NULL OR datetime(claimed_at) <= datetime('now', '-30 seconds'))`
        )
        .bind(sheet.id)
        .run();
    if (Number(meta?.changes) !== 1) return;

    const mine = await sheetById(db, String(sheet.id));
    if (!mine?.answers) {
        // A sheet that never came is a blank one, and nothing is asked of him.
        await db.prepare("UPDATE basta_room_sheets SET verdicts = '{}', judged_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND judged_at IS NULL").bind(sheet.id).run();
        return;
    }
    const letter = String(round.letter);
    const rows = checkSheet(/** @type {Record<string, unknown>} */ (parseJson(mine.answers, {})), letter, String(round.variant), String(round.forbidden ?? ''));
    const hopeful = rows.filter((row) => row.fault === '');
    /** @type {{ [key: string]: { ok: boolean, why: string } }} */
    const verdicts = {};
    if (hopeful.length > 0) {
        let given = null;
        try {
            if (!ai) throw new Error('no engine');
            given = await refereeVerdicts(
                ai,
                /** @type {Lang} */ (round.locale),
                letter,
                hopeful.map(({ id, word }) => ({ id, word })),
                String(round.variant)
            );
        } catch (error) {
            console.error('[basta room] the referee did not answer:', reason(error));
        }
        if (given) {
            hopeful.forEach((row, i) => {
                const verdict = given?.[i];
                // A line he left without a verdict does not stand either.
                verdicts[row.key] = verdict ? { ok: verdict.ok === true, why: verdict.ok === true ? '' : String(verdict.why ?? '') } : { ok: false, why: '' };
            });
        } else if (Number(mine.tries ?? 0) < BASTA_ROOM.judgeTries) {
            // Not read this time: the claim is let go, and the next ask has him try again.
            await db.prepare('UPDATE basta_room_sheets SET claimed_at = NULL WHERE id = ? AND judged_at IS NULL').bind(sheet.id).run();
            return;
        } else {
            // Asked as often as he is asked. The sheet stands on what code settled, and the table says so.
            await db.prepare('UPDATE basta_room_sheets SET unread = 1, judged_at = datetime(\'now\'), updated_at = datetime(\'now\') WHERE id = ? AND judged_at IS NULL').bind(sheet.id).run();
            return;
        }
    }
    await db
        .prepare("UPDATE basta_room_sheets SET verdicts = ?, judged_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND judged_at IS NULL")
        .bind(JSON.stringify(verdicts), sheet.id)
        .run();
}

/** What stands on a sheet once it is read: the key of each answer Gulliver let pass, by line. @param {Row} sheet */
function standingOf(sheet) {
    /** @type {Map<string, string[]>} */
    const stands = new Map();
    if (sheet.unread) return stands;
    for (const row of /** @type {ScoredLine[]} */ (parseJson(sheet.rows, []))) {
        if (row.valid !== true) continue;
        stands.set(row.id, [...(stands.get(row.id) ?? []), row.key]);
    }
    return stands;
}

/**
 * The table of a round, made once every sheet is read. Each sheet is scored
 * against the others at the table and Gulliver's, and he against theirs.
 * Every sheet's table is stored first, and the round is called scored last:
 * a page asking in between would be given a table of zeroes. Two asks may
 * make the same table at once — from the same verdicts, to the same numbers —
 * and the second changes nothing.
 * @param {Db} db @param {Row} round
 */
async function makeTable(db, round) {
    const id = String(round.id);
    if ((await count(db, 'SELECT COUNT(*) AS n FROM basta_room_sheets WHERE round_id = ? AND judged_at IS NULL', id)) > 0) return;

    const fresh = await roundById(db, id);
    const one = fresh ? namedVariant(fresh.variant) : null;
    if (!fresh || !one) return;
    const letter = String(fresh.letter);
    const forbidden = String(fresh.forbidden ?? '');
    const his = /** @type {Record<string, unknown>} */ (fresh.gulliver ? parseJson(fresh.gulliver, {}) : {});
    // What the referee let stand of his own sheet, read as any other: a word of his that does not stand counts for nobody.
    const hisVerdicts = /** @type {{ [key: string]: { ok: boolean, why?: string } }} */ (parseJson(fresh.gulliver_verdicts, {}));
    const hisRows = checkSheet(his, letter, one.id, forbidden);
    const hisStands = new Map(hisRows.filter((row) => row.fault === '' && hisVerdicts[row.key]?.ok === true).map((row) => [row.id, row.key]));
    const read = (await sheetsOf(db, id)).map((sheet) => {
        const rows = checkSheet(/** @type {Record<string, unknown>} */ (parseJson(sheet.answers, {})), letter, one.id, forbidden);
        // A sheet he could not read stands on what code settled alone.
        const verdicts = sheet.unread ? {} : /** @type {{ [key: string]: { ok: boolean, why?: string } }} */ (parseJson(sheet.verdicts, {}));
        return { sheet, rows, verdicts, stands: new Map(rows.filter((row) => row.fault === '' && verdicts[row.key]?.ok === true).map((row) => [row.id, row.key])) };
    });

    /**
     * The keys the rest of the table wrote, by line: every sheet but `mine`,
     * and Gulliver's — unless the table is for his own sheet, where his word
     * is the answer and not another's.
     * @param {{ sheet: Row } | null} mine
     * @param {boolean} [hisOwn]
     */
    const tableFor = (mine, hisOwn = false) => {
        /** @type {{ [line: string]: string[] }} */
        const table = {};
        for (const { id: line } of linesOf(one)) {
            table[line] = read.filter((other) => other !== mine).flatMap((other) => (other.stands.get(line) ? [/** @type {string} */ (other.stands.get(line))] : []));
            const word = hisOwn ? '' : String(his[line] ?? '');
            const hisKey = hisStands.get(line);
            if (word && hisKey === wordKey(word)) table[line].push(hisKey);
        }
        return table;
    };

    for (const one of read) {
        const scored = scoreSheet(one.rows, one.verdicts, tableFor(one));
        await db.prepare("UPDATE basta_room_sheets SET rows = ?, score = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(scored), totalOf(scored), one.sheet.id).run();
    }

    // His own sheet, scored as any other: what the referee let stand of it costs the others no more than their own words do.
    const hisScored = scoreSheet(hisRows, hisVerdicts, tableFor(null, true));
    await db.prepare('UPDATE basta_room_rounds SET gulliver_score = ? WHERE id = ?').bind(totalOf(hisScored), id).run();

    // Last of all the round is called scored: from here, a page is given its table whole.
    await db
        .prepare("UPDATE basta_room_rounds SET status = 'scored', scored_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status != 'scored'")
        .bind(id)
        .run();
}

/**
 * Carry a round that is past its time as far as it goes: Gulliver's sheet if
 * his is still to come, his reading of every sheet, and the table.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} round
 */
async function finish(db, ai, round) {
    if (!round.gulliver) await gulliversSheet(db, ai, round);
    await readHisSheet(db, ai, round, true);
    // From here no sheet is taken any more.
    await db.prepare("UPDATE basta_room_rounds SET status = 'judging', updated_at = datetime('now') WHERE id = ? AND status = 'open'").bind(round.id).run();
    const judging = /** @type {Row} */ (await roundById(db, String(round.id)));
    await judge(db, ai, judging);
    await makeTable(db, judging);
}

// ── The view ───────────────────────────────────────────────────────────

/**
 * A line of a scored sheet, as the table shows it.
 * @param {ScoredLine} row
 * @param {{ id: string, label: string }[]} lines
 * @param {{ name: string, stands: Map<string, string[]> }[]} others Who else is at the table
 * @param {string} his What Gulliver wrote on the line
 * @returns {BastaRoomLine}
 */
function lineView(row, lines, others, his) {
    return {
        id: row.id,
        word: row.word,
        fault: row.fault,
        valid: row.valid === true,
        why: String(row.why ?? ''),
        others: Number(row.others ?? 0),
        points: Number(row.points ?? 0),
        gulliver: his,
        label: lines.find((line) => line.id === row.id)?.label ?? '',
        also: row.valid === true ? others.filter((other) => (other.stands.get(row.id) ?? []).includes(row.key)).map((other) => other.name) : []
    };
}

/**
 * A sheet as its player reads it once the round is scored.
 * @param {Row} sheet
 * @param {{ id: string, label: string }[]} lines
 * @param {string} userId
 * @param {Lang} locale
 * @param {{ name: string, stands: Map<string, string[]> }[]} others
 * @param {Record<string, unknown>} his
 * @returns {BastaRoomSheet}
 */
function sheetView(sheet, lines, userId, locale, others, his) {
    return {
        userId: String(sheet.user_id),
        name: nameOf(sheet, locale),
        mine: sheet.user_id === userId,
        closed: Boolean(sheet.closed_at),
        unread: Boolean(sheet.unread),
        score: Number(sheet.score ?? 0),
        rows: /** @type {ScoredLine[]} */ (parseJson(sheet.rows, [])).map((row) => lineView(row, lines, others, String(his[row.id] ?? '')))
    };
}

/**
 * The table of a scored round: the standings, every sheet (this player's
 * first), and Gulliver's own.
 * @param {Row} round
 * @param {Row[]} sheets
 * @param {(a: Row, b: Row) => number} bySeat
 * @param {string} userId
 * @param {Lang} locale
 * @returns {BastaRoomTable}
 */
function tableView(round, sheets, bySeat, userId, locale) {
    const one = namedVariant(String(round.variant));
    const lines = one ? linesOf(one) : [];
    const his = /** @type {Record<string, unknown>} */ (round.gulliver ? parseJson(round.gulliver, {}) : {});
    const hePlays = Object.keys(his).length > 0;
    const atTable = sheets.map((sheet) => ({ sheet, name: nameOf(sheet, locale), stands: standingOf(sheet) }));
    const ordered = [...sheets].sort((a, b) => Number(b.user_id === userId) - Number(a.user_id === userId) || bySeat(a, b));
    const shown = ordered.map((sheet) => sheetView(sheet, lines, userId, locale, atTable.filter((other) => other.sheet !== sheet), his));
    /** @param {{ name: string }} a @param {{ name: string }} b */
    const byName = (a, b) => a.name.localeCompare(b.name, locale);

    /** @type {BastaRoomTable['standings']} */
    const standings = atTable.map(({ sheet, name }) => ({ userId: String(sheet.user_id), name, mine: sheet.user_id === userId, score: Number(sheet.score ?? 0), gulliver: false, unread: Boolean(sheet.unread) }));
    /** @type {{ score: number; rows: BastaRoomLine[] } | null} */
    let gulliver = null;
    if (hePlays && one) {
        // As the table was made: by what the referee let stand of his own sheet.
        const hisRows = checkSheet(his, String(round.letter), one.id, String(round.forbidden ?? ''));
        // A round scored before his readings were kept stands on all that the code accepted.
        const hisVerdicts = /** @type {{ [key: string]: { ok: boolean, why?: string } }} */ (
            round.gulliver_verdicts ? parseJson(round.gulliver_verdicts, {}) : Object.fromEntries(hisRows.filter((row) => row.fault === '').map((row) => [row.key, { ok: true, why: '' }]))
        );
        const table = Object.fromEntries(lines.map(({ id }) => [id, atTable.flatMap((other) => other.stands.get(id) ?? [])]));
        const scored = scoreSheet(hisRows, hisVerdicts, table);
        standings.push({ userId: 'gulliver', name: 'Gulliver', mine: false, score: totalOf(scored), gulliver: true, unread: false });
        gulliver = {
            score: totalOf(scored),
            rows: scored.map((row) => lineView(row, lines, atTable, row.word))
        };
    }
    standings.sort((a, b) => b.score - a.score || byName(a, b));
    return { standings, sheets: shown, gulliver };
}

/**
 * This player's own sheet: what they closed, and its lines once the round is
 * scored (which the table shows, with who else wrote each answer).
 * @param {Row} mine
 * @param {string} userId
 * @param {Lang} locale
 * @param {BastaRoomTable | null} table
 * @returns {NonNullable<BastaRoomView['round']>['mine']}
 */
function ownSheet(mine, userId, locale, table) {
    const shown = table?.sheets.find((sheet) => sheet.mine) ?? null;
    return {
        answers: /** @type {Record<string, string>} */ (parseJson(mine.answers, {})),
        seconds: Number(mine.seconds ?? 0),
        userId: String(mine.user_id),
        name: nameOf(mine, locale),
        mine: true,
        closed: Boolean(mine.closed_at),
        unread: Boolean(mine.unread),
        score: shown ? shown.score : 0,
        rows: shown ? shown.rows : []
    };
}

/**
 * The room as one player sees it.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @param {Row | null} [known] The room's latest round, if the caller has it
 * @returns {Promise<BastaRoomView>}
 */
async function viewOf(db, room, userId, day, known) {
    const round = known !== undefined ? known : await latestRoundOf(db, String(room.id));
    const id = round ? String(round.id) : '';
    const now = Date.now();
    const locale = /** @type {Lang} */ (room.locale);
    const sheets = round ? await sheetsOf(db, id) : [];
    const status = phaseOf(round, now);
    const underWay = status === 'countdown' || status === 'playing';
    const members = await membersOf(db, String(room.id), locale);
    const seat = new Map(members.map((member, i) => [member.userId, i]));
    /** In the order they entered the room; whoever left it after their name. @param {Row} a @param {Row} b */
    const bySeat = (a, b) => (seat.get(String(a.user_id)) ?? members.length) - (seat.get(String(b.user_id)) ?? members.length) || String(a.user_id).localeCompare(String(b.user_id));
    /** @param {{ name: string }} a @param {{ name: string }} b */
    const byName = (a, b) => String(a.name).localeCompare(String(b.name), locale);

    /** @type {BastaRoomView} */
    const view = {
        code: String(room.code),
        locale,
        date: day,
        status,
        now,
        round: null,
        members: members.map((member) => ({
            ...member,
            host: false,
            mine: member.userId === userId,
            playing: underWay && sheets.some((sheet) => sheet.user_id === member.userId)
        })),
        host: false,
        canTakeHost: false,
        canOpen: false,
        nextWhy: '',
        tally: [],
        earlier: []
    };

    if (round) {
        // The letter is told this early, so that the road to each page gives nobody an advantage: every page shows it at the start.
        const told = now >= startsAt(round) - BASTA_ROOM.leadMs;
        const scored = status === 'scored';
        const mine = sheets.find((sheet) => sheet.user_id === userId) ?? null;
        // His sheet, and what anybody wrote, with the table and never before it.
        const table = scored && namedVariant(String(round.variant)) ? tableView(round, sheets, bySeat, userId, locale) : null;
        view.round = {
            id,
            no: Number(round.round_no),
            day: String(round.day),
            variant: String(round.variant),
            letter: told ? String(round.letter) : '',
            forbidden: told ? String(round.forbidden ?? '') : '',
            seconds: Number(round.seconds),
            startsAt: startsAt(round),
            endsAt: endsAt(round),
            inRound: Boolean(mine),
            mine: mine ? ownSheet(mine, userId, locale, table) : null,
            players: [...sheets].sort(bySeat).map((sheet) => ({ userId: String(sheet.user_id), name: nameOf(sheet, locale), mine: sheet.user_id === userId, closed: Boolean(sheet.closed_at) })),
            // His sheet, and what anybody wrote, with the table and never before it; when he wrote none, there is none.
            gulliver: table && Object.keys(/** @type {Record<string, unknown>} */ (round.gulliver ? parseJson(round.gulliver, {}) : {})).length > 0 ? /** @type {Record<string, string>} */ (parseJson(round.gulliver, {})) : null,
            table
        };

        // The rounds before this one, today, that were scored.
        const { results } = await db
            .prepare(
                `SELECT r.round_no, r.variant, r.letter, s.score
                   FROM basta_room_rounds r
                   LEFT JOIN basta_room_sheets s ON s.round_id = r.id AND s.user_id = ?
                  WHERE r.room_id = ? AND r.day = ? AND r.round_no < ? AND r.status = 'scored'
                  ORDER BY r.round_no DESC
                  LIMIT 8`
            )
            .bind(userId, room.id, day, round.round_no)
            .all();
        view.earlier = (results ?? []).map((row) => ({
            no: Number(row.round_no),
            variant: String(row.variant),
            letter: String(row.letter),
            score: row.score === null || row.score === undefined ? null : Number(row.score)
        }));
    }

    const host = await hostOf(db, String(room.id));
    for (const member of view.members) member.host = member.userId === host;
    view.host = host === userId;
    view.canTakeHost = !view.host && !(host && (await isHere(db, String(room.id), host)));

    // A round may be opened once the last one is over: by two with the room open at least, and no more than BASTA_ROOM.roundsPerDay in a day.
    if (!round || status === 'scored') {
        if ((await roundsOn(db, String(room.id), day)) >= BASTA_ROOM.roundsPerDay) view.nextWhy = 'limit';
        else if ((await withRoomOpen(db, String(room.id), BASTA_ROOM.openSeconds)).length < SNEAK.minPlayers) view.nextWhy = 'alone';
        else view.canOpen = true;
    }

    // The room's standings for the day: what each of its members took from its scored rounds, and Gulliver's.
    const { results: taken } = await db
        .prepare(
            `SELECT s.user_id, u.username, u.name, SUM(s.score) AS score, COUNT(*) AS rounds
               FROM basta_room_sheets s
               JOIN basta_room_rounds r ON r.id = s.round_id
               JOIN sneak_members sm ON sm.room_id = r.room_id AND sm.user_id = s.user_id
               LEFT JOIN "user" u ON u.id = s.user_id
              WHERE r.room_id = ? AND r.day = ? AND r.status = 'scored'
              GROUP BY s.user_id`
        )
        .bind(room.id, day)
        .all();
    view.tally = (taken ?? [])
        .map((row) => ({ userId: String(row.user_id), name: nameOf(row, locale), mine: row.user_id === userId, score: Number(row.score ?? 0), rounds: Number(row.rounds ?? 0) }))
        .sort((a, b) => b.score - a.score || a.rounds - b.rounds || byName(a, b));
    const his = await db
        .prepare("SELECT COALESCE(SUM(gulliver_score), 0) AS score, COUNT(*) AS rounds FROM basta_room_rounds WHERE room_id = ? AND day = ? AND status = 'scored' AND gulliver IS NOT NULL AND gulliver != '{}'")
        .bind(room.id, day)
        .first();
    if (Number(his?.rounds ?? 0) > 0) {
        view.tally.push({ userId: 'gulliver', name: 'Gulliver', mine: false, score: Number(his?.score ?? 0), rounds: Number(his?.rounds ?? 0) });
        view.tally.sort((a, b) => b.score - a.score || a.rounds - b.rounds || a.name.localeCompare(b.name, locale));
    }
    return view;
}

// ── What the pages and the endpoints call ──────────────────────────────

/**
 * Start a room of Basta, in the player's language. It has no round until somebody opens one.
 * @param {Db} db @param {{ userId: string, locale: unknown, day?: string, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function createRoom(db, { userId, locale, day = today(), startLimitKey = null, joinLimitKey = null }) {
    const room = await startRoom(db, { userId, locale, day, game: GAMES.basta, startLimitKey, joinLimitKey });
    return viewOf(db, room, userId, day, null);
}

/**
 * Enter a room with its code. Whoever comes in while a round is under way has no sheet in it: the next one is theirs.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function joinRoom(db, { userId, code, day = today(), missKey = null, joinLimitKey = null }) {
    const room = await enterRoom(db, { userId, code, day, game: GAMES.basta, missKey, joinLimitKey });
    return viewOf(db, room, userId, day);
}

/**
 * What a player may see of a room, read only: a page's first paint. Anyone
 * not in the room learns only enough to decide to join, and that look counts
 * as a try against their account or address.
 * @param {Db} db @param {string | null | undefined} userId @param {unknown} code @param {string} [day]
 * @param {{ missKey?: string | null }} [options]
 * @returns {Promise<{ view: BastaRoomView | null, preview: { locale: Lang, members: number, full: boolean, status: BastaRoomView['status'] } | null } | null>}
 */
export async function readRoom(db, userId, code, day = today(), { missKey = null } = {}) {
    const looked = await lookAtRoom(db, userId, code, day, GAMES.basta, { missKey });
    if (!looked) return null;
    const { room, member } = looked;
    if (member) return { view: await viewOf(db, room, /** @type {string} */ (userId), day), preview: null };
    const members = await memberCount(db, String(room.id));
    const round = await latestRoundOf(db, String(room.id));
    return {
        view: null,
        preview: {
            locale: /** @type {Lang} */ (room.locale),
            members,
            full: members >= SNEAK.maxPlayers,
            status: round ? phaseOf(round, Date.now()) : 'idle'
        }
    };
}

/**
 * The room as it stands, once the page has asked: a round that is past its
 * time is carried to its table, and the view says where everything is.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function stateOf(db, ai, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await seen(db, String(room.id), userId);
    let round = await latestRoundOf(db, String(room.id));
    // A round of another day is over whatever its clock says.
    if (round && round.status !== 'scored' && (round.day !== day || (await pastItsTime(db, round)))) {
        await finish(db, ai, round);
        round = await roundById(db, String(round.id));
    }
    return viewOf(db, room, userId, day, round);
}

/**
 * Open the room's next round in a variant, with a letter of its own. Anybody
 * in the room may, once the round before is over, by two with the room open
 * at least, and no more than BASTA_ROOM.roundsPerDay in a day. A sheet is
 * made for whoever has the room open; Gulliver's is written behind the round.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, variant?: unknown, day?: string, inBackground?: ((work: Promise<unknown>) => void) | null }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function openRound(db, ai, { userId, code, variant, day = today(), inBackground = null }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await seen(db, String(room.id), userId);
    const one = namedVariant(variant);
    if (!one) throw new DuelError(400, 'bad_variant');
    const roomId = String(room.id);

    // The round before this one, if it is past its time, is carried to its table here.
    let last = await latestRoundOf(db, roomId);
    if (last && last.status !== 'scored') {
        if (!(last.day !== day || (await pastItsTime(db, last)))) throw new DuelError(409, 'round_open');
        await finish(db, ai, last);
        last = await roundById(db, String(last.id));
        if (!last || last.status !== 'scored') throw new DuelError(409, 'round_open');
    }
    if ((await roundsOn(db, roomId, day)) >= BASTA_ROOM.roundsPerDay) throw new DuelError(429, 'too_many_rounds');
    if ((await withRoomOpen(db, roomId, BASTA_ROOM.openSeconds)).length < SNEAK.minPlayers) throw new DuelError(409, 'nobody_here');

    // A letter the room has not given today, nor the day's own, as long as the alphabet has others.
    const alphabet = alphabetOf(one, /** @type {Lang} */ (room.locale));
    const { results } = await db.prepare('SELECT letter FROM basta_room_rounds WHERE room_id = ? AND day = ? ORDER BY round_no DESC').bind(roomId, day).all();
    const avoid = [
        ...(results ?? []).map((row) => String(row.letter)),
        dailyLetter(day, /** @type {Lang} */ (room.locale), one.id)
    ].filter((letter) => alphabet.includes(letter));
    const letter = roomLetter(alphabet, avoid.slice(0, Math.max(0, alphabet.length - 1)));
    const starts = Date.now() + BASTA_ROOM.countdownSeconds * 1000;
    const id = crypto.randomUUID();
    try {
        await db
            .prepare(
                `INSERT INTO basta_room_rounds (id, room_id, round_no, locale, day, variant, letter, forbidden, seconds, starts_at, ends_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
                id,
                roomId,
                Number(last?.round_no ?? 0) + 1,
                room.locale,
                day,
                one.id,
                letter,
                forbiddenFor(one.id, letter),
                secondsOf(one),
                new Date(starts).toISOString(),
                new Date(starts + secondsOf(one) * 1000).toISOString()
            )
            .run();
    } catch (error) {
        // Two players opened a round at once: the round that won the race is the room's.
        if (!(error instanceof Error && /unique/i.test(error.message))) throw error;
    }
    const round = await latestRoundOf(db, roomId);
    if (!round || round.day !== day || Number(round.round_no) !== Number(last?.round_no ?? 0) + 1) throw new DuelError(503, 'no_round');

    // A sheet for whoever has the room open, made in one statement that looks at the room and at the ask:
    // whoever is taken out a moment later goes with their sheet, and no page of theirs makes one.
    await db
        .prepare(
            `INSERT INTO basta_room_sheets (id, round_id, user_id)
             SELECT lower(hex(randomblob(16))), ?, user_id
               FROM sneak_members
              WHERE room_id = ? AND datetime(seen_at) >= datetime('now', ?)
                ON CONFLICT (round_id, user_id) DO NOTHING`
        )
        .bind(String(round.id), roomId, `-${BASTA_ROOM.openSeconds} seconds`)
        .run();

    // His sheet is written, and read, behind the round, so that nobody waits for the model; without a way to work behind, both are done when the round is over.
    if (inBackground) inBackground(gulliversWork(db, ai, round));
    return viewOf(db, room, userId, day, round);
}

/**
 * Close this player's sheet: what they wrote when the clock stopped, or when
 * they pressed «¡Basta!» before. The first version of a sheet is the sheet.
 * A sheet may arrive until the grace after the clock is over, and not once
 * every sheet at the table is closed.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, roundId: unknown, answers: unknown, seconds?: unknown, day?: string }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function closeSheet(db, ai, { userId, code, roundId, answers, seconds, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await seen(db, String(room.id), userId);
    const round = await roundById(db, String(roundId ?? ''));
    if (!round || round.room_id !== room.id) throw new DuelError(404, 'no_round');
    const mine = await db.prepare('SELECT * FROM basta_room_sheets WHERE round_id = ? AND user_id = ?').bind(round.id, userId).first();
    if (!mine) throw new DuelError(409, 'not_in_round');
    if (mine.closed_at) return viewOf(db, room, userId, day, round);
    if (Date.now() < startsAt(round)) throw new DuelError(409, 'round_not_started');
    if (round.status !== 'open' || Date.now() > until(round)) throw new DuelError(409, 'round_closed');

    const one = namedVariant(String(round.variant));
    const sheet = Object.fromEntries((one ? linesOf(one) : []).map(({ id }) => [id, cleanAnswer(/** @type {Record<string, unknown>} */ (answers)?.[id])]));
    // How long the sheet took is the server's to say: from when the round started to now. What the page sends for it is not taken.
    const taken = Math.max(1, Math.min(Number(round.seconds), Math.round((Date.now() - startsAt(round)) / 1000)));
    // And only while the round is open: once it is being read, a sheet that comes late changes nothing.
    await db
        .prepare("UPDATE basta_room_sheets SET answers = ?, seconds = ?, closed_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND closed_at IS NULL AND EXISTS (SELECT 1 FROM basta_room_rounds WHERE id = ? AND status = 'open')")
        .bind(JSON.stringify(sheet), taken, mine.id, round.id)
        .run();
    return viewOf(db, room, userId, day, round);
}

/**
 * A sheet not yet closed goes with its player; one closed stays in its round,
 * to be read and scored.
 * @param {Db} db @param {string} roomId @param {string} userId
 */
async function dropOpenSheet(db, roomId, userId) {
    await db
        .prepare("DELETE FROM basta_room_sheets WHERE user_id = ? AND closed_at IS NULL AND round_id IN (SELECT id FROM basta_room_rounds WHERE room_id = ? AND status != 'scored')")
        .bind(userId, roomId)
        .run();
}

/**
 * Take a player out of the room, as whoever runs it may, at any moment. The
 * clock decides when a round ends, so the round goes on without them. They
 * may come back with the code.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, target: unknown, day?: string }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function kickPlayer(db, ai, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await seen(db, String(room.id), userId);
    const whose = await takeOut(db, room, { userId, target });
    await dropOpenSheet(db, String(room.id), whose);
    return stateOf(db, ai, { userId, code, day });
}

/**
 * Hand the room to another of its members, as whoever runs it may; or, with
 * nobody named, take it from whoever ran it and whose page has not asked
 * after the room for SNEAK.awayMinutes.
 * @param {Db} db @param {{ userId: string, code: unknown, target?: unknown, day?: string }} input
 * @returns {Promise<BastaRoomView>}
 */
export async function makeHost(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await seen(db, String(room.id), userId);
    await handRoom(db, room, { userId, target });
    return viewOf(db, room, userId, day);
}

/**
 * Leave a room for good. Always possible: nothing at the table waits for anybody.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 */
export async function leaveRoom(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.basta);
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
    await dropVoice(db, room, userId);
    await dropOpenSheet(db, String(room.id), userId);
}

/**
 * Every Basta room the player belongs to, most recently joined first, with
 * how its latest round stands, for the door.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<BastaRoomRow[]>}
 */
export async function listRooms(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT rm.code, rm.locale,
                    (SELECT COUNT(*) FROM sneak_members sm WHERE sm.room_id = rm.id) AS members,
                    r.status AS round_status, r.day AS round_day, r.variant AS round_variant, r.starts_at AS round_starts
               FROM sneak_members m
               JOIN sneak_rooms rm ON rm.id = m.room_id AND rm.game = 'basta'
               LEFT JOIN basta_room_rounds r ON r.id = (SELECT x.id FROM basta_room_rounds x WHERE x.room_id = rm.id ORDER BY x.round_no DESC LIMIT 1)
              WHERE m.user_id = ?
              ORDER BY m.joined_at DESC, rm.created_at DESC`
        )
        .bind(userId)
        .all();
    const now = Date.now();
    return (results ?? []).map((row) => {
        // A round of an earlier day is over, whatever it says.
        const status = row.round_status && row.round_day === day ? phaseOf({ status: row.round_status, starts_at: row.round_starts }, now) : 'idle';
        return {
            code: String(row.code),
            locale: /** @type {Lang} */ (row.locale),
            members: Number(row.members ?? 0),
            status,
            variant: status === 'idle' ? '' : String(row.round_variant ?? '')
        };
    });
}
