// src/lib/server/miroir-room.js
// Miroir in a room. Whoever is in the room opens a round — by two with the
// room open at least — and each round brings the next of the day's three
// mirrors, in a circle from the lightest. Under the mirror each player writes
// three lines, held to the rule by the code as they arrive, and Gulliver
// brings three of the day's pool, which the night has written: nothing is
// asked of a model while the room plays. When every player whose page is open
// has sent their lines, the pool is set in an order of its own, with no name
// on any line, and each makes a poem of six out of it. When every one has
// sent their poem, the poems stand side by side with every line credited,
// and each votes for the best poem that is not theirs and the best line that
// is not theirs. When every one has voted, the round is over and its points
// are counted from its votes: two for a poem's vote, one for a line's.
// Whoever runs the room may close a phase whatever is done.
//
// The room itself — its code, who is in it, who runs it — is in rooms.js.
// Everything here takes `db` and `ai` as arguments and imports nothing from
// the runtime, so the whole flow runs under node:test against SQLite. While
// the lines are being written nobody sees another's, and while the poems are
// being made no line has a name.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Row} Row */
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */
/** @typedef {import('#lib/oulipo/types.js').MiroirRoomView} MiroirRoomView */
/** @typedef {import('#lib/oulipo/types.js').MiroirRoomRow} MiroirRoomRow */
/** @typedef {import('#lib/oulipo/types.js').MiroirRoomPhase} MiroirRoomPhase */
/** @typedef {import('./word-tables.js').Assets} Assets */
/** @typedef {{ userId: string, name: string, here: boolean }} Member */

import { checkLine, lettersOf, miroirTerms, seededOrder } from '#lib/oulipo/miroir-rules.js';
import { GULLIVER, PHASES, ROOM, checkRoomPoem, gulliversPlaces, leadersOf, mirrorOfRound, pointsOf } from '#lib/oulipo/miroir-room-rules.js';
import { SNEAK } from '#lib/oulipo/sneak-rules.js';
import { unknownWords } from '#lib/words.js';
import { guestLabel } from './guest.js';
import { ensureMiroirPool, miroirDay } from './miroir.js';
import { DuelError, parseJson } from './oulipo-duel.js';
import { GAMES, dropVoice, enterRoom, handRoom, hostOf, isHere, lookAtRoom, memberCount, memberRoom, membersOf, seen, startRoom, takeOut, withRoomOpen } from './rooms.js';
import { wordTableFor } from './word-tables.js';

/** The game's day, as every function here counts it unless given one. */
const today = () => miroirDay();

/** @param {unknown} error */
const reason = (error) => (error instanceof Error ? error.message : String(error));

// ── Reading ────────────────────────────────────────────────────────────

/** The room's latest round: the one under way, or the last one over. @param {Db} db @param {string} roomId */
const latestRoundOf = (db, roomId) => db.prepare('SELECT * FROM miroir_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1').bind(roomId).first();
/** @param {Db} db @param {string} id */
const roundById = (db, id) => db.prepare('SELECT * FROM miroir_rounds WHERE id = ?').bind(id).first();
/** A round's phase, as the phase of nothing is over. @param {Row | null} [round] */
const phaseOf = (round) => String(round?.phase ?? 'done');
/** A room's language. @param {Row} room */
const langOf = (room) => /** @type {Lang} */ (room.locale);
/** A round's rule: the day's word to begin with and the day's letter left out. @param {Row} round */
const termsOf = (round) => {
    const terms = /** @type {{ first?: unknown, forbidden?: unknown }} */ (parseJson(round.terms, {}));
    return { first: String(terms.first ?? ''), forbidden: String(terms.forbidden ?? '') };
};
/** A round's pool: the ids of its lines in the order it is shown. @param {Row} round */
const poolOf = (round) => /** @type {number[]} */ (parseJson(round.pool, [])).map(Number);

/**
 * A round's lines, in the order they were kept.
 * @param {Db} db @param {string} roundId
 * @returns {Promise<Row[]>}
 */
async function linesOf(db, roundId) {
    const { results } = await db.prepare('SELECT * FROM miroir_room_lines WHERE round_id = ? ORDER BY id').bind(roundId).all();
    return /** @type {Row[]} */ (results ?? []);
}
/**
 * A round's poems, Gulliver's with the players'.
 * @param {Db} db @param {string} roundId
 * @returns {Promise<Row[]>}
 */
async function poemsOf(db, roundId) {
    const { results } = await db.prepare('SELECT * FROM miroir_room_poems WHERE round_id = ? ORDER BY created_at, id').bind(roundId).all();
    return /** @type {Row[]} */ (results ?? []);
}
/**
 * A round's votes.
 * @param {Db} db @param {string} roundId
 * @returns {Promise<Row[]>}
 */
async function votesOf(db, roundId) {
    const { results } = await db.prepare('SELECT * FROM miroir_room_votes WHERE round_id = ? ORDER BY id').bind(roundId).all();
    return /** @type {Row[]} */ (results ?? []);
}

