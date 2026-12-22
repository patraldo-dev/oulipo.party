// Miroir in a room, end to end on SQLite: node --test tests/miroir-room.test.js
// The room and its code, a round opened by anyone in the next of the day's
// three mirrors, three lines from each player held to the mirror by the code,
// Gulliver's three brought from the day's pool without a model, the phases
// that close by themselves when everybody with the room open has done what
// they ask, the poems made with no name on a line, the votes that are never
// for one's own, the points counted from the votes, and whoever runs the room.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

import { MIROIR, checkLine, lettersOf, miroirTerms, shownOrder } from '../src/lib/oulipo/miroir-rules.js';
import { GULLIVER, PHASES, ROOM, checkRoomPoem, gulliversPlaces, leadersOf, mirrorOfRound, pipsOf, pointsOf } from '../src/lib/oulipo/miroir-room-rules.js';
import { closePhase, createRoom, joinRoom, kickPlayer, leaveRoom, listRooms, lockLines, makeHost, openRound, readRoom, sendPoem, sendVote, stateOf } from '../src/lib/server/miroir-room.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { createRoom as startSneakRoom } from '../src/lib/server/sneak.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { SqliteD1, addUser, beforeTheWrite, fakeAi } from './helpers.js';

const DAY = '2026-12-19';
const YESTERDAY = '2026-12-18';
const TOMORROW = '2026-12-20';
const GUEST = 'anon:11111111-1111-4111-8111-111111111111';

/** The day's word and the day's letter, in English, as every line of the tests is held to them. */
const TERMS = miroirTerms(DAY, 'en');

// ── Lines that hold ─────────────────────────────────────────────────────

/** Ten lines in six words, for ● Six words: Gulliver's pool and the players'. */
const SIX = Object.freeze([
    'The kitchen holds its night breath',
    'A kettle cools beside the cup',
    'Two chairs wait by the window',
    'Rain writes letters on dark glass',
    'A clock forgets one hour nightly',
    'The stove keeps one orange secret',
    'Salt stands guard beside the bread',
    'A spoon dreams of being silver',
    'The table remembers every hand held',
    'Morning comes again in pale light'
]);
/** What follows the day's word in ●● First word. */
const TAILS = Object.freeze([
    'the kitchen holds its breath',
    'a kettle cools beside the cup',
    'two chairs wait by the sill',
    'rain writes on dark glass',
    'a clock forgets one hour',
    'the stove keeps one secret',
    'salt stands beside the bread',
    'a spoon dreams of being a bird',
    'the table remembers every hand',
    'morning comes again in pale gold light'
]);
/** Words for ●●● No letter: those that carry the day's letter are left out, and the rest make lines. */
const BANK = Object.freeze([
    'the', 'of', 'in', 'on', 'with', 'to', 'by', 'is', 'it', 'this', 'then', 'when', 'while', 'still', 'yet', 'into', 'over', 'under', 'beside', 'between',
    'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'night', 'kitchen', 'cold', 'moon', 'wind', 'rain', 'cup', 'chair', 'table', 'window', 'dark', 'light', 'slow', 'quiet', 'room', 'floor', 'door', 'glass', 'iron', 'salt',
    'bread', 'milk', 'hand', 'song', 'hill', 'cloud', 'star', 'bird', 'fish', 'river', 'wood', 'ash', 'snow', 'storm', 'north', 'winter', 'road', 'city', 'field',
    'apple', 'pear', 'plum', 'corn', 'bean', 'pot', 'pan', 'fork', 'knife', 'spoon', 'plate', 'box', 'bag', 'rope', 'wire', 'pipe', 'brick', 'wall', 'roof', 'tree',
    'grass', 'dust', 'mud', 'sand', 'rock', 'wave', 'foam', 'smoke', 'flame', 'glow', 'hush', 'calm', 'warm', 'cool', 'soft', 'hard', 'thin', 'wide', 'long', 'old'
]);
/** The words of the bank a day's letter does not close. */
const OPEN_BANK = BANK.filter((word) => !lettersOf(word).includes(lettersOf(TERMS.forbidden)));
/** Six words out of the open bank, from `from` on, going round when they run out. @param {number} from */
const without = (from) => Array.from({ length: 6 }, (_, step) => OPEN_BANK[(from + step) % OPEN_BANK.length]).join(' ');

/** The day's pools as the night would have kept them, by mirror. */
const POOL = Object.freeze({
    count: [...SIX],
    first: TAILS.map((tail) => `${TERMS.first} ${tail}`),
    lipogram: Array.from({ length: MIROIR.pool }, (_, at) => without(6 * at))
});

/**
 * The three lines a player sends under `mirror`, all holding it, and no two of one player's one line.
 * @param {string} mirror
 * @param {number} [n] Another player's are other lines.
 * @returns {string[]}
 */
const linesOfPlayer = (mirror, n = 0) =>
    mirror === 'count'
        ? [0, 3, 6].map((step) => SIX[(3 * n + step) % SIX.length])
        : mirror === 'first'
          ? [0, 1, 2].map((at) => `${TERMS.first} ${TAILS[(3 * n + at) % TAILS.length]} ${n}`)
          : [0, 1, 2].map((at) => without(18 * n + 6 * at));

// ── The room, the round ─────────────────────────────────────────────────

