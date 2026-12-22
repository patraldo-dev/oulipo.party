// Basta in a room, end to end on SQLite: node --test tests/basta-room.test.js
// The room and its code, a round opened by anyone with a letter nobody is
// told until the clock starts, the sheets each player closes and Gulliver
// reads once, the table made against the others at the table and his own
// sheet, rounds one after another, and whoever runs the room.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

import { BASTA_ROOM, CATEGORIES, LIVE_VARIANTS, alphabetOf, dailyLetter, forbiddenFor, forbiddenLetter, namedVariant, roomLetter, secondsOf } from '../src/lib/oulipo/basta-rules.js';
import { closeSheet, createRoom, joinRoom, kickPlayer, leaveRoom, listRooms, makeHost, openRound, readRoom, stateOf } from '../src/lib/server/basta-room.js';
import { readBastaEntry } from '../src/lib/server/basta.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { createRoom as startSneakRoom, listRooms as listSneakRooms, stateOf as sneakState } from '../src/lib/server/sneak.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

const DAY = '2026-12-12';
const TOMORROW = '2026-12-13';
const GUEST = 'anon:11111111-1111-4111-8111-111111111111';

// ── What the models answer ──────────────────────────────────────────────

/** Gulliver's scripted sheet for `letter`: a word a category, all beginning with it. @param {string} letter */
const sheetCall = (letter) => JSON.stringify(Object.fromEntries(CATEGORIES.map(({ id }, i) => [id, `${letter}${['ame', 'imal', 'ruit', 'lace', 'hing'][i]}`])));
/** A sheet of `count` answers that all stand, as Gulliver's verdicts come. @param {number} count */
const allStand = (count) => JSON.stringify({ v: Array.from({ length: count }, () => ({ ok: true })) });
/** The verdicts on Ana's sheet below: her thing is not a thing. */
const NO_THING = JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: true }, { ok: false, why: 'is not a thing' }] });
/** Gulliver’s words for a sheet of `variant` on a round of `letter`, each following the variant’s rule. @param {string} variant @param {string} letter */
function sheetFor(variant, letter) {
    switch (variant) {
        case 'relampago':
            return { name: `${letter}ame`, animal: `${letter}imal`, thing: `${letter}hing` };
        case 'sin-e':
            return { name: `${letter}ino`, animal: `${letter}onor`, fruit: `${letter}ojo`, place: `${letter}ugo`, thing: `${letter}izo` };
        case 'literario':
            return { hero: `${letter}licia`, verb: `${letter}mar`, five: `${letter}migo`, tongue: `${letter}lemán`, big: `${letter}utobús` };
        case 'al-reves':
            return { name: `ba${letter}`, animal: `bo${letter}`, fruit: `bu${letter}`, place: `bi${letter}`, thing: `be${letter}` };
        default:
            return Object.fromEntries(CATEGORIES.map(({ id }, i) => [id, `${letter}${['ame', 'imal', 'ruit', 'lace', 'hing'][i]}`]));
    }
}

/** A word that begins with another letter than `letter`. @param {string} letter */
const elsewhere = (letter) => (letter === 'Z' ? 'Aardvark' : 'Zebra');

/**
 * The sheets three players close on `letter`, with Gulliver's own in mind
 * (his name is the letter and «ame», his animal «imal», his fruit «ruit»):
 * alone at the table an answer is worth 10, shared with one other 5, with
 * two or more 0. What they take: Ana 15, Bo 30, Cleo 20, Gulliver 45.
 * @param {string} letter
 */
function scene(letter) {
    const word = (tail) => `${letter}${tail}`;
    return [
        // Her name is Bo's too; her animal is everybody's; her place is not of the letter, and scores nothing; her thing Gulliver will not let stand.
        { name: word('na'), animal: word('rmadillo'), fruit: word('pple'), place: elsewhere(letter), thing: word('x') },
        // His thing is the same word as Ana's, and stands: what she wrote invalidly counts for nobody.
        { name: word('na'), animal: word('rmadillo'), fruit: word('melon'), place: word('frica'), thing: word('x') },
        // Her fruit is Gulliver's own.
        { name: word('ilo'), animal: word('rmadillo'), fruit: word('ruit'), place: word('frica'), thing: '' }
    ];
}
/** His verdicts on his own sheet of five lines: all stand. */
const HIS_OWN = allStand(5);
/** The answers Gulliver gives, in the order they are asked for: his sheet, his reading of it, then the three readings (Ana, Bo, Cleo). @param {string} letter */
const sceneScript = (letter) => [sheetCall(letter), HIS_OWN, NO_THING, allStand(5), allStand(4)];

/** An engine that answers Gulliver's sheet for the letter the room's latest round drew, and lets all of it stand. @param {SqliteD1} db @param {string} code */
function sheetOnly(db, code) {
    /** @type {{ model: string, input: unknown }[]} */
    const calls = [];
    return {
        calls,
        /** @param {string} model @param {unknown} input */
        run: async (model, input) => {
            calls.push({ model, input });
            // The first call asks for his sheet; any other is the referee reading it.
            return { response: calls.length === 1 ? sheetCall(String(roundRow(db, code).letter)) : allStand(5) };
        }
    };
}

// ── The room, the round, the clock ──────────────────────────────────────

/** A room of Basta with its players, the first of them in it and running it. */
async function room(players = ['ana', 'bo', 'cleo']) {
    const db = new SqliteD1();
    for (const id of players) if (!id.startsWith('anon:')) addUser(db, id, { name: id.toUpperCase() });
    const started = await createRoom(db, { userId: players[0], locale: 'en', day: DAY });
    for (const id of players.slice(1)) await joinRoom(db, { userId: id, code: started.code, day: DAY });
    return { db, code: started.code };
}

const open = (db, id, code, variant = 'classico', ai = fakeAi(), extra = {}) => openRound(db, ai, { userId: id, code, variant, day: DAY, ...extra });
const state = (db, id, code, ai = fakeAi(), day = DAY) => stateOf(db, ai, { userId: id, code, day });
const close = (db, id, code, roundId, answers, seconds = 20) => closeSheet(db, fakeAi(), { userId: id, code, roundId, answers, seconds, day: DAY });
const kick = (db, id, code, target) => kickPlayer(db, fakeAi(), { userId: id, code, target, day: DAY });
const hand = (db, id, code, target) => makeHost(db, { userId: id, code, target, day: DAY });

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** The room's latest round, as the tables hold it. @param {SqliteD1} db @param {string} code */
const roundRow = (db, code) => db.rows('SELECT r.* FROM basta_room_rounds r JOIN sneak_rooms rm ON rm.id = r.room_id WHERE rm.code = ? ORDER BY r.round_no DESC LIMIT 1', code)[0];