/** @param {Db} db @param {string} sql @param {unknown[]} args */
const count = async (db, sql, ...args) => Number((await db.prepare(sql).bind(...args).first())?.n ?? 0);
/** Everyone who played in a round, as its rows tell: whoever wrote a line, made a poem or voted. @param {Row[]} lines @param {Row[]} poems @param {Row[]} votes */
const whoPlayed = (lines, poems, votes) => new Set([...lines, ...poems, ...votes].map((row) => String(row.user_id)));
/** Rounds a room has opened in a day. @param {Db} db @param {string} roomId @param {string} day */
const roundsOn = (db, roomId, day) => count(db, 'SELECT COUNT(*) AS n FROM miroir_rounds WHERE room_id = ? AND day = ?', roomId, day);

/**
 * The points of rounds, from their lines, poems and votes.
 * @param {Row[]} lines
 * @param {Row[]} poems
 * @param {Row[]} votes
 * @returns {Map<string, Map<string, number>>} By round id, the points of everyone who played.
 */
const pointsByRound = (lines, poems, votes) => {
    /** @type {Map<string, { lines: Row[]; poems: Row[]; votes: Row[] }>} */
    const ofRound = new Map();
    /** @param {string} id */
    const held = (id) => {
        const found = ofRound.get(id);
        if (found) return found;
        const made = { lines: [], poems: [], votes: [] };
        ofRound.set(id, made);
        return made;
    };
    for (const row of lines) held(String(row.round_id)).lines.push(row);
    for (const row of poems) held(String(row.round_id)).poems.push(row);
    for (const row of votes) held(String(row.round_id)).votes.push(row);
    /** @type {Map<string, Map<string, number>>} */
    const out = new Map();
    for (const [id, part] of ofRound) {
        const counted = pointsOf(
                part.votes.map((row) => ({ voter: String(row.user_id), vote: { poem: row.poem_id ? String(row.poem_id) : null, line: row.line_id === null || row.line_id === undefined ? null : String(row.line_id) } })),
                part.poems.map((row) => ({ id: String(row.id), userId: String(row.user_id) })),
                part.lines.map((row) => ({ id: String(row.id), userId: String(row.user_id) }))
            );
        // Everybody who played stands on the table, with nothing where nothing was given.
        for (const who of whoPlayed(part.lines, part.poems, part.votes)) if (!counted.has(who)) counted.set(who, 0);
        out.set(id, counted);
    }
    return out;
};

/**
 * What each of a phase asks of a player, and who has done it.
 * @param {Db} db @param {string} roundId @param {string} phase
 * @returns {Promise<string[]>}
 */
async function doneOf(db, roundId, phase) {
    if (phase === 'writing') {
        const { results } = await db.prepare("SELECT DISTINCT user_id FROM miroir_room_lines WHERE round_id = ? AND user_id != ?").bind(roundId, GULLIVER).all();
        return (results ?? []).map((row) => String(row.user_id));
    }
    if (phase === 'assembling') {
        const { results } = await db.prepare("SELECT user_id FROM miroir_room_poems WHERE round_id = ? AND user_id != ?").bind(roundId, GULLIVER).all();
        return (results ?? []).map((row) => String(row.user_id));
    }
    const { results } = await db.prepare('SELECT user_id FROM miroir_room_votes WHERE round_id = ? AND poem_id IS NOT NULL').bind(roundId).all();
    return (results ?? []).map((row) => String(row.user_id));
}

/**
 * Gulliver's poem of a round, kept as the writing closes: his three lines as
 * they stand in the pool, then the first of the others until the poem is six.
 * A poem's places are counted in the pool as it is shown, which is `lines`
 * in the order `shown` puts them.
 * @param {Db} db @param {string} roundId @param {Row[]} lines @param {number[]} shown
 */
async function keepGulliversPoem(db, roundId, lines, shown) {
    const his = shown.flatMap((kept, at) => (String(lines[kept]?.user_id) === GULLIVER ? [at] : []));
    const poem = [...his, ...shown.map((_, at) => at).filter((at) => !his.includes(at))].slice(0, ROOM.poem);
    if (his.length === 0 || poem.length < ROOM.poem) return;
    await db
        .prepare("INSERT INTO miroir_room_poems (id, round_id, user_id, places) VALUES (?, ?, ?, ?) ON CONFLICT (round_id, user_id) DO NOTHING")
        .bind(crypto.randomUUID(), roundId, GULLIVER, JSON.stringify(poem))
        .run();
}

/**
 * Carry a round as far as the room takes it. A phase closes by itself when
 * every player whose page is open has done what it asks of them; whoever
 * runs the room closes one with a touch, whatever is done (`closed` is how
 * many); and a round of another day is carried to its end, a writing too
 * short to make a poem of going straight to over (`bygone`). The writing
 * never closes by hand on fewer lines than a poem is made of.
 * @param {Db} db @param {Row} round @param {string} roomId
 * @param {{ closed?: number, bygone?: boolean }} [options]
 * @returns {Promise<Row>} The round as it stands now.
 */