/** The day's pool of a mirror for `(day, en)`, written straight to the table. @param {SqliteD1} db */
const addPool = (db, { day = DAY, mirror = 'count', lines = POOL[/** @type {keyof typeof POOL} */ (mirror)] } = {}) =>
    db
        .prepare('INSERT OR IGNORE INTO miroir_pools (id, locale, miroir_date, mirror, terms, subject, lines, shown, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(`pool:${day}:en:${mirror}`, 'en', day, mirror, JSON.stringify(miroirTerms(day, 'en')), 'the kitchen at night', JSON.stringify(lines), JSON.stringify(shownOrder(day, 'en', /** @type {'count' | 'first' | 'lipogram'} */ (mirror))), 'test')
        .run();

/**
 * A room of Miroir with its players, the first of them in it and running it,
 * and the day's pools written for English.
 * @param {string[]} [players]
 * @param {{ pools?: string[] }} [options] The mirrors whose pool the night has written.
 */
async function room(players = ['ana', 'bo'], { pools = ['count', 'first', 'lipogram'] } = {}) {
    const db = new SqliteD1();
    for (const id of players) if (!id.startsWith('anon:')) addUser(db, id, { name: id.toUpperCase() });
    for (const mirror of pools) addPool(db, { mirror });
    const started = await createRoom(db, { userId: players[0], locale: 'en', day: DAY });
    for (const id of players.slice(1)) await joinRoom(db, { userId: id, code: started.code, day: DAY });
    return { db, code: started.code };
}

const open = (db, id, code, ai = fakeAi(), day = DAY) => openRound(db, ai, { userId: id, code, day });
const state = (db, id, code, day = DAY) => stateOf(db, { userId: id, code, day });
const write = (db, id, code, roundId, lines) => lockLines(db, { userId: id, code, roundId, lines, day: DAY });
const poem = (db, id, code, roundId, order) => sendPoem(db, { userId: id, code, roundId, order, day: DAY });
const vote = (db, id, code, roundId, best, line) => sendVote(db, { userId: id, code, roundId, poem: best, line, day: DAY });
const close = (db, id, code) => closePhase(db, { userId: id, code, day: DAY });
const kick = (db, id, code, target) => kickPlayer(db, { userId: id, code, target, day: DAY });
const hand = (db, id, code, target) => makeHost(db, { userId: id, code, target, day: DAY });

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}
/** Refuses, and says why in its detail. @param {Promise<unknown>} promise @param {string} code @param {string} detail */
async function refusesBecause(promise, code, detail) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.code === code && error.detail === detail);
}

/** Move a player's last ask after the room some minutes back: their page has been quiet that long. @param {SqliteD1} db @param {string} id @param {number} [minutes] */
const gone = (db, id, minutes = 6) => db.db.prepare("UPDATE sneak_members SET seen_at = datetime('now', ?) WHERE user_id = ?").run(`-${minutes} minutes`, id);

/** The room's id. @param {SqliteD1} db @param {string} code */
const roomIdOf = (db, code) => String(db.rows('SELECT id FROM sneak_rooms WHERE code = ?', code)[0].id);
/** The room's latest round, as the table holds it. @param {SqliteD1} db @param {string} code */
const roundRow = (db, code) => db.rows('SELECT * FROM miroir_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1', roomIdOf(db, code))[0];

/** The lines Gulliver brings to the `time`-th round of a mirror in a room. @param {string} code @param {string} mirror @param {number} time */
const gulliversLines = (code, mirror, time) => gulliversPlaces(code, mirror, time).map((place) => POOL[/** @type {keyof typeof POOL} */ (mirror)][place]);

/**
 * Bring the room, by whoever runs it closing each phase, to the writing of a round of `mirror`.
 * @param {SqliteD1} db @param {string} code @param {string} mirror
 */
async function roundOf(db, code, mirror) {
    for (let round = 0; round < ROOM.poem; round++) {
        const view = await open(db, 'ana', code);
        if (view.round?.mirror === mirror) return view;
        await write(db, 'ana', code, view.round.id, linesOfPlayer(view.round.mirror, 0));
        await write(db, 'bo', code, view.round.id, linesOfPlayer(view.round.mirror, 1));
        // The writing closed by itself when the last lines came.
        await close(db, 'ana', code);
        await close(db, 'ana', code);
    }
    throw new Error(`no round of ${mirror} came`);
}

/**
 * Write every player's lines, and make each a poem of the first six lines of the pool as it is shown.
 * @param {SqliteD1} db @param {string} code @param {Awaited<ReturnType<typeof openRound>>} opened
 * @param {string[]} players
 */
async function written(db, code, opened, players) {
    for (const [at, id] of players.entries()) await write(db, id, code, opened.round.id, linesOfPlayer(opened.round.mirror, at));
}

// ── The rules ───────────────────────────────────────────────────────────

describe('miroir-room-rules: the mirrors, Gulliver’s lines, a poem and the points', () => {
    it('takes the day’s three mirrors in a circle from the lightest, with their dots', () => {
        assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(mirrorOfRound), ['count', 'first', 'lipogram', 'count', 'first', 'lipogram', 'count']);
        assert.deepEqual(['count', 'first', 'lipogram'].map(pipsOf), ['●', '●●', '●●●']);
        assert.equal(mirrorOfRound(0), 'count');
        assert.deepEqual([...PHASES], ['writing', 'assembling', 'voting', 'done']);
        assert.equal(ROOM.poem, MIROIR.poem);
        assert.equal(ROOM.maxPlayers, 8);
        assert.equal(ROOM.linesEach, 3);
    });

    it('gives Gulliver three places of the pool that belong to the room and its mirror, a window of three at a time, and the first again after the third', () => {
        const first = gulliversPlaces('ABCDE', 'count', 0);
        assert.equal(first.length, 3);
        assert.ok(first.every((place) => Number.isInteger(place) && place >= 0 && place < MIROIR.pool));
        assert.deepEqual(gulliversPlaces('ABCDE', 'count', 3), first, 'the fourth round of a mirror brings the first three again');
        assert.deepEqual(gulliversPlaces('ABCDE', 'count', 4), gulliversPlaces('ABCDE', 'count', 1));
        const windows = [0, 1, 2].map((time) => gulliversPlaces('ABCDE', 'count', time));
        assert.equal(new Set(windows.flat()).size, 9, 'three windows, nine places, none twice');
        assert.notDeepEqual(gulliversPlaces('ABCDE', 'count', 0), gulliversPlaces('FGHIJ', 'count', 0), 'another room brings other lines');
        assert.notDeepEqual(gulliversPlaces('ABCDE', 'count', 0), gulliversPlaces('ABCDE', 'lipogram', 0), 'another mirror brings other lines');
    });

    it('wants a poem to be six places of the pool, each taken once', () => {
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4, 5], 9), true);
        assert.equal(checkRoomPoem([8, 0, 5, 3, 1, 7], 9), true);
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4], 9), false, 'five lines');
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4, 4], 9), false, 'one line twice');
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4, 9], 9), false, 'a line out of the pool');
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4, 5], 5), false, 'a pool too short');
        assert.equal(checkRoomPoem(['0', '1', '2', '3', '4', '5'], 9), false);
        assert.equal(checkRoomPoem('012345', 9), false);
        assert.equal(checkRoomPoem([0, 1, 2, 3, 4, 5.5], 9), false);
    });

    it('counts two points for a poem a vote holds best and one for a line, never for one’s own, and gives the round to those with the most', () => {
        const poems = [{ id: 'pa', userId: 'ana' }, { id: 'pb', userId: 'bo' }, { id: 'pg', userId: GULLIVER }];
        const lines = [{ id: 1, userId: 'ana' }, { id: 2, userId: 'bo' }, { id: 3, userId: GULLIVER }];
        const votes = [
            { voter: 'ana', vote: { poem: 'pg', line: '2' } },
            { voter: 'bo', vote: { poem: 'pg', line: '1' } },
            { voter: 'cleo', vote: { poem: 'pb', line: '3' } },
            // A vote for one's own counts nothing: the server refuses it, and the count guards it all the same.
            { voter: 'ana', vote: { poem: 'pa', line: '1' } }
        ];
        assert.deepEqual([...pointsOf(votes, poems, lines)], [['gulliver', 5], ['bo', 3], ['ana', 1]]);
        assert.deepEqual(leadersOf(pointsOf(votes, poems, lines)), ['gulliver']);
        assert.deepEqual(leadersOf(new Map([['ana', 2], ['bo', 2]])), ['ana', 'bo'], 'a tie is shared');
        assert.deepEqual(leadersOf(new Map([['ana', 0], ['bo', 0]])), [], 'nobody takes a round nobody voted in');
        assert.deepEqual(leadersOf(new Map()), []);
        assert.deepEqual([...pointsOf([], poems, lines)], []);
    });

    it('has lines for every mirror that hold it, so that the tests below try what they mean to', () => {
        for (const mirror of ['count', 'first', 'lipogram']) {
            for (const line of POOL[mirror]) assert.equal(checkLine(line, mirror, TERMS).ok, true, `${mirror}: «${line}»`);
            for (let n = 0; n < 4; n++) {
                const lines = linesOfPlayer(mirror, n);
                assert.equal(new Set(lines).size, 3, `${mirror}, player ${n}: three lines, no two one`);
                for (const line of lines) assert.equal(checkLine(line, mirror, TERMS).ok, true, `${mirror}, player ${n}: «${line}»`);
            }
        }
    });
});