/**
 * Put the latest round's clock where a test needs it: begun `started`
 * milliseconds ago, with `left` of it left.
 * @param {SqliteD1} db @param {string} code @param {number} started @param {number} left
 */
function setClock(db, code, started, left) {
    const now = Date.now();
    db.db
        .prepare('UPDATE basta_room_rounds SET starts_at = ?, ends_at = ? WHERE id = ?')
        .run(new Date(now - started).toISOString(), new Date(now + left).toISOString(), roundRow(db, code).id);
}
/** The clock has just begun. @param {SqliteD1} db @param {string} code */
const begun = (db, code) => setClock(db, code, 1000, 59000);
/** The clock stopped `ago` milliseconds ago. @param {SqliteD1} db @param {string} code @param {number} [ago] */
const stopped = (db, code, ago = 2000) => setClock(db, code, 60000 + ago, -ago);

/** Open the classic and begin its clock. @param {SqliteD1} db @param {string} code @param {string} [who] @returns {Promise<{ id: string, letter: string }>} */
async function roundBegun(db, code, who = 'ana') {
    await open(db, who, code);
    begun(db, code);
    return roundRow(db, code);
}

/** Close the three sheets of the scene. @param {SqliteD1} db @param {string} code @param {{ id: string, letter: string }} round @param {string[]} [players] */
async function closeScene(db, code, round, players = ['ana', 'bo', 'cleo']) {
    const sheets = scene(round.letter);
    for (const [i, id] of players.entries()) await close(db, id, code, round.id, sheets[i]);
}

/**
 * Let the round run out with nobody closing a sheet, and carry it to its table.
 * @param {SqliteD1} db @param {string} code @param {string} [who] @param {ReturnType<typeof fakeAi>} [ai]
 */
async function runOut(db, code, who = 'ana', ai = null) {
    const sheet = sheetFor(String(roundRow(db, code).variant), String(roundRow(db, code).letter));
    const engine = ai ?? fakeAi([JSON.stringify(sheet), allStand(Object.keys(sheet).length)]);
    setClock(db, code, 75000, -15000);
    return state(db, who, code, engine);
}

/** Move a player's last ask after the room some minutes back: their page has been quiet that long. @param {SqliteD1} db @param {string} id @param {number} [minutes] */
const gone = (db, id, minutes = 2) => db.db.prepare("UPDATE sneak_members SET seen_at = datetime('now', ?) WHERE user_id = ?").run(`-${minutes} minutes`, id);

/** What one sheet of a scored round took, by player. @param {Awaited<ReturnType<stateOf>>} view */
const scoresOf = (view) => Object.fromEntries((view.round?.table?.sheets ?? []).map((sheet) => [sheet.name, sheet.score]));

// ── The rules ───────────────────────────────────────────────────────────

describe('basta-rules: the letter of a round in a room', () => {
    it('gives a letter of the alphabet, and none of those to avoid while any other is left', () => {
        const alphabet = 'ABCDEF'.split('');
        for (let i = 0; i < 300; i++) assert.ok(alphabet.includes(roomLetter(alphabet, ['A', 'B'])));
        const seen = new Set();
        for (let i = 0; i < 600; i++) seen.add(roomLetter(alphabet, ['A', 'B']));
        assert.deepEqual([...seen].sort(), ['C', 'D', 'E', 'F'], 'the letters to avoid never come');
        // Every letter but one is to avoid: the one left comes out.
        for (let i = 0; i < 20; i++) assert.equal(roomLetter(alphabet, ['A', 'B', 'C', 'D', 'E']), 'F');
        // Nothing is left: the alphabet gives again, rather than nothing.
        const again = new Set();
        for (let i = 0; i < 600; i++) again.add(roomLetter(alphabet, alphabet));
        assert.ok(again.size > 1 && [...again].every((letter) => alphabet.includes(letter)));
    });

    it('forbids to a round of Sin E the letter the variant forbids, by the round’s own letter', () => {
        assert.equal(forbiddenFor('sin-e', 'D'), 'e');
        assert.equal(forbiddenFor('sin-e', 'E'), 'a');
        assert.equal(forbiddenFor('classico', 'E'), '');
        assert.equal(forbiddenFor('al-reves', 'E'), '');
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            for (const one of LIVE_VARIANTS) {
                const letter = dailyLetter(DAY, locale, one.id);
                assert.equal(forbiddenLetter(DAY, locale, one.id), forbiddenFor(one.id, letter), `${one.id} in ${locale}`);
            }
        }
    });
});

// ── The room ────────────────────────────────────────────────────────────