async function carry(db, round, roomId, { closed = 0, bygone = false } = {}) {
    const id = String(round.id);
    for (let step = 0; step <= PHASES.length; step++) {
        const phase = phaseOf(round);
        if (phase === 'done') break;
        const byHand = closed > 0;
        if (byHand) closed -= 1;
        else {
            const at = await withRoomOpen(db, roomId, SNEAK.awayMinutes * 60);
            if (!at.length) break;
            const done = new Set(await doneOf(db, id, phase));
            if (!at.every((one) => done.has(one))) break;
        }
        let moved;
        if (phase === 'writing') {
            const lines = await linesOf(db, id);
            if (lines.length < ROOM.poem) {
                if (!bygone) break;
                // A round of another day that never had enough lines is over without a poem.
                moved = await db.prepare("UPDATE miroir_rounds SET phase = 'done', closed_at = datetime('now') WHERE id = ? AND phase = 'writing'").bind(id).run();
            } else {
                const shown = seededOrder(lines.length, `miroir:room:shown:${id}`);
                moved = await db
                    .prepare("UPDATE miroir_rounds SET pool = ?, phase = 'assembling', closed_at = datetime('now') WHERE id = ? AND phase = 'writing'")
                    .bind(JSON.stringify(shown.map((place) => Number(lines[place].id))), id)
                    .run();
                if (Number(moved.meta?.changes) === 1) await keepGulliversPoem(db, id, lines, shown);
            }
        } else {
            moved = await db
                .prepare("UPDATE miroir_rounds SET phase = ?, closed_at = datetime('now') WHERE id = ? AND phase = ?")
                .bind(phase === 'assembling' ? 'voting' : 'done', id, phase)
                .run();
        }
        // Somebody else moved the round a moment before: its state is read again, and nothing is done twice.
        const again = await roundById(db, id);
        if (!again) throw new DuelError(500, 'server_error');
        round = again;
        if (Number(moved.meta?.changes) !== 1) continue;
        // By hand one phase moves and no more; a round of another day goes to its end.
        if (byHand && !bygone) break;
    }
    return round;
}

/**
 * Have Gulliver bring his three lines to a round: the day's pool of its
 * mirror in the room's language — written now if the night has not written
 * it — and three of it by the round's window. They come while the lines are
 * being written; if the writing closes first, the round goes on without him,
 * and so it does whenever the pool cannot be had.
 * @param {Db} db @param {Engine | null | undefined} ai @param {Row} room @param {Row} round @param {Assets} [assets]
 */
async function bringGulliver(db, ai, room, round, assets = undefined) {
    if (!ai) return;
    const id = String(round.id);
    try {
        const pool = await ensureMiroirPool(db, ai, String(round.day), /** @type {Lang} */ (room.locale), String(round.mirror), assets);
        const kept = /** @type {unknown[]} */ (parseJson(pool.lines, []));
        const places = gulliversPlaces(String(room.code), String(round.mirror), Number(round.window));
        const his = places.map((place) => String(kept[place] ?? '').replace(/\s+/g, ' ').trim());
        if (his.some((line) => !line)) return;
        // Only while the lines are being written, and only once.
        const took = await db.prepare("UPDATE miroir_rounds SET gulliver = ? WHERE id = ? AND phase = 'writing' AND gulliver = '[]'").bind(JSON.stringify(places), id).run();
        if (Number(took.meta?.changes) !== 1) return;
        for (const [at, line] of his.entries()) await db.prepare('INSERT INTO miroir_room_lines (round_id, user_id, place, text) VALUES (?, ?, ?, ?)').bind(id, GULLIVER, at + 1, line).run();
    } catch (error) {
        console.error('[miroir room] Gulliver brought no lines:', reason(error));
        // What he brought in part is put back, that the next ask brings his lines whole.
        try {
            await db.prepare("UPDATE miroir_rounds SET gulliver = '[]' WHERE id = ? AND phase = 'writing'").bind(id).run();
            await db.prepare('DELETE FROM miroir_room_lines WHERE round_id = ? AND user_id = ?').bind(id, GULLIVER).run();
        } catch {
            // Nothing to do: the round is read as it stands.
        }
    }
}

/**
 * The names a round's writers and voters go by: the members' as the room
 * gives them, Gulliver's, and for whoever has left a lookup.
 * @param {Db} db @param {Iterable<unknown>} ids @param {Lang} locale @param {Member[]} members
 * @returns {Promise<Map<string, string>>}
 */