// ── The room ────────────────────────────────────────────────────────────

describe('a room of Miroir', () => {
    it('starts with whoever opened it in it and running it, with no round yet; another enters with the code', async () => {
        const { db, code } = await room(['ana']);
        assert.match(code, /^[A-Z2-9]{5}$/);
        const alone = await state(db, 'ana', code);
        assert.equal(alone.status, 'idle');
        assert.equal(alone.round, null);
        assert.equal(alone.host, true);
        assert.equal(alone.canOpen, false);
        assert.equal(alone.nextWhy, 'alone');
        assert.deepEqual(alone.tally, []);
        assert.deepEqual(alone.earlier, []);

        addUser(db, 'bo', { name: 'BO' });
        const joined = await joinRoom(db, { userId: 'bo', code, day: DAY });
        assert.deepEqual(joined.members.map((one) => [one.name, one.host, one.mine, one.here]), [
            ['ANA', true, false, true],
            ['BO', false, true, true]
        ]);
        assert.equal(joined.canOpen, true);
        assert.equal(joined.nextWhy, '');
        assert.equal(joined.canClose, false);
    });

    it('keeps its games apart: a Sneakle code is no room of Miroir, and the other way round', async () => {
        const { db, code } = await room();
        const sneak = await startSneakRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        await refuses(state(db, 'ana', sneak.code), 404, 'no_room');
        assert.equal(await readRoom(db, 'ana', sneak.code, DAY), null);
        assert.equal(await readRoom(db, 'stranger', sneak.code, DAY, { missKey: 'k' }), null, 'a stranger learns nothing of another game’s room');
        await refuses(openRound(db, null, { userId: 'ana', code: sneak.code, day: DAY }), 404, 'no_room');
        await refuses(joinRoom(db, { userId: 'cleo', code: 'ZZZZZ', day: DAY }), 404, 'no_room');
        assert.equal(await readRoom(db, 'stranger', 'ZZZZZ', DAY, { missKey: 'k' }), null);
        assert.ok(code);
    });

    it('opens a round in the first mirror with the day’s word and letter, and Gulliver brings three of the day’s pool without a model being asked', async () => {
        const { db, code } = await room();
        const ai = fakeAi();
        const opened = await open(db, 'bo', code, ai);
        assert.equal(opened.status, 'writing');
        assert.equal(opened.round.no, 1);
        assert.equal(opened.round.day, DAY);
        assert.equal(opened.round.mirror, 'count');
        assert.deepEqual(opened.round.terms, TERMS);
        assert.equal(opened.round.his, true);
        assert.equal(ai.calls.length, 0, 'the pool was written by the night; nothing is asked of a model');
        const kept = db.rows('SELECT text FROM miroir_room_lines WHERE round_id = ? AND user_id = ? ORDER BY place', opened.round.id, GULLIVER).map((row) => String(row.text));
        assert.deepEqual(kept, gulliversLines(code, 'count', 0));
        assert.equal(roundRow(db, code).window, 0);
        // While the lines are being written nobody sees another's, Gulliver's with them.
        assert.equal(opened.round.pool.length, 0);
        assert.deepEqual(opened.round.poems, []);
        assert.deepEqual(opened.round.players.map((one) => [one.name, one.wrote, one.made, one.voted]), [
            ['ANA', false, false, false],
            ['BO', false, false, false]
        ]);
        assert.equal(opened.canClose, false, 'bo does not run the room');
        assert.equal((await state(db, 'ana', code)).canClose, true);
    });

    it('brings Gulliver’s lines from the next window of the pool the fourth time a mirror comes', async () => {
        const { db, code } = await room();
        await open(db, 'ana', code);
        await write(db, 'ana', code, roundRow(db, code).id, linesOfPlayer('count', 0));
        await write(db, 'bo', code, roundRow(db, code).id, linesOfPlayer('count', 1));
        // The writing closed by itself when the last lines came.
        await close(db, 'ana', code);
        await close(db, 'ana', code);
        const fourth = await roundOf(db, code, 'count');
        assert.equal(fourth.round.no, 4);
        assert.equal(fourth.round.mirror, 'count');
        assert.equal(roundRow(db, code).window, 1);
        const kept = db.rows('SELECT text FROM miroir_room_lines WHERE round_id = ? AND user_id = ? ORDER BY place', fourth.round.id, GULLIVER).map((row) => String(row.text));
        assert.deepEqual(kept, gulliversLines(code, 'count', 1));
        assert.notDeepEqual(kept, gulliversLines(code, 'count', 0));
    });

    it('goes on without Gulliver when there is no pool and no engine, or the pool is too short for his window; a model that fails is asked its three times and no more', async () => {
        const { db, code } = await room(['ana', 'bo'], { pools: [] });
        const bare = await openRound(db, null, { userId: 'ana', code, day: DAY });
        assert.equal(bare.round?.his, false);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM miroir_room_lines')[0].n, 0);

        // A pool too short for his window brings nothing, and asks nothing.
        const short = await room(['ana', 'bo'], { pools: [] });
        addPool(short.db, { lines: SIX.slice(0, 1) });
        const quiet = fakeAi();
        const thin = await open(short.db, 'ana', short.code, quiet);
        assert.equal(quiet.calls.length, 0);
        assert.equal(thin.round?.his, false, 'his three places are three, and the pool holds one line');

        const other = await room(['ana', 'bo'], { pools: [] });
        const stubborn = fakeAi([new Error('the model is asleep'), new Error('the model is asleep'), new Error('the model is asleep')]);
        await open(other.db, 'ana', other.code, stubborn);
        assert.equal(stubborn.calls.length, MIROIR.attempts);
    });
});