describe('a room of Basta', () => {
    it('starts with whoever opened it in it and running it, with no round yet; another enters with the code', async () => {
        const { db, code } = await room(['ana']);
        assert.match(code, /^[A-Z2-9]{5}$/);
        addUser(db, 'bo', { name: 'BO' });
        const alone = await state(db, 'ana', code);
        assert.equal(alone.status, 'idle');
        assert.equal(alone.round, null);
        assert.equal(alone.host, true);
        assert.equal(alone.canOpen, false);
        assert.equal(alone.nextWhy, 'alone');

        const joined = await joinRoom(db, { userId: 'bo', code, day: DAY });
        assert.deepEqual(joined.members.map((one) => [one.name, one.host, one.mine, one.here]), [
            ['ANA', true, false, true],
            ['BO', false, true, true]
        ]);
        assert.equal(joined.canOpen, true);
        assert.equal(joined.nextWhy, '');
    });

    it('keeps its games apart: a Sneakle code is no room of Basta, and the other way round', async () => {
        const { db, code } = await room();
        const sneak = await startSneakRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        await refuses(state(db, 'ana', sneak.code), 404, 'no_room');
        await refuses(joinRoom(db, { userId: 'bo', code: sneak.code, day: DAY }), 404, 'no_room');
        assert.equal(await readRoom(db, 'ana', sneak.code, DAY), null);
        await refuses(sneakState(db, 'ana', code, DAY), 404, 'no_room');
        assert.deepEqual((await listSneakRooms(db, 'ana', DAY)).map((one) => one.code), [sneak.code]);
        assert.deepEqual((await listRooms(db, 'ana', DAY)).map((one) => one.code), [code]);
        // The room Sneakle started counts towards the rooms a player may be in, as Basta's do.
        assert.equal(db.rows('SELECT game FROM sneak_rooms WHERE code = ?', sneak.code)[0].game, 'sneak');
        assert.equal(db.rows('SELECT game FROM sneak_rooms WHERE code = ?', code)[0].game, 'basta');
    });

    it('opens a round only with two players who have the room open, and gives a sheet to each of them', async () => {
        const { db, code } = await room(['ana']);
        await refuses(open(db, 'ana', code), 409, 'nobody_here');
        addUser(db, 'bo', { name: 'BO' });
        addUser(db, 'cleo', { name: 'CLEO' });
        await joinRoom(db, { userId: 'bo', code, day: DAY });
        await joinRoom(db, { userId: 'cleo', code, day: DAY });
        // Cleo's page has been quiet a while: the round opens without her.
        gone(db, 'cleo');

        const view = await open(db, 'bo', code);
        assert.equal(view.status, 'countdown');
        assert.equal(view.round?.no, 1);
        assert.equal(view.round?.variant, 'classico');
        assert.equal(view.round?.seconds, 60);
        assert.deepEqual(view.round?.players.map((one) => one.name), ['ANA', 'BO']);
        assert.equal(view.round?.inRound, true);
        assert.equal(view.members.find((one) => one.userId === 'cleo')?.playing, false);

        addUser(db, 'dora');
        await refuses(open(db, 'dora', code), 403, 'not_a_member');
        await refuses(open(db, 'bo', code, 'cadena'), 400, 'bad_variant');
        // The one who was away sees the round, and is not in it.
        const late = await state(db, 'cleo', code);
        assert.equal(late.round?.inRound, false);
        assert.equal(late.round?.mine, null);
    });

    it('gives no sheet to whoever comes in while a round is under way', async () => {
        const { db, code } = await room(['ana', 'bo']);
        await open(db, 'ana', code);
        const late = await joinRoom(db, { userId: 'cleo', code, day: DAY });
        assert.equal(late.status, 'countdown');
        assert.equal(late.round?.inRound, false);
        assert.deepEqual(late.round?.players.map((one) => one.name), ['ANA', 'BO']);
        assert.equal(late.canOpen, false);
    });

    it('tells the letter to nobody until the clock is about to start, and then to everybody', async () => {
        const { db, code } = await room();
        const before = await open(db, 'ana', code);
        const letter = String(roundRow(db, code).letter);
        assert.equal(before.round?.letter, '');
        assert.equal(before.round?.forbidden, '');
        assert.ok(!JSON.stringify(before).includes(`"letter":"${letter}"`) && !JSON.stringify(before).includes(`"${letter}…"`), 'the letter is in nothing the page is told');
        assert.equal(before.round?.endsAt - before.round?.startsAt, 60000, 'one clock, of the variant’s length');
        assert.ok(before.round.startsAt - before.now > BASTA_ROOM.countdownSeconds * 1000 - 1500, 'the countdown runs from the moment the round is opened');

        // Until the lead before the start it is still nobody's.
        setClock(db, code, -(BASTA_ROOM.leadMs + 200), 60000 + BASTA_ROOM.leadMs + 200);
        assert.equal((await state(db, 'bo', code)).round?.letter, '');
        // From just before the start it leaves the server, so that every page shows it at the start.
        setClock(db, code, -(BASTA_ROOM.leadMs - 400), 60000 + BASTA_ROOM.leadMs - 400);
        const told = await state(db, 'cleo', code);
        assert.equal(told.round?.letter, letter);
        assert.equal(told.status, 'countdown');
    });

    it('draws a letter of the variant’s alphabet, never the day’s letter, and never one the room gave earlier that day', async () => {
        const { db, code } = await room();
        const alphabet = alphabetOf(/** @type {import('../src/lib/oulipo/basta-rules.js').Variant} */ (namedVariant('classico')), 'en');
        const todays = dailyLetter(DAY, 'en', 'classico');
        const given = [];
        for (let round = 1; round <= 6; round++) {
            await open(db, ['ana', 'bo', 'cleo'][round % 3], code);
            const row = roundRow(db, code);
            assert.equal(Number(row.round_no), round);
            assert.ok(alphabet.includes(row.letter), `${row.letter} is not a letter of the classic in English`);
            given.push(String(row.letter));
            assert.notEqual(row.letter, todays);
            assert.equal((await runOut(db, code)).status, 'scored');
        }
        assert.equal(new Set(given).size, given.length, 'no letter twice in a day while the alphabet has others');
    });

    it('gives each variant its letters, its clock and its forbidden letter', async () => {
        const { db, code } = await room();
        for (const one of LIVE_VARIANTS) {
            const view = await open(db, 'ana', code, one.id);
            const row = roundRow(db, code);
            assert.equal(view.round?.variant, one.id);
            assert.ok(alphabetOf(one, 'en').includes(row.letter), `${one.id}: ${row.letter}`);
            assert.equal(Number(row.seconds), secondsOf(one));
            assert.equal(row.forbidden, forbiddenFor(one.id, row.letter));
            assert.equal((await runOut(db, code)).status, 'scored', `${one.id}: the round runs out`);
            assert.ok(db.rows('SELECT gulliver FROM basta_room_rounds WHERE id = ?', row.id)[0].gulliver.includes(`"${Object.keys(sheetFor(one.id, String(row.letter)))[0]}"`), `${one.id}: his sheet is of the variant`);
        }
    });
});

// ── The sheets ──────────────────────────────────────────────────────────