async function namesFor(db, ids, locale, members) {
    /** @type {Map<string, string>} */
    const names = new Map(members.map((member) => [String(member.userId), String(member.name)]));
    names.set(GULLIVER, 'Gulliver');
    const missing = [...new Set([...ids].map(String))].filter((one) => !names.has(one));
    for (let at = 0; at < missing.length; at += 20) {
        const some = missing.slice(at, at + 20);
        const { results } = await db.prepare(`SELECT id, name, username FROM "user" WHERE id IN (${some.map(() => '?').join(', ')})`).bind(...some).all();
        for (const row of results ?? []) names.set(String(row.id), guestLabel(String(row.id), locale) ?? row.name ?? row.username ?? '·');
    }
    for (const one of missing) if (!names.has(one)) names.set(one, guestLabel(one, locale) ?? '·');
    return names;
}

/**
 * The room as one player sees it.
 * @param {Db} db @param {Row} room @param {string} userId @param {string} day
 * @param {Row | null} [known] The room's latest round, if the caller has it
 * @returns {Promise<MiroirRoomView>}
 */
async function viewOf(db, room, userId, day, known) {
    const roomId = String(room.id);
    const round = known !== undefined ? known : await latestRoundOf(db, roomId);
    const id = round ? String(round.id) : '';
    const now = Date.now();
    const locale = /** @type {Lang} */ (room.locale);
    const phase = /** @type {MiroirRoomPhase | 'idle'} */ (round ? phaseOf(round) : 'idle');
    const underWay = phase !== 'idle' && phase !== 'done';
    const open = phase === 'voting' || phase === 'done';
    const members = await membersOf(db, roomId, locale);
    const seat = new Map(members.map((member, index) => [String(member.userId), index]));
    const lines = round ? await linesOf(db, id) : [];
    const poems = round ? await poemsOf(db, id) : [];
    const votes = round ? await votesOf(db, id) : [];
    const lineById = new Map(lines.map((row) => [String(row.id), row]));
    const poetOf = new Map(poems.map((row) => [String(row.id), String(row.user_id)]));
    const writerOf = new Map(lines.map((row) => [String(row.id), String(row.user_id)]));
    const shown = round ? poolOf(round) : [];
    const mine = (/** @type {Row} */ row) => String(row.user_id) === userId;
    const mineLines = lines.filter(mine);
    const minePoem = poems.find(mine) ?? null;
    const mineVote = votes.find(mine) ?? null;
    const points = round ? pointsByRound(lines, poems, votes).get(id) ?? new Map() : new Map();
    // Whoever is in the room stands on the round's table too, though they sent nothing to it.
    if (round) for (const member of members) if (!points.has(String(member.userId))) points.set(String(member.userId), 0);
    const names = await namesFor(db, [...seat.keys(), ...writerOf.values(), ...poetOf.values(), ...votes.map((row) => String(row.user_id))], locale, members);
    const name = (/** @type {unknown} */ who) => names.get(String(who)) ?? '·';
    /** In the order they entered the room; whoever left it after their name. @param {{ userId: string, name: string }} a @param {{ userId: string, name: string }} b */
    const bySeat = (a, b) => (seat.get(a.userId) ?? members.length) - (seat.get(b.userId) ?? members.length) || a.name.localeCompare(b.name, locale);
    const standing = [...points.entries()].map(([who, value]) => ({ userId: who, name: name(who), mine: who === userId, points: value })).sort((a, b) => b.points - a.points || bySeat(a, b));
    // Those who take the round: the ones with the most points, and none when no point was given — in the order of the room, as the table is.
    const most = standing[0]?.points ?? 0;
    const leaders = phase === 'done' && most > 0 ? standing.filter((one) => one.points === most).map((one) => one.name) : [];
    /** @type {(string | null)[]} Three places, a line in each that was written. */
    const myLines = [null, null, null];
    for (const row of mineLines) myLines[Math.max(0, Math.min(ROOM.linesEach - 1, Number(row.place) - 1))] = String(row.text);

    /** @type {MiroirRoomView} */
    const view = {
        code: String(room.code),
        locale,
        date: day,
        status: phase,
        now,
        members: members.map((member) => ({ userId: String(member.userId), name: String(member.name), host: false, mine: String(member.userId) === userId, here: member.here })),
        host: false,
        canTakeHost: false,
        canOpen: false,
        canClose: false,
        nextWhy: '',
        round: round
            ? {
                  id,
                  no: Number(round.round_no),
                  day: String(round.day),
                  mirror: String(round.mirror),
                  terms: termsOf(round),
                  phase: /** @type {MiroirRoomPhase} */ (phase),
                  players: members.map((member) => ({
                      userId: String(member.userId),
                      name: String(member.name),
                      mine: String(member.userId) === userId,
                      here: member.here,
                      wrote: lines.some((row) => String(row.user_id) === String(member.userId)),
                      made: poems.some((row) => String(row.user_id) === String(member.userId)),
                      voted: votes.some((row) => String(row.user_id) === String(member.userId) && row.poem_id)
                  })),
                  mine: {
                      lines: myLines,
                      poem: minePoem ? /** @type {number[]} */ (parseJson(minePoem.places, [])).map(Number) : null,
                      votes: mineVote ? { poem: mineVote.poem_id ? String(mineVote.poem_id) : null, line: mineVote.line_id === null || mineVote.line_id === undefined ? null : Number(mineVote.line_id) } : { poem: null, line: null }
                  },
                  pool: phase === 'writing' ? [] : shown.map((lineId) => {
                      const row = lineById.get(String(lineId));
                      return { id: Number(lineId), text: String(row?.text ?? ''), mine: Boolean(row && mine(row)), by: open ? name(String(row?.user_id ?? '')) : null };
                  }),
                  poems: open
                      ? poems.map((row) => ({ id: String(row.id), mine: mine(row), by: name(String(row.user_id)), places: /** @type {number[]} */ (parseJson(row.places, [])).map(Number) }))
                      : [],
                  votes: phase === 'done'
                      ? votes.map((row) => ({
                            voter: name(String(row.user_id)),
                            poem: row.poem_id ? name(poetOf.get(String(row.poem_id)) ?? '') : null,
                            line: row.line_id === null || row.line_id === undefined ? null : name(writerOf.get(String(row.line_id)) ?? ''),
                            poemId: row.poem_id ? String(row.poem_id) : null,
                            lineId: row.line_id === null || row.line_id === undefined ? null : Number(row.line_id)
                        }))
                      : [],
                  points: phase === 'done' ? standing : [],
                  leaders,
                  his: lines.some((row) => String(row.user_id) === GULLIVER)
              }
            : null,
        tally: [],
        earlier: []
    };

    // The day's rounds that are over, and the points each gave.
    if (round) {
        const over = await db.prepare("SELECT id, round_no, mirror FROM miroir_rounds WHERE room_id = ? AND day = ? AND phase = 'done' ORDER BY round_no").bind(roomId, day).all();
        const rounds = /** @type {Row[]} */ (over.results ?? []);
        if (rounds.length) {
            const ids = rounds.map((one) => String(one.id));
            const where = `round_id IN (${ids.map(() => '?').join(', ')})`;
            const [allLines, allPoems, allVotes] = await Promise.all([
                db.prepare(`SELECT * FROM miroir_room_lines WHERE ${where}`).bind(...ids).all(),
                db.prepare(`SELECT * FROM miroir_room_poems WHERE ${where}`).bind(...ids).all(),
                db.prepare(`SELECT * FROM miroir_room_votes WHERE ${where}`).bind(...ids).all()
            ]);
            const given = pointsByRound(/** @type {Row[]} */ (allLines.results ?? []), /** @type {Row[]} */ (allPoems.results ?? []), /** @type {Row[]} */ (allVotes.results ?? []));
            /** @type {Map<string, { points: number, rounds: number }>} */
            const taken = new Map();
            for (const one of rounds) {
                const ofThis = given.get(String(one.id)) ?? new Map();
                for (const [who, value] of ofThis) {
                    const held = taken.get(who) ?? { points: 0, rounds: 0 };
                    taken.set(who, { points: held.points + value, rounds: held.rounds + (leadersOf(ofThis).includes(who) ? 1 : 0) });
                }
                if (String(one.round_no) !== String(round.round_no)) {
                    const takers = leadersOf(ofThis);
                    view.earlier.push({
                        no: Number(one.round_no),
                        mirror: String(one.mirror),
                        leaders: takers.map((who) => ({ userId: who, name: name(who) })).sort(bySeat).map((one) => one.name),
                        points: Math.max(0, ...takers.map((who) => ofThis.get(who) ?? 0))
                    });
                }
            }
            const everyName = await namesFor(db, [...taken.keys()], locale, members);
            view.tally = [...taken.entries()].map(([who, held]) => ({ userId: who, name: everyName.get(who) ?? '·', mine: who === userId, points: held.points, rounds: held.rounds })).sort((a, b) => b.points - a.points || b.rounds - a.rounds || bySeat(a, b));
        }
    }

    const host = await hostOf(db, roomId);
    for (const member of view.members) member.host = member.userId === host;
    view.host = host === userId;
    view.canTakeHost = !view.host && !(host && (await isHere(db, roomId, host)));
    view.canClose = view.host && underWay;

    // A round may be opened once the last one is over: by two with the room open at least, and no more than ROOM.roundsPerDay in a day.
    if (!round || phase === 'done') {
        if ((await roundsOn(db, roomId, day)) >= ROOM.roundsPerDay) view.nextWhy = 'limit';
        else if ((await withRoomOpen(db, roomId, ROOM.hereSeconds)).length < ROOM.minPlayers) view.nextWhy = 'alone';
        else view.canOpen = true;
    }
    return view;
}