// ── The lines ───────────────────────────────────────────────────────────

describe('three lines under the mirror', () => {
    it('are held to the mirror by the code again, one that does not hold is refused with which and why, and two that are one line are one', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await refuses(write(db, 'ana', code, 'no-such-round', linesOfPlayer('count')), 404, 'no_round');
        await refuses(write(db, 'cleo', code, round.id, linesOfPlayer('count')), 403, 'not_a_member');
        await refusesBecause(write(db, 'ana', code, round.id, ['one two three four five', SIX[0], SIX[1]]), 'line_refused', '1:words');
        await refusesBecause(write(db, 'ana', code, round.id, [SIX[0], 'one two three four five', SIX[1]]), 'line_refused', '2:words');
        // Two lines of one player that differ only in case or accents are one.
        await refusesBecause(write(db, 'ana', code, round.id, ['À b c d e f', 'à b c d e f', SIX[0]]), 'line_refused', '2:again');
        await refuses(write(db, 'ana', code, round.id, ['a b c d e f', 'a b c d e f']), 400, 'bad_lines');
        await refuses(write(db, 'ana', code, round.id, ['a b c d e f', '', 'a b c d e f']), 400, 'bad_lines');
        await refuses(write(db, 'ana', code, round.id, 'not a list'), 400, 'bad_lines');
        const sent = await write(db, 'ana', code, round.id, [`  ${SIX[0]}  `, SIX[1], 'À b c d e f']);
        assert.deepEqual(sent.round.mine.lines, [SIX[0], SIX[1], 'À b c d e f']);
        await refuses(write(db, 'ana', code, round.id, linesOfPlayer('count', 1)), 409, 'already_sent');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM miroir_room_lines WHERE round_id = ? AND user_id = ?', round.id, 'ana')[0].n, 3);
    });

    it('are held to each mirror’s own rule: the day’s word to begin with, and the day’s letter left out', async () => {
        const { db, code } = await room();
        const first = await roundOf(db, code, 'first');
        assert.equal(first.round.mirror, 'first');
        await refusesBecause(write(db, 'ana', code, first.round.id, [`${TERMS.first} the kettle cools on the stove 0`, `Not ${TERMS.first} at all 0`, SIX[0]]), 'line_refused', '2:first');
        await write(db, 'ana', code, first.round.id, linesOfPlayer('first', 0));
        await close(db, 'ana', code);
        await close(db, 'ana', code);
        await close(db, 'ana', code);

        const lipogram = await roundOf(db, code, 'lipogram');
        assert.equal(lipogram.round.mirror, 'lipogram');
        const withLetter = `${TERMS.forbidden} ${without(1)}`;
        assert.equal(checkLine(withLetter, 'lipogram', TERMS).reason, 'letter');
        await refusesBecause(write(db, 'ana', code, lipogram.round.id, [linesOfPlayer('lipogram', 0)[0], withLetter, linesOfPlayer('lipogram', 0)[2]]), 'line_refused', '2:letter');
        const held = await write(db, 'ana', code, lipogram.round.id, linesOfPlayer('lipogram', 0));
        assert.deepEqual(held.round.mine.lines, linesOfPlayer('lipogram', 0));
    });
});

// ── The phases ──────────────────────────────────────────────────────────