describe('the sheets of a round', () => {
    it('closes each player’s sheet when they send it, and keeps the first version', async () => {
        const { db, code } = await room();
        await open(db, 'ana', code);
        const round = roundRow(db, code);
        const [ana] = scene(String(round.letter));
        // Before the clock starts there is nothing to close.
        await refuses(close(db, 'ana', code, round.id, ana), 409, 'round_not_started');
        // Twenty seconds into the clock.
        setClock(db, code, 20000, 40000);

        const view = await close(db, 'ana', code, round.id, { ...ana, thing: `  ${round.letter}x!  ` }, 999);
        assert.equal(view.status, 'playing');
        assert.equal(view.round?.mine?.closed, true);
        assert.equal(view.round?.mine?.answers.name, ana.name);
        assert.equal(view.round?.mine?.answers.thing, `${round.letter}x`, 'what is typed is kept as the rules read it');
        const seconds = Number(view.round?.mine?.seconds);
        assert.ok(seconds >= 20 && seconds <= 21, `the round's own clock says how long the sheet took, twenty seconds in (got ${seconds})`);
        assert.deepEqual(view.round?.players.map((one) => [one.name, one.closed]), [
            ['ANA', true],
            ['BO', false],
            ['CLEO', false]
        ]);

        const again = await close(db, 'ana', code, round.id, { name: 'Somebody else' });
        assert.equal(again.round?.mine?.answers.name, ana.name, 'the first version is the sheet');
    });

    it('refuses a sheet from nobody in the round, from another room’s round, and after the grace', async () => {
        const { db, code } = await room(['ana', 'bo']);
        await open(db, 'ana', code);
        const round = roundRow(db, code);
        await joinRoom(db, { userId: 'cleo', code, day: DAY });
        await refuses(close(db, 'cleo', code, round.id, scene(String(round.letter))[2]), 409, 'not_in_round');
        await refuses(close(db, 'ana', code, 'no-such-round', scene('A')[0]), 404, 'no_round');
        begun(db, code);
        const [ana] = scene(String(round.letter));
        // Five seconds after the clock it is still taken — and never counted as longer than the clock, whatever the page says; eleven is too late.
        setClock(db, code, 65000, -5000);
        const late = await close(db, 'bo', code, round.id, scene(String(round.letter))[1], 1);
        assert.equal(late.round?.mine?.closed, true);
        assert.equal(late.round?.mine?.seconds, 60, 'no longer than the clock');
        setClock(db, code, 71000, -11000);
        await refuses(close(db, 'ana', code, round.id, ana), 409, 'round_closed');
    });

    it('takes no sheet once the round is being read', async () => {
        const { db, code } = await room(['ana', 'bo']);
        const round = await roundBegun(db, code);
        const [ana] = scene(round.letter);
        const sheet = () => db.rows('SELECT answers, closed_at FROM basta_room_sheets WHERE round_id = ? AND user_id = ?', round.id, 'ana')[0];

        // The round goes on to its reading between the looking and the writing: nothing lands, and nobody is told amiss.
        const prepare = db.prepare.bind(db);
        db.prepare = (query) => {
            const statement = prepare(query);
            if (!String(query).includes('UPDATE basta_room_sheets SET answers = ?')) return statement;
            return {
                bind: (...args) => {
                    const bound = statement.bind(...args);
                    return {
                        ...bound,
                        run: async () => {
                            db.db.prepare("UPDATE basta_room_rounds SET status = 'judging' WHERE id = ?").run(round.id);
                            return bound.run();
                        }
                    };
                }
            };
        };
        try {
            const view = await close(db, 'ana', code, round.id, ana);
            assert.equal(view.round?.mine?.closed, false);
        } finally {
            db.prepare = prepare;
        }
        assert.equal(sheet().answers, null);
        assert.equal(sheet().closed_at, null);

        // And refused outright, once the round is being read.
        await refuses(close(db, 'ana', code, round.id, ana), 409, 'round_closed');
    });
});

// ── Gulliver reads, and the table is made ───────────────────────────────