// ── What the pages and the endpoints call ──────────────────────────────

/**
 * Start a room of Miroir, in the player's language. It has no round until somebody opens one.
 * @param {Db} db @param {{ userId: string, locale: unknown, day?: string, startLimitKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function createRoom(db, { userId, locale, day = today(), startLimitKey = null, joinLimitKey = null }) {
    const room = await startRoom(db, { userId, locale, day, game: GAMES.miroir, startLimitKey, joinLimitKey });
    return viewOf(db, room, userId, day, null);
}

/**
 * Enter a room with its code. Whoever comes in while a round is under way is waited for from whatever the round is asking then.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string, missKey?: string | null, joinLimitKey?: string | null }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function joinRoom(db, { userId, code, day = today(), missKey = null, joinLimitKey = null }) {
    const room = await enterRoom(db, { userId, code, day, game: GAMES.miroir, missKey, joinLimitKey });
    return viewOf(db, room, userId, day);
}

/**
 * What a player may see of a room, read only: a page's first paint. Anyone
 * not in the room learns only enough to decide to join, and that look counts
 * as a try against their account or address.
 * @param {Db} db @param {string | null | undefined} userId @param {unknown} code @param {string} [day]
 * @param {{ missKey?: string | null }} [options]
 * @returns {Promise<{ view: MiroirRoomView | null, preview: { locale: Lang, members: number, full: boolean, status: MiroirRoomView['status'] } | null } | null>}
 */