describe('the phases of a round', () => {
    it('close by themselves when every player with the room open has done what they ask, and never before', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        const afterAna = await write(db, 'ana', code, round.id, linesOfPlayer('count', 0));
        assert.equal(afterAna.status, 'writing');
        assert.deepEqual(afterAna.round.players.map((one) => [one.name, one.wrote]), [
            ['ANA', true],
            ['BO', false],
            ['CLEO', false]
        ]);
        const afterBo = await write(db, 'bo', code, round.id, linesOfPlayer('count', 1));
        assert.equal(afterBo.status, 'writing', 'cleo’s page is open and she has not written');
        assert.equal(afterBo.round.pool.length, 0, 'and nobody’s lines are seen while the writing lasts');
        assert.deepEqual(afterBo.round.mine.lines, linesOfPlayer('count', 1), 'only one’s own');
        // A player whose page has been quiet for a while does not hold the round.
        gone(db, 'cleo');
        const made = await state(db, 'ana', code);
        assert.equal(made.status, 'assembling');
        assert.equal(made.canClose, true);
        const size = made.round.pool.length;
        assert.equal(size, ROOM.poem + ROOM.linesEach, 'six of the players and three of Gulliver');
        assert.deepEqual([...made.round.pool.map((one) => one.text)].sort(), [...linesOfPlayer('count', 0), ...linesOfPlayer('count', 1), ...gulliversLines(code, 'count', 0)].sort());
        assert.ok(made.round.pool.every((one) => one.by === null), 'no line has a name while the poems are made');
        assert.equal(made.round.pool.filter((one) => one.mine).length, 3, 'one’s own are known to be one’s own');
        assert.deepEqual(made.round.poems, [], 'Gulliver’s poem is kept, and is not seen yet');
        assert.deepEqual(db.rows('SELECT user_id FROM miroir_room_poems WHERE round_id = ?', round.id).map((row) => String(row.user_id)), [GULLIVER]);
        assert.equal(made.round.mine.poem, null);

        // A poem is six places of the pool as it is shown, each taken once; whoever wrote nothing may make one all the same.
        await refuses(poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4]), 400, 'bad_order');
        await refuses(poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 4]), 400, 'bad_order');
        await refuses(poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, size]), 400, 'bad_order');
        await refuses(poem(db, 'stranger', code, round.id, [0, 1, 2, 3, 4, 5]), 403, 'not_a_member');
        const mine = await poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]);
        assert.equal(mine.status, 'assembling', 'bo has not made a poem');
        assert.deepEqual(mine.round.mine.poem, [0, 1, 2, 3, 4, 5]);
        await refuses(poem(db, 'ana', code, round.id, [5, 4, 3, 2, 1, 0]), 409, 'already_sent');
        await poem(db, 'bo', code, round.id, [8, 7, 6, 5, 4, 3]);
        const toVote = await state(db, 'ana', code);
        assert.equal(toVote.status, 'voting', 'cleo is away: nobody waits for her');
        await refuses(poem(db, 'cleo', code, round.id, [2, 4, 6, 8, 0, 1]), 409, 'round_closed');
    });

    it('show every poem with every line credited only from the voting on, hide the votes until the round is over, and end when every player has voted', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        await written(db, code, { round }, ['ana', 'bo', 'cleo']);
        await poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, round.id, [1, 2, 3, 4, 5, 6]);
        await poem(db, 'cleo', code, round.id, [2, 3, 4, 5, 6, 7]);
        const view = await state(db, 'ana', code);
        assert.equal(view.status, 'voting');
        assert.equal(view.round.pool.length, 4 * ROOM.linesEach, 'three players’ lines and Gulliver’s');
        assert.ok(view.round.pool.every((one) => typeof one.by === 'string'), 'every line is credited from the voting on');
        assert.deepEqual(view.round.poems.map((one) => one.by).sort(), ['ANA', 'BO', 'CLEO', 'Gulliver']);
        const his = view.round.poems.find((one) => one.by === 'Gulliver');
        assert.equal(his?.places.length, MIROIR.poem);
        assert.deepEqual(his?.places.slice(0, 3), view.round.pool.map((line, at) => (line.by === 'Gulliver' ? at : -1)).filter((at) => at >= 0), 'Gulliver’s poem holds his three lines as they stand in the pool, and then the first of the others');
        assert.deepEqual(view.round.votes, [], 'the votes are nobody’s to see while the voting lasts');
        assert.deepEqual(view.round.points, []);
        assert.deepEqual(view.round.leaders, []);

        const mine = view.round.poems.find((one) => one.mine);
        const gullivers = view.round.poems.find((one) => one.by === 'Gulliver');
        const bos = view.round.poems.find((one) => one.by === 'BO');
        const myLine = view.round.pool.find((one) => one.mine);
        const bosLine = view.round.pool.find((one) => one.by === 'BO');
        await refuses(vote(db, 'cleo', code, 'no-such-round', gullivers.id, null), 404, 'no_round');
        await refuses(vote(db, 'ana', code, round.id, null, null), 400, 'no_vote');
        await refuses(vote(db, 'ana', code, round.id, mine.id, null), 400, 'own_vote');
        await refuses(vote(db, 'ana', code, round.id, gullivers.id, myLine.id), 400, 'own_vote');
        await refuses(vote(db, 'ana', code, round.id, 'no-such-poem', null), 400, 'bad_vote');
        await refuses(vote(db, 'ana', code, round.id, null, 99999), 400, 'bad_vote');
        const voted = await vote(db, 'ana', code, round.id, gullivers.id, bosLine.id);
        assert.equal(voted.status, 'voting');
        assert.deepEqual(voted.round.mine.votes, { poem: gullivers.id, line: bosLine.id });
        // It may be changed while the voting lasts.
        const changed = await vote(db, 'ana', code, round.id, null, bosLine.id);
        assert.deepEqual(changed.round.mine.votes, { poem: null, line: bosLine.id });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM miroir_room_votes WHERE round_id = ?', round.id)[0].n, 1, 'a vote changed takes the first one’s place');
        await vote(db, 'ana', code, round.id, gullivers.id, bosLine.id);
        await vote(db, 'bo', code, round.id, gullivers.id, myLine.id);
        assert.equal(roundRow(db, code).phase, 'voting', 'cleo has not voted');
        await vote(db, 'cleo', code, round.id, bos.id, myLine.id);

        // The round is over: the votes are read, and the points counted from them.
        const over = await state(db, 'ana', code);
        assert.equal(over.status, 'done');
        assert.deepEqual(over.round.points.map((one) => [one.name, one.points, one.mine]), [
            ['Gulliver', 4, false],
            ['BO', 3, false],
            ['ANA', 2, true],
            ['CLEO', 0, false]
        ]);
        assert.deepEqual(over.round.leaders, ['Gulliver']);
        assert.deepEqual(over.round.votes, [
            { voter: 'ANA', poem: 'Gulliver', line: 'BO', poemId: gullivers.id, lineId: bosLine.id },
            { voter: 'BO', poem: 'Gulliver', line: 'ANA', poemId: gullivers.id, lineId: myLine.id },
            { voter: 'CLEO', poem: 'BO', line: 'ANA', poemId: bos.id, lineId: myLine.id }
        ]);
        assert.equal(over.round.his, true);
        assert.equal(over.canClose, false);
        assert.equal(over.canOpen, true);
        assert.equal(over.nextWhy, '');
        assert.deepEqual(over.tally.map((one) => [one.name, one.points, one.rounds, one.mine]), [
            ['Gulliver', 4, 1, false],
            ['BO', 3, 0, false],
            ['ANA', 2, 0, true],
            ['CLEO', 0, 0, false]
        ]);
        assert.deepEqual(over.earlier, []);
        // Nothing more is sent to a round that is over.
        await refuses(vote(db, 'ana', code, round.id, gullivers.id, null), 409, 'round_closed');
        await refuses(poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]), 409, 'round_closed');
        await refuses(write(db, 'ana', code, round.id, linesOfPlayer('count', 2)), 409, 'round_closed');
    });

    it('give nobody a round nobody voted in, and tell the others what was sent to the phases', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await written(db, code, { round }, ['ana', 'bo']);
        await poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, round.id, [5, 4, 3, 2, 1, 0]);
        await close(db, 'ana', code);
        const over = await state(db, 'ana', code);
        assert.equal(over.status, 'done');
        assert.deepEqual(over.round.points.map((one) => [one.name, one.points]), [
            ['ANA', 0],
            ['BO', 0],
            ['Gulliver', 0]
        ]);
        assert.deepEqual(over.round.leaders, []);
        assert.deepEqual(over.round.votes, []);
        assert.deepEqual(over.tally.map((one) => [one.name, one.points, one.rounds]), [
            ['ANA', 0, 0],
            ['BO', 0, 0],
            ['Gulliver', 0, 0]
        ]);
        assert.equal(over.round.poems.length, 3);
    });

    it('let whoever runs the room close a phase whatever is done, one at a time, and never the writing on fewer lines than a poem is made of', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'bo', code);
        await refuses(close(db, 'bo', code), 403, 'not_host');
        await refuses(close(db, 'cleo', code), 403, 'not_a_member');
        // Gulliver's three alone are not a poem.
        await refuses(close(db, 'ana', code), 409, 'nobody_wrote');
        assert.equal(roundRow(db, code).phase, 'writing');
        await write(db, 'ana', code, round.id, linesOfPlayer('count', 0));
        const assembling = await close(db, 'ana', code);
        assert.equal(assembling.status, 'assembling', 'bo never wrote, and the round goes on without his lines');
        assert.equal(assembling.round.pool.length, MIROIR.poem);
        assert.equal(assembling.canClose, true);
        const voting = await close(db, 'ana', code);
        assert.equal(voting.status, 'voting', 'one phase at a time');
        assert.deepEqual(voting.round.poems.map((one) => one.by), ['Gulliver']);
        // Ana may vote for Gulliver's poem: the only one that is not hers.
        await vote(db, 'ana', code, round.id, voting.round.poems[0].id, voting.round.pool.find((one) => one.by === 'Gulliver')?.id ?? null);
        const done = await close(db, 'ana', code);
        assert.equal(done.status, 'done');
        assert.deepEqual(done.round.points.map((one) => [one.name, one.points]), [
            ['Gulliver', 3],
            ['ANA', 0],
            ['BO', 0]
        ]);
        assert.equal(done.canClose, false);
        await refuses(close(db, 'ana', code), 409, 'no_round');
    });

    it('are opened by two with the room open at least, and no more than twelve rounds a day', async () => {
        const { db, code } = await room(['ana']);
        await refuses(open(db, 'ana', code), 409, 'nobody_here');
        addUser(db, 'bo', { name: 'BO' });
        await joinRoom(db, { userId: 'bo', code, day: DAY });
        const first = await open(db, 'bo', code);
        assert.equal(first.round.no, 1);
        // The round under way has to end before another opens.
        await refuses(open(db, 'ana', code), 409, 'round_open');
        await write(db, 'ana', code, first.round.id, linesOfPlayer('count', 0));
        for (let step = 0; step < 3; step++) await close(db, 'ana', code);
        // Eleven more, written straight to the table.
        const roomId = roomIdOf(db, code);
        for (let no = 2; no <= ROOM.roundsPerDay; no++) {
            db.prepare("INSERT INTO miroir_rounds (id, room_id, round_no, day, mirror, terms, phase) VALUES (?, ?, ?, ?, ?, ?, 'done')").bind(`round-${no}`, roomId, no, DAY, mirrorOfRound(no), '{}').run();
        }
        const full = await state(db, 'ana', code);
        assert.equal(full.status, 'done');
        assert.equal(full.canOpen, false);
        assert.equal(full.nextWhy, 'limit');
        assert.equal(full.round.no, ROOM.roundsPerDay);
        await refuses(open(db, 'ana', code), 429, 'too_many_rounds');
        // Tomorrow is another day.
        addPool(db, { day: TOMORROW, mirror: mirrorOfRound(ROOM.roundsPerDay + 1) });
        const tomorrow = await open(db, 'ana', code, fakeAi(), TOMORROW);
        assert.equal(tomorrow.round.no, ROOM.roundsPerDay + 1);
        assert.equal(tomorrow.round.day, TOMORROW);
        assert.equal(tomorrow.round.mirror, mirrorOfRound(ROOM.roundsPerDay + 1));
        assert.equal(tomorrow.round.his, true);
        assert.deepEqual(tomorrow.round.terms, miroirTerms(TOMORROW, 'en'));
    });

    it('take the next of the day’s mirrors, round after round, and keep the day’s table and the rounds before', async () => {
        const { db, code } = await room();
        const first = await open(db, 'ana', code);
        await written(db, code, first, ['ana', 'bo']);
        await poem(db, 'ana', code, first.round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, first.round.id, [0, 1, 2, 3, 4, 5]);
        const inVote = await state(db, 'ana', code);
        assert.equal(inVote.status, 'voting');
        await vote(db, 'ana', code, first.round.id, inVote.round.poems.find((one) => one.by === 'BO')?.id ?? null, null);
        await vote(db, 'bo', code, first.round.id, inVote.round.poems.find((one) => one.by === 'ANA')?.id ?? null, null);
        const second = await open(db, 'bo', code);
        assert.equal(second.round.no, 2);
        assert.equal(second.round.mirror, 'first');
        assert.deepEqual(second.round.terms, TERMS);
        assert.deepEqual(second.earlier, [{ no: 1, mirror: 'count', leaders: ['ANA', 'BO'], points: 2 }]);
        assert.deepEqual(second.tally.map((one) => [one.name, one.points, one.rounds]), [
            ['ANA', 2, 1],
            ['BO', 2, 1],
            ['Gulliver', 0, 0]
        ]);
    });

    it('carry a round of another day to its end in one ask, and end one that never had lines enough without a poem', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await write(db, 'ana', code, round.id, linesOfPlayer('count', 0));
        await write(db, 'bo', code, round.id, linesOfPlayer('count', 1));
        db.prepare('UPDATE miroir_rounds SET day = ? WHERE id = ?').bind(YESTERDAY, round.id).run();
        const carried = await state(db, 'bo', code);
        assert.equal(carried.status, 'done', 'writing, assembling and voting, all in the first ask');
        assert.equal(carried.round.pool.length, MIROIR.poem + ROOM.linesEach, 'the whole pool is kept');
        assert.equal(carried.round.poems.length, 1, 'Gulliver’s poem was kept as the writing closed');
        assert.deepEqual(carried.tally, [], 'and it is not today’s table');
        assert.equal((await listRooms(db, 'ana', DAY))[0].status, 'idle');
        const today = await open(db, 'ana', code);
        assert.equal(today.round.no, 2);
        assert.equal(today.round.day, DAY);

        // A round of another day that never had six lines is over without a poem.
        await refuses(close(db, 'ana', code), 409, 'nobody_wrote');
        db.prepare('UPDATE miroir_rounds SET day = ? WHERE id = ?').bind(YESTERDAY, today.round.id).run();
        const ended = await state(db, 'ana', code);
        assert.equal(ended.status, 'done');
        assert.equal(ended.round.pool.length, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM miroir_room_poems WHERE round_id = ?', today.round.id)[0].n, 0);
        assert.equal((await open(db, 'ana', code)).round.no, 3);
    });
});