describe('the table of a round', () => {
    it('has Gulliver read every sheet once, and scores it against the others at the table and his own', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        const [ana, bo, cleo] = scene(round.letter);
        const first = await close(db, 'ana', code, round.id, ana);
        // What she is told holds nobody's words but her own, nor his, nor the table.
        assert.ok(!JSON.stringify(first).includes(bo.fruit) && !JSON.stringify(first).includes(cleo.name));
        assert.equal(first.round?.gulliver, null);
        assert.equal(first.round?.table, null);
        assert.deepEqual(first.round?.players.map((one) => Object.keys(one).sort()), [
            ['closed', 'mine', 'name', 'userId'],
            ['closed', 'mine', 'name', 'userId'],
            ['closed', 'mine', 'name', 'userId']
        ]);
        await close(db, 'bo', code, round.id, bo);
        await close(db, 'cleo', code, round.id, cleo);

        const ai = fakeAi(sceneScript(round.letter));
        stopped(db, code);
        const table = await state(db, 'cleo', code, ai);
        assert.equal(table.status, 'scored');
        assert.equal(ai.calls.length, 5, 'his sheet, his reading of it, and a reading of each of the three sheets');
        // He is asked only for what the code could not settle.
        const asked = String(ai.calls[2].input.messages.at(-1).content);
        assert.ok(asked.includes(ana.name) && asked.includes(ana.thing) && !asked.includes(ana.place));

        assert.deepEqual(
            table.round?.table?.standings.map((one) => [one.name, one.score, one.gulliver, one.unread]),
            [
                ['Gulliver', 45, true, false],
                ['BO', 30, false, false],
                ['CLEO', 20, false, false],
                ['ANA', 15, false, false]
            ]
        );
        // Her own sheet comes first, then the others in the order they entered the room.
        assert.deepEqual(table.round?.table?.sheets.map((one) => one.name), ['CLEO', 'ANA', 'BO']);
        assert.deepEqual(table.round?.mine?.rows.map((row) => [row.id, row.word, row.valid, row.others, row.points, row.gulliver, row.also]), [
            ['name', cleo.name, true, 0, 10, `${round.letter}ame`, []],
            ['animal', cleo.animal, true, 2, 0, `${round.letter}imal`, ['ANA', 'BO']],
            ['fruit', cleo.fruit, true, 1, 5, `${round.letter}ruit`, []],
            ['place', cleo.place, true, 1, 5, `${round.letter}lace`, ['BO']],
            ['thing', '', false, 0, 0, `${round.letter}hing`, []]
        ]);
        assert.equal(table.round?.mine?.score, 20);
        const theirs = table.round?.table?.sheets ?? [];
        const anas = theirs.find((one) => one.name === 'ANA');
        const bos = theirs.find((one) => one.name === 'BO');
        assert.deepEqual(anas?.rows.map((row) => [row.valid, row.fault, row.why, row.others, row.points]), [
            [true, '', '', 1, 5],
            [true, '', '', 2, 0],
            [true, '', '', 0, 10],
            [false, 'not_letter', '', 0, 0],
            [false, '', 'is not a thing', 0, 0]
        ]);
        assert.deepEqual(anas?.rows[0].also, ['BO']);
        // His thing is her word too, but hers did not stand: it counts for nobody.
        assert.deepEqual(bos?.rows[4] && [bos.rows[4].valid, bos.rows[4].others, bos.rows[4].points, bos.rows[4].also], [true, 0, 10, []]);
        assert.equal(bos?.score, 30);
        assert.deepEqual(table.round?.table?.gulliver?.rows.map((row) => [row.word, row.points, row.also]), [
            [`${round.letter}ame`, 10, []],
            [`${round.letter}imal`, 10, []],
            [`${round.letter}ruit`, 5, ['CLEO']],
            [`${round.letter}lace`, 10, []],
            [`${round.letter}hing`, 10, []]
        ]);
        assert.equal(table.round?.table?.gulliver?.score, 45);
        assert.deepEqual(table.round?.gulliver, sheetFor('classico', round.letter));
        assert.deepEqual(table.tally.map((one) => [one.name, one.score, one.rounds]), [
            ['Gulliver', 45, 1],
            ['BO', 30, 1],
            ['CLEO', 20, 1],
            ['ANA', 15, 1]
        ]);
        assert.equal(table.canOpen, true);
        assert.equal(table.earlier.length, 0);
        // Asking again changes nothing, and asks nothing.
        assert.equal((await state(db, 'ana', code, ai)).status, 'scored');
        assert.equal(ai.calls.length, 5);
    });

    it('has every sheet read once, however many pages ask at once', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        const ai = fakeAi(sceneScript(round.letter));
        const views = await Promise.all([state(db, 'ana', code, ai), state(db, 'bo', code, ai), state(db, 'cleo', code, ai)]);
        assert.equal(ai.calls.length, 5, 'his sheet once, his reading of it once, and each sheet once');
        for (const view of views) {
            assert.equal(view.status, 'scored');
            assert.deepEqual(scoresOf(view), { ANA: 15, BO: 30, CLEO: 20 });
        }
    });

    it('asks nothing of him for a sheet with nothing he must read', async () => {
        const { db, code } = await room(['ana', 'bo']);
        const round = await roundBegun(db, code);
        await close(db, 'ana', code, round.id, { name: elsewhere(round.letter), animal: '', fruit: '', place: '', thing: '' });
        await close(db, 'bo', code, round.id, { name: `${round.letter}ina`, animal: '', fruit: '', place: '', thing: '' });
        stopped(db, code);
        const ai = fakeAi([sheetCall(round.letter), HIS_OWN, allStand(1)]);
        const view = await state(db, 'ana', code, ai);
        assert.equal(view.status, 'scored');
        assert.equal(ai.calls.length, 3, 'his sheet, his reading of it, and Bo’s one answer');
        assert.deepEqual(scoresOf(view), { ANA: 0, BO: 10 });
    });

    it('asks him again for a sheet he does not answer, and after the third time lets it stand on what code settled', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);

        const one = await state(db, 'ana', code, fakeAi([sheetCall(round.letter), HIS_OWN, new Error('silence'), allStand(5), allStand(4)]));
        assert.equal(one.status, 'judging');
        assert.equal(one.round?.table, null);
        assert.equal(one.nextWhy, '');
        const two = await state(db, 'bo', code, fakeAi([new Error('silence')]));
        assert.equal(two.status, 'judging');
        const three = await state(db, 'cleo', code, fakeAi([new Error('silence')]));
        assert.equal(three.status, 'scored');

        const anas = three.round?.table?.sheets.find((one) => one.name === 'ANA');
        assert.equal(anas?.unread, true);
        assert.equal(anas?.score, 0, 'what he could not read does not stand');
        assert.deepEqual(anas?.rows.map((row) => row.valid), [false, false, false, false, false]);
        // Without her words at the table, Bo's and Cleo's are more their own.
        assert.deepEqual(scoresOf(three), { ANA: 0, BO: 40, CLEO: 25 });
        assert.deepEqual(three.round?.table?.standings.map((one) => [one.name, one.score, one.unread]), [
            ['Gulliver', 45, false],
            ['BO', 40, false],
            ['CLEO', 25, false],
            ['ANA', 0, true]
        ]);
    });

    it('makes the table as soon as every sheet is closed, though the clock goes on: there is nobody left to wait for', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        const [ana, bo, cleo] = scene(round.letter);
        const ai = fakeAi(sceneScript(round.letter));
        await close(db, 'ana', code, round.id, ana);
        assert.equal((await state(db, 'bo', code, ai)).status, 'playing', 'two sheets are still being written');
        await close(db, 'bo', code, round.id, bo);
        assert.equal((await state(db, 'bo', code, ai)).status, 'playing', 'one sheet is still being written');
        assert.equal((await state(db, 'cleo', code, ai)).round?.mine?.closed, false, 'hers is open, and her clock hers');
        await close(db, 'cleo', code, round.id, cleo);
        const table = await state(db, 'ana', code, ai);
        assert.equal(table.status, 'scored');
        assert.equal(ai.calls.length, 5, 'his sheet, his reading of it, and a reading of each of the three sheets');
        assert.deepEqual(
            table.round?.table?.standings.map((one) => [one.name, one.score]),
            [
                ['Gulliver', 45],
                ['BO', 30],
                ['CLEO', 20],
                ['ANA', 15]
            ]
        );
    });

    it('stores every sheet’s table before the round is called scored, so that a page asking in between is never given zeroes', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        /** Every statement the table cost, in its order. @type {string[]} */
        const said = [];
        const prepare = db.prepare.bind(db);
        db.prepare = (sql) => {
            said.push(String(sql));
            return prepare(sql);
        };
        const table = await state(db, 'ana', code, fakeAi(sceneScript(round.letter)));
        assert.equal(table.status, 'scored');
        const called = said.findIndex((sql) => /SET status = 'scored'/.test(sql));
        const sheetsStored = said.map((sql, i) => (/SET rows = \?/.test(sql) ? i : -1)).filter((i) => i >= 0);
        const hisStored = said.findIndex((sql) => /SET gulliver_score/.test(sql));
        assert.ok(sheetsStored.length === 3 && hisStored > -1 && called > Math.max(...sheetsStored) && called > hisStored, `the round is called scored at ${called}, the sheets stored at ${sheetsStored.join(', ')}, his at ${hisStored}`);
        assert.deepEqual(table.round?.table?.standings.map((one) => [one.name, one.score]), [
            ['Gulliver', 45],
            ['BO', 30],
            ['CLEO', 20],
            ['ANA', 15]
        ]);
        // Asked again, the table is left as it is.
        said.length = 0;
        assert.equal((await state(db, 'bo', code, fakeAi())).status, 'scored');
        assert.ok(!said.some((sql) => /SET rows = \?|SET status = 'scored'/.test(sql)), 'a table made is not made again');
    });

    it('makes the table as soon as the clock stops and every sheet is in, and waits for a sheet only until the grace is over', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        // One second after the clock, with every sheet in: no grace is waited for.
        stopped(db, code, 1000);
        assert.equal((await state(db, 'bo', code, fakeAi(sceneScript(round.letter)))).status, 'scored');

        // A round with a sheet still to come: the table waits for it until the grace is over.
        await open(db, 'ana', code, 'relampago');
        const fast = roundRow(db, code);
        begun(db, code);
        await close(db, 'ana', code, fast.id, { name: `${fast.letter}ina`, animal: '', thing: '' });
        setClock(db, code, 35000, -5000);
        const waiting = await state(db, 'ana', code);
        assert.equal(waiting.status, 'playing');
        assert.equal(waiting.round?.no, 2);
        // Within the grace the sheet is still taken.
        await close(db, 'bo', code, fast.id, { name: `${fast.letter}ino`, animal: '', thing: '' });
        setClock(db, code, 41000, -11000);
        const ai = fakeAi([JSON.stringify(sheetFor('relampago', String(fast.letter))), allStand(3), allStand(1), allStand(1)]);
        const table = await state(db, 'cleo', code, ai);
        assert.equal(table.status, 'scored');
        assert.equal(ai.calls.length, 4, 'his sheet, his reading of it, and the two sheets that came; Cleo’s never did, and he is not asked');
        const hers = table.round?.table?.sheets.find((one) => one.name === 'CLEO');
        assert.equal(hers?.closed, false);
        assert.equal(hers?.score, 0);
        assert.equal(hers?.unread, false);
        assert.deepEqual(table.earlier.map((one) => [one.no, one.variant, one.score]), [[1, 'classico', 20]]);
        assert.deepEqual(
            table.tally.map((one) => [one.name, one.score, one.rounds]),
            [
                ['BO', 40, 2],
                ['ANA', 25, 2],
                ['CLEO', 20, 2],
                ['Gulliver', 75, 2]
            ].sort((a, b) => b[1] - a[1])
        );
    });

    it('closes a round nobody finished when the room is asked after it, even of an earlier day', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        // Everybody left the page; a day later somebody comes back.
        gone(db, 'bo', 10);
        gone(db, 'cleo', 10);
        const view = await state(db, 'ana', code, fakeAi(sceneScript(round.letter).slice(0, 2)), TOMORROW);
        assert.equal(view.status, 'scored');
        assert.equal(view.round?.day, DAY);
        assert.deepEqual(scoresOf(view), { ANA: 0, BO: 0, CLEO: 0 });
        assert.equal(view.round?.table?.gulliver?.score, 50, 'his is the only sheet with a word on it');
        assert.deepEqual(view.tally, [], 'yesterday’s points are not today’s');
        assert.equal(view.canOpen, false);
        assert.equal(view.nextWhy, 'alone');
    });
});