export async function readRoom(db, userId, code, day = today(), { missKey = null } = {}) {
    const looked = await lookAtRoom(db, userId, code, day, GAMES.miroir, { missKey });
    if (!looked) return null;
    const { room, member } = looked;
    if (member) return { view: await viewOf(db, room, /** @type {string} */ (userId), day), preview: null };
    const members = await memberCount(db, String(room.id));
    const round = await latestRoundOf(db, String(room.id));
    return {
        view: null,
        preview: { locale: /** @type {Lang} */ (room.locale), members, full: members >= SNEAK.maxPlayers, status: round ? /** @type {MiroirRoomView['status']} */ (phaseOf(round)) : 'idle' }
    };
}

/**
 * The room as it stands, once the page has asked: a phase everybody has done
 * is closed here, and a round of another day is over.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function stateOf(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await latestRoundOf(db, roomId);
    if (round && phaseOf(round) !== 'done') round = await carry(db, round, roomId, { closed: round.day === day ? 0 : PHASES.length, bygone: round.day !== day });
    return viewOf(db, room, userId, day, round);
}

/**
 * Open the room's next round, in the next of the day's mirrors. Anybody in
 * the room may, once the round before is over, by two with the room open at
 * least, and no more than ROOM.roundsPerDay in a day. Gulliver's three lines
 * are brought behind the round, so that nobody waits for a pool to be written.
 * @param {Db} db @param {Engine | null | undefined} ai
 * @param {{ userId: string, code: unknown, day?: string, assets?: Assets, inBackground?: ((work: Promise<unknown>) => void) | null }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function openRound(db, ai, { userId, code, day = today(), assets = undefined, inBackground = null }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);

    // The round before this one is over before another opens; one of another day is carried to its end here.
    let last = await latestRoundOf(db, roomId);
    if (last && phaseOf(last) !== 'done') {
        last = await carry(db, last, roomId, { closed: last.day === day ? 0 : PHASES.length, bygone: last.day !== day });
        if (phaseOf(last) !== 'done') throw new DuelError(409, 'round_open');
    }
    if ((await roundsOn(db, roomId, day)) >= ROOM.roundsPerDay) throw new DuelError(429, 'too_many_rounds');
    if ((await withRoomOpen(db, roomId, ROOM.hereSeconds)).length < ROOM.minPlayers) throw new DuelError(409, 'nobody_here');

    const no = Number(last?.round_no ?? 0) + 1;
    const mirror = mirrorOfRound(no);
    // Which three of the pool he brings: the first round of a mirror in this room takes the first three.
    const place = await count(db, 'SELECT COUNT(*) AS n FROM miroir_rounds WHERE room_id = ? AND mirror = ?', roomId, mirror);
    try {
        await db
            .prepare('INSERT INTO miroir_rounds (id, room_id, round_no, day, mirror, terms, window) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), roomId, no, day, mirror, JSON.stringify(miroirTerms(day, /** @type {Lang} */ (room.locale))), place)
            .run();
    } catch (error) {
        // Two players opened a round at once: the round that won the race is the room's.
        if (!(error instanceof Error && /unique/i.test(error.message))) throw error;
    }
    const round = await latestRoundOf(db, roomId);
    if (!round || Number(round.round_no) !== no) throw new DuelError(503, 'no_round');

    const bringing = bringGulliver(db, ai, room, round, assets);
    if (inBackground) inBackground(bringing);
    else await bringing;
    return viewOf(db, room, userId, day, round);
}