// ── Whoever runs the room, and who is in it ─────────────────────────────

describe('whoever runs the room, and who is in it', () => {
    it('takes a player out at any moment; what they sent stays, and they may come back with the code', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        await write(db, 'bo', code, round.id, linesOfPlayer('count', 1));
        await refuses(kick(db, 'bo', code, 'cleo'), 403, 'not_host');
        await refuses(kick(db, 'ana', code, 'nobody'), 404, 'no_member');
        await refuses(kick(db, 'ana', code, 'ana'), 400, 'bad_target');
        await kick(db, 'ana', code, 'cleo');
        await refuses(state(db, 'cleo', code), 403, 'not_a_member');
    });

    it('keeps what a player sent in the round when they are taken out, and lets them in again with the code', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        await write(db, 'ana', code, round.id, linesOfPlayer('count', 0));
        await write(db, 'bo', code, round.id, linesOfPlayer('count', 1));
        await write(db, 'cleo', code, round.id, linesOfPlayer('count', 2));
        await kick(db, 'ana', code, 'cleo');
        const view = await state(db, 'ana', code);
        assert.equal(view.status, 'assembling', 'everybody with the room open has written');
        assert.equal(view.round.pool.length, 4 * ROOM.linesEach, 'three players’ lines and Gulliver’s stay in the pool');
        assert.deepEqual(view.members.map((one) => one.name), ['ANA', 'BO']);
        assert.equal(view.round.players.length, 2);
        // She comes back with the code, and is waited for from whatever the round asks then.
        const back = await joinRoom(db, { userId: 'cleo', code, day: DAY });
        assert.equal(back.status, 'assembling');
        assert.equal(back.round.mine.lines.some(Boolean), true, 'what she wrote is still hers');
        await poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'cleo', code, round.id, [0, 1, 2, 3, 4, 5]);
        await vote(db, 'cleo', code, round.id, (await state(db, 'cleo', code)).round.poems.find((one) => one.by === 'BO')?.id ?? null, null);
        // Taken out again after voting: her vote stays in the round.
        await kick(db, 'ana', code, 'cleo');
        await vote(db, 'bo', code, round.id, (await state(db, 'bo', code)).round.poems.find((one) => one.by === 'ANA')?.id ?? null, null);
        await close(db, 'ana', code);
        const over = await state(db, 'ana', code);
        assert.equal(over.status, 'done');
        assert.equal(over.round.votes.length, 2);
        assert.deepEqual(over.round.votes.map((one) => one.voter), ['CLEO', 'BO']);
        assert.deepEqual(over.round.points.map((one) => [one.name, one.points]), [
            ['ANA', 2],
            ['BO', 2],
            ['CLEO', 0],
            ['Gulliver', 0]
        ]);
        assert.ok(over.tally.some((one) => one.name === 'CLEO'), 'and she is on the day’s table');
    });

    it('is handed to another by whoever runs it, and taken from whoever ran it and left', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        await refuses(hand(db, 'bo', code, 'cleo'), 403, 'not_host');
        await refuses(hand(db, 'ana', code, 'nobody'), 404, 'no_member');
        await refuses(hand(db, 'ana', code, 'ana'), 409, 'already_host');
        const handed = await hand(db, 'ana', code, 'cleo');
        assert.equal(handed.host, false);
        assert.equal(handed.canTakeHost, false, 'cleo’s page is open');
        assert.deepEqual(handed.members.map((one) => [one.name, one.host]), [
            ['ANA', false],
            ['BO', false],
            ['CLEO', true]
        ]);
        // Whoever ran it and has not been seen for a while loses it to whoever takes it.
        gone(db, 'cleo');
        const boSees = await state(db, 'bo', code);
        assert.equal(boSees.canTakeHost, true);
        await refuses(makeHost(db, { userId: 'bo', code, target: 'ana', day: DAY }), 403, 'not_host');
        const taken = await makeHost(db, { userId: 'bo', code, day: DAY });
        assert.equal(taken.host, true);
        await refuses(hand(db, 'cleo', code, 'bo'), 403, 'not_host');
    });

    it('is left for good by whoever leaves, with what they sent staying in its round', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await write(db, 'bo', code, round.id, linesOfPlayer('count', 1));
        await leaveRoom(db, { userId: 'bo', code, day: DAY });
        await refuses(state(db, 'bo', code), 403, 'not_a_member');
        await refuses(leaveRoom(db, { userId: 'bo', code, day: DAY }), 403, 'not_a_member');
        const view = await state(db, 'ana', code);
        assert.deepEqual(view.members.map((one) => one.name), ['ANA']);
        await write(db, 'ana', code, round.id, linesOfPlayer('count', 0));
        const made = await state(db, 'ana', code);
        assert.equal(made.status, 'assembling', 'bo is gone: nobody waits for him');
        assert.ok(linesOfPlayer('count', 1).every((line) => made.round.pool.some((one) => one.text === line)), 'his lines are in the pool all the same');
        assert.ok(made.round.pool.every((one) => one.by === null), 'and no line has a name while the poems are made');
        assert.deepEqual(await listRooms(db, 'bo', DAY), []);
    });
});