// ── Gulliver at the table ───────────────────────────────────────────────

describe('Gulliver in a room', () => {
    it('writes his sheet behind the round, once, and shows it with the table and never before', async () => {
        const { db, code } = await room();
        const engine = sheetOnly(db, code);
        /** @type {Promise<unknown>[]} */
        const behind = [];
        const view = await openRound(db, /** @type {any} */ (engine), { userId: 'ana', code, variant: 'classico', day: DAY, inBackground: (work) => behind.push(work) });        assert.equal(view.round?.gulliver, null);
        await Promise.all(behind);
        assert.equal(engine.calls.length, 2, 'his sheet, and his reading of it');
        const round = roundRow(db, code);
        assert.equal(db.rows('SELECT gulliver FROM basta_room_rounds WHERE id = ?', round.id)[0].gulliver, sheetCall(String(round.letter)));
        assert.ok(db.rows('SELECT gulliver_verdicts FROM basta_room_rounds WHERE id = ?', round.id)[0].gulliver_verdicts.includes('"ok":true'), 'what he was let pass is kept');

        begun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        const ai = fakeAi(sceneScript(String(round.letter)).slice(2));
        const table = await state(db, 'bo', code, ai);
        assert.equal(table.status, 'scored');
        assert.equal(ai.calls.length, 3, 'his sheet, and its reading, were not asked for again');
        assert.equal(table.round?.table?.gulliver?.score, 45);
    });

    it('plays the round without him when he cannot write his sheet', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        const ai = fakeAi([new Error('down'), new Error('down'), NO_THING, allStand(5), allStand(4)]);
        const table = await state(db, 'ana', code, ai);
        assert.equal(ai.calls.length, 5, 'asked twice for his sheet, and once for each of theirs');
        assert.equal(table.status, 'scored');
        assert.equal(table.round?.gulliver, null);
        assert.equal(table.round?.table?.gulliver, null);
        assert.deepEqual(table.round?.table?.standings.map((one) => one.name), ['BO', 'CLEO', 'ANA']);
        assert.deepEqual(scoresOf(table), { ANA: 15, BO: 30, CLEO: 25 });
        assert.equal(table.round?.mine?.rows[2].gulliver, '');
        assert.deepEqual(table.tally.map((one) => one.name), ['BO', 'CLEO', 'ANA']);
    });

    it('has the referee read his own sheet as any other: a word of his that does not stand counts for nobody', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        // His fruit is not let stand: Cleo’s, the same word, is hers alone now.
        const refused = JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: false, why: 'is not a fruit' }, { ok: true }, { ok: true }] });
        const ai = fakeAi([sheetCall(round.letter), refused, NO_THING, allStand(5), allStand(4)]);
        const table = await state(db, 'cleo', code, ai);
        assert.equal(ai.calls.length, 5, 'his sheet, his reading of it, and the three readings');
        const asked = String(ai.calls[1].input.messages.at(-1).content);
        assert.ok(asked.includes(`${round.letter}imal`) && !asked.includes(`${round.letter}na`), 'he is asked only for his own words');
        assert.deepEqual(
            table.round?.table?.standings.map((one) => [one.name, one.score]),
            [
                ['Gulliver', 40],
                ['BO', 30],
                ['CLEO', 25],
                ['ANA', 15]
            ]
        );
        assert.deepEqual(table.round?.table?.gulliver?.rows.map((row) => [row.id, row.valid, row.why, row.points]), [
            ['name', true, '', 10],
            ['animal', true, '', 10],
            ['fruit', false, 'is not a fruit', 0],
            ['place', true, '', 10],
            ['thing', true, '', 10]
        ]);
        // Her fruit is the same word: with his not standing, it is hers alone.
        assert.deepEqual(table.round?.mine?.rows.map((row) => [row.id, row.others, row.points, row.gulliver]), [
            ['name', 0, 10, `${round.letter}ame`],
            ['animal', 2, 0, `${round.letter}imal`],
            ['fruit', 0, 10, `${round.letter}ruit`],
            ['place', 1, 5, `${round.letter}lace`],
            ['thing', 0, 0, `${round.letter}hing`]
        ]);
        assert.equal(db.rows('SELECT gulliver_score FROM basta_room_rounds WHERE id = ?', round.id)[0].gulliver_score, 40);
        assert.equal(table.tally.find((one) => one.userId === 'gulliver')?.score, 40, 'the day’s tally has what he was let');
    });

    it('lets nothing of his own sheet stand when the referee cannot read it, and scores the round all the same', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        const table = await state(db, 'cleo', code, fakeAi([sheetCall(round.letter), new Error('silence'), NO_THING, allStand(5), allStand(4)]));
        assert.equal(table.status, 'scored');
        assert.equal(table.round?.table?.gulliver?.score, 0);
        assert.deepEqual(
            table.round?.table?.standings.map((one) => [one.name, one.score]),
            [
                ['BO', 30],
                ['CLEO', 25],
                ['ANA', 15],
                ['Gulliver', 0]
            ]
        );
    });
});