/**
 * Send this player's three lines. Each is held to the round's mirror by the
 * code, as it was on their page, and one that does not hold it is refused
 * with why. They are nobody's to change once sent.
 * @param {Db} db @param {{ userId: string, code: unknown, roundId: unknown, lines: unknown, day?: string, assets?: Assets }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function lockLines(db, { userId, code, roundId, lines, day = today(), assets = undefined }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await roundById(db, String(roundId ?? ''));
    if (!round || round.room_id !== room.id) throw new DuelError(404, 'no_round');
    if (phaseOf(round) !== 'writing') throw new DuelError(409, 'round_closed');
    if (await db.prepare('SELECT 1 AS one FROM miroir_room_lines WHERE round_id = ? AND user_id = ?').bind(round.id, userId).first()) throw new DuelError(409, 'already_sent');

    const given = Array.isArray(lines) ? lines.map((one) => String(one ?? '').replace(/\s+/g, ' ').trim()) : [];
    if (given.length !== ROOM.linesEach || given.some((line) => !line)) throw new DuelError(400, 'bad_lines');
    const terms = termsOf(round);
    // Only ●●● No letter reads the dictionary: the other two mirrors never ask it of the Worker's assets.
    const locale = langOf(room);
    const table = String(round.mirror) === 'lipogram' ? await wordTableFor(locale, assets) : null;
    const unknownOf = table ? (/** @type {string} */ text) => unknownWords(table, text, { lang: locale }) : null;
    const seenLetters = new Set();
    for (const [at, line] of given.entries()) {
        const verdict = checkLine(line, String(round.mirror), terms, unknownOf);
        if (!verdict.ok) throw new DuelError(400, 'line_refused', `${at + 1}:${verdict.reason}`);
        // Two lines of one player that differ only in case or accents are one.
        const key = lettersOf(line);
        if (seenLetters.has(key)) throw new DuelError(400, 'line_refused', `${at + 1}:again`);
        seenLetters.add(key);
    }
    // Asked twice at once: the first writing stands where it is written, and the second is told it was sent.
    const { meta } = await db
        .prepare('INSERT INTO miroir_room_lines (round_id, user_id, place, text) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM miroir_room_lines WHERE round_id = ? AND user_id = ?)')
        .bind(round.id, userId, 1, given[0], round.id, userId)
        .run();
    if (Number(meta?.changes) !== 1) throw new DuelError(409, 'already_sent');
    try {
        for (const [at, line] of given.slice(1).entries()) await db.prepare('INSERT INTO miroir_room_lines (round_id, user_id, place, text) VALUES (?, ?, ?, ?)').bind(round.id, userId, at + 2, line).run();
    } catch (error) {
        // A writing that did not come whole is unwritten: its writer is not left held to half of it.
        await db.prepare('DELETE FROM miroir_room_lines WHERE round_id = ? AND user_id = ?').bind(round.id, userId).run();
        throw error;
    }
    round = await carry(db, round, roomId);
    return viewOf(db, room, userId, day, round);
}