// ── The ways in ─────────────────────────────────────────────────────────

describe('the ways in', () => {
    it('tell a stranger only enough to decide to join, and a member everything', async () => {
        const { db, code } = await room();
        const outside = await readRoom(db, 'stranger', code, DAY, { missKey: 'a-stranger' });
        assert.equal(outside?.view, null);
        assert.deepEqual(outside?.preview, { locale: 'en', members: 2, full: false, status: 'idle' });
        await open(db, 'ana', code);
        const playing = await readRoom(db, null, code, DAY, { missKey: 'a-stranger' });
        assert.equal(playing?.preview?.status, 'writing');
        const inside = await readRoom(db, 'ana', code, DAY);
        assert.equal(inside?.view?.status, 'writing');
        assert.equal(inside?.preview, null);
    });

    it('list, for the door, the rooms of Miroir the player is in with how the latest round stands, and none of another game', async () => {
        const { db, code } = await room();
        await startSneakRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        assert.deepEqual(await listRooms(db, 'ana', DAY), [{ code, locale: 'en', members: 2, status: 'idle' }]);
        await open(db, 'ana', code);
        assert.equal((await listRooms(db, 'ana', DAY))[0].status, 'writing');
        db.prepare('UPDATE miroir_rounds SET day = ? WHERE room_id = ?').bind(YESTERDAY, roomIdOf(db, code)).run();
        assert.equal((await listRooms(db, 'ana', DAY))[0].status, 'idle', 'a round of an earlier day is over, whatever it says');
        assert.equal((await listRooms(db, 'ana', YESTERDAY))[0].status, 'writing');
    });

    it('let a guest play, and carry their room and what they sent to the account they open', async () => {
        const { db, code } = await room([GUEST, 'bo']);
        const { round } = await open(db, GUEST, code);
        await written(db, code, { round }, [GUEST, 'bo']);
        await poem(db, GUEST, code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, round.id, [5, 4, 3, 2, 1, 0]);
        await vote(db, GUEST, code, round.id, (await state(db, GUEST, code)).round.poems.find((one) => one.by === 'BO')?.id ?? null, null);
        await vote(db, 'bo', code, round.id, (await state(db, 'bo', code)).round.poems.find((one) => !one.mine && one.by !== 'Gulliver')?.id ?? null, null);
        addUser(db, 'ana', { name: 'ANA' });
        await claimAnonymousWork(db, GUEST, 'ana');
        for (const table of ['miroir_room_lines', 'miroir_room_poems', 'miroir_room_votes']) {
            assert.equal(db.rows(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, GUEST)[0].n, 0, table);
        }
        const member = await state(db, 'ana', code);
        assert.equal(member.host, true, 'the room the guest ran is run by the member');
        assert.equal(member.status, 'done');
        assert.equal(member.round.mine.lines.some(Boolean), true);
        assert.deepEqual(member.round.mine.poem, [0, 1, 2, 3, 4, 5]);
        assert.equal(member.round.mine.votes?.poem !== null, true);
        assert.deepEqual(member.tally.map((one) => [one.name, one.points, one.mine]), [
            ['ANA', 2, true],
            ['BO', 2, false],
            ['Gulliver', 0, false]
        ]);
    });

    it('keep the ways to the room to its eleven endpoints, and its tables to the one migration', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/miroir', import.meta.url)).sort(), ['again', 'keep', 'prepare', 'room', 'submit']);
        assert.deepEqual(readdirSync(new URL('../src/routes/api/miroir/room', import.meta.url)).sort(), ['close', 'host', 'join', 'kick', 'leave', 'open', 'poem', 'start', 'state', 'vote', 'write']);
        assert.deepEqual(readdirSync(new URL('../migrations', import.meta.url)).filter((file) => /^0030_/.test(file)), ['0030_miroir_rooms.sql']);
        const db = new SqliteD1();
        const columns = (/** @type {string} */ table) => db.rows(`PRAGMA table_info(${table})`).map((row) => String(row.name));
        assert.deepEqual(columns('miroir_rounds'), ['id', 'room_id', 'round_no', 'day', 'mirror', 'terms', 'window', 'gulliver', 'pool', 'phase', 'closed_at', 'created_at']);
        assert.deepEqual(columns('miroir_room_lines'), ['id', 'round_id', 'user_id', 'place', 'text', 'created_at']);
        assert.deepEqual(columns('miroir_room_poems'), ['id', 'round_id', 'user_id', 'places', 'created_at']);
        assert.deepEqual(columns('miroir_room_votes'), ['id', 'round_id', 'user_id', 'poem_id', 'line_id', 'created_at']);
        const unique = (/** @type {string} */ table) => db.rows(`PRAGMA index_list(${table})`).map((row) => String(row.name));
        assert.ok(unique('miroir_rounds').includes('miroir_rounds_room'));
        assert.ok(unique('miroir_room_lines').includes('miroir_room_lines_writer'));
        assert.ok(unique('miroir_room_poems').includes('miroir_room_poems_poet'));
        assert.ok(unique('miroir_room_votes').includes('miroir_room_votes_voter'));
    });
});