// ── Round after round ───────────────────────────────────────────────────

describe('rounds one after another', () => {
    it('refuse to open over one under way, and stop at the day’s rounds', async () => {
        const { db, code } = await room();
        await open(db, 'ana', code);
        await refuses(open(db, 'bo', code), 409, 'round_open');
        for (let round = 2; round <= BASTA_ROOM.roundsPerDay; round++) {
            assert.equal((await runOut(db, code)).status, 'scored');
            assert.equal((await open(db, 'cleo', code, round % 2 ? 'literario' : 'classico')).round?.no, round);
        }
        assert.equal((await runOut(db, code)).status, 'scored');
        await refuses(open(db, 'ana', code), 429, 'too_many_rounds');
        const spent = await state(db, 'ana', code);
        assert.equal(spent.canOpen, false);
        assert.equal(spent.nextWhy, 'limit');
        // The same room, the next day, plays again.
        assert.equal((await open(db, 'ana', code, 'classico', fakeAi(), { day: TOMORROW })).round?.no, BASTA_ROOM.roundsPerDay + 1);
    });

    it('need another player with the room open', async () => {
        const { db, code } = await room();
        await open(db, 'ana', code);
        assert.equal((await runOut(db, code)).status, 'scored');
        assert.equal((await open(db, 'ana', code)).round?.no, 2);
        assert.equal((await runOut(db, code)).status, 'scored');
        gone(db, 'bo');
        gone(db, 'cleo');
        const alone = await state(db, 'ana', code);
        assert.equal(alone.nextWhy, 'alone');
        assert.equal(alone.canOpen, false);
        await refuses(open(db, 'ana', code), 409, 'nobody_here');
    });

    it('leave each player’s round of the day alone', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        await closeScene(db, code, round);
        stopped(db, code);
        await state(db, 'ana', code, fakeAi(sceneScript(round.letter)));
        assert.equal(await readBastaEntry(db, 'ana', DAY, 'en', 'classico'), null);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM basta_entries')[0].n, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM basta_days')[0].n, 0, 'his sheet of the room is not the day’s');
    });

    it('list a player’s rooms for the door with how the latest round stands', async () => {
        const { db, code } = await room();
        assert.deepEqual(await listRooms(db, 'ana', DAY), [{ code, locale: 'en', members: 3, status: 'idle', variant: '' }]);
        await open(db, 'ana', code, 'relampago');
        const counting = await listRooms(db, 'bo', DAY);
        assert.equal(counting[0].status, 'countdown');
        assert.equal(counting[0].variant, 'relampago');
        begun(db, code);
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'playing');
        const fast = String(roundRow(db, code).letter);
        await close(db, 'ana', code, roundRow(db, code).id, { name: `${fast}ina`, animal: '', thing: '' });
        stopped(db, code, 11000);
        // Until a page asks after the room, the round is where its clock left it.
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'playing');
        await state(db, 'ana', code, fakeAi([JSON.stringify(sheetFor('relampago', fast)), allStand(3), new Error('silence')]));
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'judging');
        await state(db, 'ana', code, fakeAi([allStand(1)]));
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'scored');
        assert.deepEqual(await listRooms(db, 'bo', TOMORROW), [{ code, locale: 'en', members: 3, status: 'idle', variant: '' }]);
    });
});

// ── Whoever runs the room ───────────────────────────────────────────────