/**
 * Send this player's poem: six places of the pool as it is shown, each taken
 * once. Whoever did not write in the round may make one all the same.
 * @param {Db} db @param {{ userId: string, code: unknown, roundId: unknown, order: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function sendPoem(db, { userId, code, roundId, order, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await roundById(db, String(roundId ?? ''));
    if (!round || round.room_id !== room.id) throw new DuelError(404, 'no_round');
    if (phaseOf(round) !== 'assembling') throw new DuelError(409, 'round_closed');
    if (await db.prepare('SELECT 1 AS one FROM miroir_room_poems WHERE round_id = ? AND user_id = ?').bind(round.id, userId).first()) throw new DuelError(409, 'already_sent');

    const places = Array.isArray(order) ? order.map(Number) : [];
    if (!checkRoomPoem(places, poolOf(round).length)) throw new DuelError(400, 'bad_order');
    // Written only while the lines are being gathered, and once by each: two asks that arrive together make one poem.
    const { meta } = await db
        .prepare("INSERT INTO miroir_room_poems (id, round_id, user_id, places) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM miroir_rounds WHERE id = ? AND phase = 'assembling') ON CONFLICT (round_id, user_id) DO NOTHING")
        .bind(crypto.randomUUID(), round.id, userId, JSON.stringify(places), round.id)
        .run();
    if (Number(meta?.changes) !== 1) {
        const now = await roundById(db, String(round.id));
        throw new DuelError(409, !now || phaseOf(now) !== 'assembling' ? 'round_closed' : 'already_sent');
    }
    round = await carry(db, round, roomId);
    return viewOf(db, room, userId, day, round);
}

/**
 * Send this player's vote: the poem held best and the line held best, never
 * one of their own. It may be changed while the voting lasts.
 * @param {Db} db @param {{ userId: string, code: unknown, roundId: unknown, poem?: unknown, line?: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function sendVote(db, { userId, code, roundId, poem, line, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    let round = await roundById(db, String(roundId ?? ''));
    if (!round || round.room_id !== room.id) throw new DuelError(404, 'no_round');
    if (phaseOf(round) !== 'voting') throw new DuelError(409, 'round_closed');

    const poemId = poem ? String(poem) : null;
    const lineId = line === null || line === undefined || line === '' ? null : Number(line);
    if (!poemId && lineId === null) throw new DuelError(400, 'no_vote');
    if (poemId) {
        const one = (await poemsOf(db, String(round.id))).find((row) => String(row.id) === poemId);
        if (!one) throw new DuelError(400, 'bad_vote');
        if (String(one.user_id) === userId) throw new DuelError(400, 'own_vote');
    }
    if (lineId !== null) {
        const one = (await linesOf(db, String(round.id))).find((row) => Number(row.id) === lineId);
        if (!one || !poolOf(round).includes(lineId)) throw new DuelError(400, 'bad_vote');
        if (String(one.user_id) === userId) throw new DuelError(400, 'own_vote');
    }
    // Written only while the voting lasts: a vote that arrives after the round went on changes nothing.
    const { meta } = await db
        .prepare(
            "INSERT INTO miroir_room_votes (round_id, user_id, poem_id, line_id) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM miroir_rounds WHERE id = ? AND phase = 'voting') ON CONFLICT (round_id, user_id) DO UPDATE SET poem_id = excluded.poem_id, line_id = excluded.line_id"
        )
        .bind(round.id, userId, poemId, lineId, round.id)
        .run();
    if (Number(meta?.changes) !== 1) throw new DuelError(409, 'round_closed');
    round = await carry(db, round, roomId);
    return viewOf(db, room, userId, day, round);
}

/**
 * Close the round's phase, as whoever runs the room may, whatever is done:
 * the writing cannot close on fewer lines than a poem is made of.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function closePhase(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    const roomId = String(room.id);
    await seen(db, roomId, userId);
    if ((await hostOf(db, roomId)) !== userId) throw new DuelError(403, 'not_host');
    const round = await latestRoundOf(db, roomId);
    if (!round || phaseOf(round) === 'done') throw new DuelError(409, 'no_round');
    const before = phaseOf(round);
    const after = await carry(db, round, roomId, { closed: 1 });
    if (phaseOf(after) === before) throw new DuelError(409, 'nobody_wrote');
    return viewOf(db, room, userId, day, after);
}

/**
 * Take a player out of the room, as whoever runs it may, at any moment. What
 * they sent stays in the round: lines, poem and vote. They may come back
 * with the code.
 * @param {Db} db @param {{ userId: string, code: unknown, target: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function kickPlayer(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    await seen(db, String(room.id), userId);
    await takeOut(db, room, { userId, target });
    return stateOf(db, { userId, code, day });
}

/**
 * Hand the room to another of its members, as whoever runs it may; or, with
 * nobody named, take it from whoever ran it and whose page has not asked
 * after the room for SNEAK.awayMinutes.
 * @param {Db} db @param {{ userId: string, code: unknown, target?: unknown, day?: string }} input
 * @returns {Promise<MiroirRoomView>}
 */
export async function makeHost(db, { userId, code, target, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    await seen(db, String(room.id), userId);
    await handRoom(db, room, { userId, target });
    return viewOf(db, room, userId, day);
}

/**
 * Leave a room for good. Always possible: a phase nobody moves is closed by
 * whoever runs the room. What was sent stays in its round.
 * @param {Db} db @param {{ userId: string, code: unknown, day?: string }} input
 */
export async function leaveRoom(db, { userId, code, day = today() }) {
    const room = await memberRoom(db, userId, code, GAMES.miroir);
    await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(room.id, userId).run();
    await dropVoice(db, room, userId);
}

/**
 * Every room of Miroir the player belongs to, most recently joined first,
 * with how its latest round stands, for the door.
 * @param {Db} db @param {string} userId @param {string} [day]
 * @returns {Promise<MiroirRoomRow[]>}
 */
export async function listRooms(db, userId, day = today()) {
    const { results } = await db
        .prepare(
            `SELECT rm.code, rm.locale,
                    (SELECT COUNT(*) FROM sneak_members sm WHERE sm.room_id = rm.id) AS members,
                    r.phase AS round_phase, r.day AS round_day
               FROM sneak_members m
               JOIN sneak_rooms rm ON rm.id = m.room_id AND rm.game = 'miroir'
               LEFT JOIN miroir_rounds r ON r.id = (SELECT x.id FROM miroir_rounds x WHERE x.room_id = rm.id ORDER BY x.round_no DESC LIMIT 1)
              WHERE m.user_id = ?
              ORDER BY m.joined_at DESC, rm.created_at DESC`
        )
        .bind(userId)
        .all();
    return (results ?? []).map((row) => ({
        code: String(row.code),
        locale: /** @type {Lang} */ (row.locale),
        members: Number(row.members ?? 0),
        // A round of an earlier day is over, whatever it says.
        status: row.round_phase && row.round_day === day ? /** @type {MiroirRoomView['status']} */ (String(row.round_phase)) : 'idle'
    }));
}