// ── Two asks that arrive together ───────────────────────────────────────

describe('what is written while its phase lasts', () => {
    it('makes one poem of two asks that arrive together, and tells the second it is sent already', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await written(db, code, { round }, ['ana', 'bo']);
        // Ana's other page sent its poem between this page's reading and its writing.
        const putBack = beforeTheWrite(db, "phase = 'assembling') ON CONFLICT (round_id, user_id) DO NOTHING", () => {
            db.db.prepare("INSERT INTO miroir_room_poems (id, round_id, user_id, places) VALUES ('ana-poem', ?, 'ana', '[0, 1, 2, 3, 4, 5]')").run(round.id);
        });
        try {
            await refuses(poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]), 409, 'already_sent');
        } finally {
            putBack();
        }
        assert.equal(db.rows("SELECT COUNT(*) AS n FROM miroir_room_poems WHERE user_id = 'ana'")[0].n, 1);
    });

    it('takes no vote that lands after the voting closed', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        await written(db, code, { round }, ['ana', 'bo', 'cleo']);
        await poem(db, 'ana', code, round.id, [0, 1, 2, 3, 4, 5]);
        await poem(db, 'bo', code, round.id, [1, 2, 3, 4, 5, 6]);
        await poem(db, 'cleo', code, round.id, [2, 3, 4, 5, 6, 7]);
        const view = await state(db, 'ana', code);
        assert.equal(view.status, 'voting');
        const gullivers = view.round.poems.find((one) => one.by === 'Gulliver');
        const bosLine = view.round.pool.find((one) => one.by === 'BO');
        // Whoever runs the room closed the voting between Ana's reading and her vote's writing.
        const putBack = beforeTheWrite(db, 'INSERT INTO miroir_room_votes', () => {
            db.db.prepare("UPDATE miroir_rounds SET phase = 'done' WHERE id = ?").run(round.id);
        });
        try {
            await refuses(vote(db, 'ana', code, round.id, gullivers.id, bosLine.id), 409, 'round_closed');
        } finally {
            putBack();
        }
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM miroir_room_votes')[0].n, 0, 'nothing was written');
    });
});