describe('whoever runs the room', () => {
    it('may take a player out at any moment: a sheet not closed goes with them, and a closed one stays to be scored', async () => {
        // Bo runs the room, and is the last to close: the round stays open while he acts.
        const { db, code } = await room(['bo', 'ana', 'cleo']);
        const round = await roundBegun(db, code, 'bo');
        const [, ana] = scene(round.letter);
        await close(db, 'ana', code, round.id, ana);
        await refuses(kick(db, 'ana', code, 'cleo'), 403, 'not_host');
        await refuses(kick(db, 'bo', code, 'bo'), 400, 'bad_target');
        await refuses(kick(db, 'bo', code, 'dora'), 404, 'no_member');

        // Cleo had not closed: her sheet goes with her.
        const out = await kick(db, 'bo', code, 'cleo');
        assert.deepEqual(out.members.map((one) => one.name), ['BO', 'ANA']);
        assert.deepEqual(out.round?.players.map((one) => one.name), ['BO', 'ANA'], 'her sheet, not closed, went with her');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM basta_room_sheets WHERE user_id = ?', 'cleo')[0].n, 0);
        assert.equal(out.status, 'playing', 'his own sheet is still being written');
        await refuses(state(db, 'cleo', code), 403, 'not_a_member');

        // Ana had closed hers: it stays in the round, to be read and scored.
        const hers = await kick(db, 'bo', code, 'ana');
        assert.deepEqual(hers.members.map((one) => one.name), ['BO']);
        assert.deepEqual(hers.round?.players.map((one) => one.name), ['BO', 'ANA'], 'her closed sheet stays in the round');
        assert.equal(hers.status, 'playing');
        assert.deepEqual(db.rows('SELECT user_id FROM basta_room_sheets WHERE round_id = ? ORDER BY user_id', round.id).map((one) => one.user_id), ['ana', 'bo']);

        // He closes his own, and the round is over: nobody is left to wait for.
        await close(db, 'bo', code, round.id, scene(round.letter)[1]);
        const table = await state(db, 'bo', code, fakeAi([sheetCall(round.letter), HIS_OWN, NO_THING, allStand(5)]));
        assert.equal(table.status, 'scored');
        assert.deepEqual(scoresOf(table), { BO: 35, ANA: 15 });
        assert.equal(table.round?.table?.gulliver?.score, 50, 'with Cleo gone, nothing of his is anybody else’s');
        // Her sheet stays in the round's table, but the room's standings are of those still in the room.
        assert.deepEqual(table.tally.map((one) => one.name), ['Gulliver', 'BO']);

        // Cleo comes back with the code, with no sheet in the round.
        const back = await joinRoom(db, { userId: 'cleo', code, day: DAY });
        assert.equal(back.round?.inRound, false);
        assert.equal(back.host, false);
    });

    it('lets a player leave whenever they like, and their sheet goes with them unless it is closed', async () => {
        const { db, code } = await room();
        const round = await roundBegun(db, code);
        const [ana] = scene(round.letter);
        await close(db, 'ana', code, round.id, ana);
        await leaveRoom(db, { userId: 'ana', code, day: DAY });
        await leaveRoom(db, { userId: 'bo', code, day: DAY });
        assert.equal(db.rows('SELECT user_id FROM basta_room_sheets WHERE round_id = ?', round.id).map((one) => one.user_id).join(), 'ana,cleo', 'her closed sheet stays, Cleo’s waits for her; Bo’s, not closed, went with him');
        assert.deepEqual(await listRooms(db, 'bo', DAY), []);
        await refuses(state(db, 'bo', code), 403, 'not_a_member');
        // Cleo's sheet never comes: the table waits for it until the grace is over.
        stopped(db, code, 11000);
        const table = await state(db, 'cleo', code, fakeAi([sheetCall(round.letter), HIS_OWN, NO_THING, allStand(4)]));
        assert.deepEqual(scoresOf(table), { ANA: 30, CLEO: 0 });
        assert.deepEqual(table.tally.map((one) => one.name), ['Gulliver', 'CLEO'], 'only those still in the room stand in the room’s standings');
    });

    it('is handed on, and taken from whoever left it quiet', async () => {
        const { db, code } = await room();
        assert.equal((await hand(db, 'ana', code, 'bo')).host, false);
        const bo = await state(db, 'bo', code);
        assert.equal(bo.host, true);
        assert.equal(bo.members.find((one) => one.name === 'ANA')?.host, false);
        await refuses(hand(db, 'cleo', code, 'bo'), 403, 'not_host');
        await refuses(hand(db, 'bo', code, 'bo'), 409, 'already_host');
        await refuses(hand(db, 'cleo', code), 409, 'host_here');
        assert.equal((await state(db, 'cleo', code)).canTakeHost, false);
        gone(db, 'bo', 6);
        assert.equal((await state(db, 'cleo', code)).canTakeHost, true);
        const taken = await makeHost(db, { userId: 'cleo', code, day: DAY });
        assert.equal(taken.host, true);
        assert.equal(taken.members.find((one) => one.name === 'BO')?.host, false);
        await refuses(hand(db, 'cleo', code), 409, 'already_host');
    });

    it('lets a guest play, and carries their room and sheets to the account they open', async () => {
        const { db, code } = await room([GUEST, 'bo', 'cleo']);
        const round = await roundBegun(db, code, GUEST);
        await closeScene(db, code, round, [GUEST, 'bo', 'cleo']);
        stopped(db, code);
        const table = await state(db, GUEST, code, fakeAi(sceneScript(round.letter)));
        assert.equal(table.round?.table?.sheets.length, 3, 'the guest is at the table like anybody, under a label of their own');
        assert.equal(table.round?.table?.sheets.filter((one) => one.mine).length, 1);
        assert.equal(table.tally.find((one) => one.mine)?.score, 15);

        addUser(db, 'ana', { name: 'ANA' });
        await claimAnonymousWork(db, GUEST, 'ana');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_members WHERE room_id = (SELECT room_id FROM basta_room_rounds WHERE id = ?)', round.id)[0].n, 3);
        const member = await state(db, 'ana', code);
        assert.equal(member.host, true, 'the room ran by the guest is run by the member');
        assert.equal(member.round?.mine?.score, 15);
        assert.equal(member.round?.mine?.name, 'ANA');
    });
});

// ── The ways in ─────────────────────────────────────────────────────────

describe('the ways into Gulliver’s sheets', () => {
    it('keep the ways to his sheets to the one that closes a round of the day and the one that opens a round played again — which answers with a letter, never a sheet (tests/basta.test.js); a room’s sheets come only with its table', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/basta', import.meta.url)).sort(), ['again', 'room', 'submit']);
        assert.deepEqual(readdirSync(new URL('../src/routes/api/basta/room', import.meta.url)).sort(), ['close', 'host', 'join', 'kick', 'leave', 'open', 'start', 'state']);
    });
});
