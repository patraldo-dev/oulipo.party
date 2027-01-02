// Ruleta in a room, end to end on SQLite: node --test tests/ruleta-room.test.js
// The same wheel as the daily's, played in turn. The room, its code and who
// runs it are the rooms every game shares (rooms.js); what is the room's own
// is the round — its phrase from the day's own for the rooms, the turn that
// passes by itself, the points counted from the moves — and is tried here.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

import { lettersOf } from '../src/lib/oulipo/miroir-rules.js';
import { ROOM_POOL, SLICES, letterAllowed, playableSlices, ruletaSecret } from '../src/lib/oulipo/ruleta-rules.js';
import { HOW, ROOM, after, bonusOf, heldSeconds, heldUntil, isComplete, isGone, momentOf, pointsForLetter, saidKept, saidRight, scoresOf, secondsLeft, secondsSince, sliceFor, starterOf, turnIsLate, valueOf, verdictStands } from '../src/lib/oulipo/ruleta-room-rules.js';
import { SLICE_DEG, SLICE_MARKS, SPIN, angleOf, colourOf, spinFraction, turnTo } from '../src/lib/oulipo/ruleta-wheel.js';
import { reservePhrases } from '../src/lib/oulipo/ruleta-reserves.js';
import { askLetter, closeRound, createRoom, joinRoom, kickPlayer, leaveRoom, listRooms, makeHost, nameInRound, openRound, readRoom, spinWheel, stateOf } from '../src/lib/server/ruleta-room.js';
import { createRoom as startMiroirRoom } from '../src/lib/server/miroir-room.js';
import { ruletaDay } from '../src/lib/server/ruleta.js';
import { POST as guessRoute } from '../src/routes/api/ruleta/room/guess/+server.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { SqliteD1, addUser, beforeTheWrite, fakeAi } from './helpers.js';

const DAY = '2026-12-21';
const TOMORROW = '2026-12-22';
const GUEST = 'anon:22222222-2222-4222-8222-222222222222';
const QUICK = '@cf/meta/llama-4-scout-17b-16e-instruct';

/** Phrases of the reserve, one a kind, as a night or earlier rounds may have left them for the rooms (the reserve keeps a kind's phrases together, without the kind in each). */
const kept = (kind, at = 0) => ({ kind, ...reservePhrases('en', kind)[at] });
const POOL = [kept('tautogram'), kept('carries', 1), kept('vowelstart'), kept('onevowel', 1), kept('acrostic', 1), kept('tautogram', 1)];
/** A phrase with no letter of the alphabet twice thought of: "Frogs hop on rocks on top of logs". */
const FROGS = POOL[3];
/** The letters of FROGS, each once, in the order they come. */
const FROG_LETTERS = [...new Set([...lettersOf(FROGS.phrase)])];
/** A letter the phrase does not hold. @param {string} phrase */
const absentIn = (phrase) => [...'abcdefghijklmnopqrstuvwxyz'].find((one) => !lettersOf(phrase).includes(one));
/** The first round's phrase has no letter of it: `b`. */
const ABSENT = absentIn(POOL[0].phrase);

// ── The room, the round ─────────────────────────────────────────────────

/**
 * Phrases of the day's own for the rooms, in English, written straight to
 * the table — as rounds of other rooms, or a night, leave them.
 * @param {SqliteD1} db
 * @param {{ day?: string, locale?: string, phrases?: { kind: string, param: string, phrase: string }[] }} [options]
 */
const addPhrases = async (db, { day = DAY, locale = 'en', phrases = POOL } = {}) => {
    for (const [at, one] of phrases.entries()) {
        await db
            .prepare('INSERT OR IGNORE INTO ruleta_days (id, locale, ruleta_date, no, kind, param, phrase, model, reserved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(`pool:${day}:${locale}:${ROOM_POOL[0] + at}`, locale, day, ROOM_POOL[0] + at, one.kind, one.param, one.phrase, 'test', 0)
            .run();
    }
};

/**
 * A room of Ruleta with its players, the first of them in it and running it,
 * and the day's phrases for the rooms written for English.
 * @param {string[]} [players]
 * @param {{ phrases?: { kind: string, param: string, phrase: string }[], day?: string }} [options]
 */
async function room(players = ['ana', 'bo'], { phrases = POOL, day = DAY } = {}) {
    const db = new SqliteD1();
    for (const id of players) if (!id.startsWith('anon:')) addUser(db, id, { name: id.toUpperCase() });
    await addPhrases(db, { day, phrases });
    const started = await createRoom(db, { userId: players[0], locale: 'en', day });
    for (const id of players.slice(1)) await joinRoom(db, { userId: id, code: started.code, day });
    return { db, code: started.code };
}

const open = (db, id, code, ai = fakeAi(), day = DAY) => openRound(db, ai, { userId: id, code, day });
const state = (db, id, code, day = DAY) => stateOf(db, { userId: id, code, day });
const spin = (db, id, code, roundId) => spinWheel(db, { userId: id, code, roundId, day: DAY, wheel: 'no-lose' });
const ask = (db, id, code, roundId, letter) => askLetter(db, { userId: id, code, roundId, letter, day: DAY });
const say = (db, id, code, roundId, phrase) => nameInRound(db, { userId: id, code, roundId, phrase, day: DAY });
const name = (db, id, code, roundId, kind, param) => nameInRound(db, { userId: id, code, roundId, kind, param, day: DAY });
const close = (db, id, code) => closeRound(db, { userId: id, code, day: DAY });
const kick = (db, id, code, target) => kickPlayer(db, { userId: id, code, target, day: DAY });
const hand = (db, id, code, target) => makeHost(db, { userId: id, code, target, day: DAY });

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** Move a player's last ask after the room some minutes back: their page has been quiet that long. @param {SqliteD1} db @param {string} id @param {number} [minutes] */
const gone = (db, id, minutes = 6) => db.db.prepare("UPDATE sneak_members SET seen_at = datetime('now', ?) WHERE user_id = ?").run(`-${minutes} minutes`, id);

/** The room's id. @param {SqliteD1} db @param {string} code */
const roomIdOf = (db, code) => String(db.rows('SELECT id FROM sneak_rooms WHERE code = ?', code)[0].id);
/** The room's latest round, as the table holds it. @param {SqliteD1} db @param {string} code */
const roundRow = (db, code) => db.rows('SELECT * FROM ruleta_room_rounds WHERE room_id = ? ORDER BY round_no DESC LIMIT 1', roomIdOf(db, code))[0];
/** The room's latest round's id. @param {SqliteD1} db @param {string} code */
const roundIdOf = (db, code) => String(roundRow(db, code).id);
/** The room's latest round's moves, as the table holds them. @param {SqliteD1} db @param {string} code */
const movesOf = (db, code) => db.rows('SELECT * FROM ruleta_room_moves WHERE round_id = ? ORDER BY id', roundIdOf(db, code));

/** Stand the wheel of the room's latest round on a slice, as a spin would have. @param {SqliteD1} db @param {string} code @param {string} slice */
const landed = (db, code, slice) => db.db.prepare('UPDATE ruleta_room_rounds SET slice = ? WHERE id = ?').run(slice, roundIdOf(db, code));
/** Set when the turn of the room's latest round began, that many seconds ago. @param {SqliteD1} db @param {string} code @param {number} seconds */
const turned = (db, code, seconds) => db.db.prepare('UPDATE ruleta_room_rounds SET turn_at = ? WHERE id = ?').run(new Date(Date.now() - seconds * 1000).toISOString(), roundIdOf(db, code));

/** What a player has in the round shown. @param {Awaited<ReturnType<typeof stateOf>>} view @param {string} who */
const pointsOf = (view, who) => view.round?.scores.find((one) => one.name === who.toUpperCase())?.points ?? null;

/** A day whose first phrase for the rooms, in English, is drawn under a given secret: to have Gulliver write one that may be kept. @param {{ kind: string, param: string }} secret */
function dayDrawing(secret) {
    for (let at = 0; at < 1500; at++) {
        const day = new Date(Date.UTC(2026, 0, 1) + at * 86400000).toISOString().slice(0, 10);
        const drawn = ruletaSecret(day, 'en', ROOM_POOL[0]);
        if (drawn.kind === secret.kind && drawn.param === secret.param) return day;
    }
    throw new Error('no day draws that secret');
}

// ── The rules ───────────────────────────────────────────────────────────

describe('ruleta-room-rules: the same wheel, worth points', () => {
    it('gives every slice of the wheel a value, and the hint and the slice that loses the turn none', () => {
        for (const one of SLICES) assert.equal(typeof valueOf(one.id), 'number', one.id);
        assert.deepEqual(SLICES.map((one) => valueOf(one.id)), [10, 10, 20, 30, 20, 10, 20, 0, 0]);
        assert.equal(valueOf('no-slice'), 0);
        assert.equal(bonusOf(HOW.rule), ROOM.ruleBonus);
        assert.equal(bonusOf(HOW.phrase), ROOM.phraseBonus);
        assert.equal(bonusOf(HOW.complete), ROOM.phraseBonus);
        assert.equal(bonusOf(HOW.closed), 0);
    });

    it("counts a letter's places at the slice's value, and nothing for a letter the phrase has none of", () => {
        assert.equal(pointsForLetter('We went walking with wild winter winds', 'w', 'free'), 70);
        assert.equal(pointsForLetter('We went walking with wild winter winds', 'w', 'oulipo'), 210, 'the value of the slice, whoever asks: the slice’s leave is the server’s to check');
        assert.equal(pointsForLetter('We went walking with wild winter winds', 'e', 'double'), 60);
        assert.equal(pointsForLetter('We went walking with wild winter winds', 'q', 'free'), 0);
    });

    it('knows when the phrase is whole: every letter of it asked for', () => {
        const phrase = FROGS.phrase;
        assert.equal(isComplete(phrase, []), false);
        assert.equal(isComplete(phrase, FROG_LETTERS.slice(0, -1)), false);
        assert.equal(isComplete(phrase, FROG_LETTERS), true);
        assert.equal(isComplete(phrase, [...FROG_LETTERS, 'q']), true, 'a letter asked for in vain changes nothing');
    });

    it('draws a slice by the byte among the ones that may be given now: never one whose every letter was asked for, nor the hint to one who took it', () => {
        const every = [...'abcdefghijklmnopqrstuvwxyz'];
        const phrase = FROGS.phrase;
        assert.equal(playableSlices([], 'en', phrase).length, 9, 'at the start every slice may come, the one that loses the turn too');
        assert.equal(sliceFor(0, [], 'en', phrase), 'vowel', 'the first byte is the first of the ones that may come');
        assert.deepEqual(playableSlices(every, 'en', phrase), ['hint', 'lose'], 'with every letter asked for, the hint and the slice that loses the turn remain');
        assert.equal(sliceFor(0, every, 'en', phrase), 'hint');
        assert.equal(sliceFor(1, every, 'en', phrase), 'lose');
        assert.equal(sliceFor(255, every, 'en', phrase, true), 'lose', 'the hint is not given twice to one player');
        // The Z of lazy is the one letter left, and it is in the phrase: a consonant, not one of the five of always, and a letter any slice may ask for.
        assert.deepEqual(playableSlices(every.slice(0, 25), 'en', 'a lazy dog rests'), ['consonant', 'common', 'free', 'double', 'hint', 'lose']);
        assert.equal(sliceFor(1, every.slice(0, 25), 'en', 'a lazy dog rests'), 'common', 'the byte among the ones that may come');
        assert.deepEqual(playableSlices(every.slice(0, 25), 'en', 'a red cat sat near a fresh warm cake'), ['hint', 'lose'], 'and no slice of letters may come when the one letter left is not in the phrase');
        assert.equal(sliceFor(3, every.slice(0, 25), 'en', 'a red cat sat near a fresh warm cake'), 'lose');
        assert.equal(sliceFor(2, every.slice(0, 25), 'en', 'a red cat sat near a fresh warm cake'), 'hint');
    });

    it('never a slice with no letter of the phrase left to find: the one the wheel stops on always holds a letter', () => {
        // No letter of OULIPO in it, and no vowel but E.
        const plain = 'she sent her men there';
        const live = (/** @type {string[]} */ asked, /** @type {string} */ said) => playableSlices(asked, 'en', said);
        assert.equal(live([], plain).includes('oulipo'), false, 'De OULIPO would ask for a letter the phrase has not');
        assert.equal(live([], plain).includes('noe'), false, 'and Sin la E a vowel the phrase has not');
        assert.equal(live([], plain).length, 7, 'the rest may come');
        assert.ok(live([], 'a red cat sat near a fresh warm cake').includes('noe'), 'a phrase with an A has a vowel for Sin la E');
        assert.ok(live([], 'kind purple frogs').includes('oulipo'), 'the I, the P, the U, the L and the O are there to find');
        assert.ok(live([...'kinp'], 'kind purple frogs').includes('oulipo'), 'and still, with the U, the L and the O unasked');
        assert.equal(live([...'kinpulo'], 'kind purple frogs').includes('oulipo'), false, 'every letter of OULIPO in the phrase was asked for');
        assert.ok(live([...'dfg'], 'kind purple frogs').includes('common'), 'the K, the D, the P, the F and the G are not among the five of always');
        assert.equal(live([...'dfgkp'], 'kind purple frogs').includes('common'), false, 'and none of them is left unasked');
        assert.equal(letterAllowed('lose', 'a', 'en'), false, 'and no letter is asked under the slice that loses the turn');
    });

    it('counts the points of a round from its moves: letters add, a letter in vain under double or nothing takes all back, and an ending gives its bonus', () => {
        const moves = [
            { user_id: 'ana', type: 'letter', found: 1, slice: 'free', points: 70 },
            { user_id: 'bo', type: 'letter', found: 1, slice: 'oulipo', points: 60 },
            { user_id: 'ana', type: 'hint' },
            { user_id: 'bo', type: 'pass', why: 'time' },
            { user_id: 'bo', type: 'guess', ok: 0, phrase: 1, why: '' },
            { user_id: 'ana', type: 'letter', found: 1, slice: 'double', points: 60 },
            { user_id: 'ana', type: 'letter', found: 0, slice: 'double', points: 0 },
            { user_id: 'ana', type: 'letter', found: 1, slice: 'common', points: 40 },
            { user_id: 'bo', type: 'end', phrase: 1, why: 'rule' }
        ];
        assert.deepEqual([...scoresOf(moves)], [['ana', 40], ['bo', 60 + ROOM.ruleBonus]]);
    });

    it('starts each round a seat on, and finds the next in the order, around to the first', () => {
        assert.deepEqual([1, 2, 3, 4, 5].map((no) => starterOf(no, 3)), [0, 1, 2, 0, 1]);
        assert.equal(starterOf(1, 0), 0);
        const order = ['ana', 'bo', 'cleo'];
        assert.equal(after(order, 'ana'), 'bo');
        assert.equal(after(order, 'cleo'), 'ana');
        assert.equal(after(order, 'nobody'), 'ana');
        assert.equal(after(['ana'], 'ana'), 'ana');
        assert.equal(after([], 'ana'), 'ana');
    });

    it('reads a moment as the database keeps it and as a page does, and knows a turn late and a player gone', () => {
        const now = Date.parse('2026-12-21T18:00:00.000Z');
        assert.equal(momentOf('2026-12-21 18:00:00'), now);
        assert.equal(momentOf('2026-12-21T18:00:00.000Z'), now);
        assert.equal(momentOf(''), null);
        assert.equal(momentOf(null), null);
        assert.equal(momentOf('whenever'), null);
        assert.equal(secondsSince('2026-12-21 17:59:10', now), 50);
        assert.equal(secondsSince(null, now), Number.MAX_SAFE_INTEGER);
        assert.equal(turnIsLate(new Date(now - ROOM.turnSeconds * 1000).toISOString(), now), true);
        assert.equal(turnIsLate(new Date(now - (ROOM.turnSeconds - 1) * 1000).toISOString(), now), false);
        assert.equal(isGone('2026-12-21 17:59:00', now), true, 'a minute of quiet is gone');
        assert.equal(isGone('2026-12-21 17:59:30', now), false, 'half a minute is a page that is open, asking at most every half a minute');
        assert.equal(secondsLeft(new Date(now - 10_000).toISOString(), now), ROOM.turnSeconds - 10);
        assert.equal(secondsLeft(new Date(now - 999_000).toISOString(), now), 0);
        assert.equal(saidRight('We went WALKING, with wild winter winds!', 'We went walking with wild winter winds'), true);
        assert.equal(saidRight('We went walking', 'We went walking with wild winter winds'), false);
        assert.equal(saidRight('   ', 'We went walking with wild winter winds'), false);
    });

    it('holds the next turn for a verdict: it begins a pause from the move that passed it, and until then the verdict stands', () => {
        const now = Date.parse('2026-12-21T18:00:00.000Z');
        const until = heldUntil(now);
        assert.equal(until, new Date(now + ROOM.verdictMs).toISOString());
        assert.equal(verdictStands(until, now), true);
        assert.equal(heldSeconds(until, now), ROOM.verdictMs / 1000);
        assert.equal(heldSeconds(until, now + ROOM.verdictMs - 400), 1);
        assert.equal(verdictStands(until, now + ROOM.verdictMs), false);
        assert.equal(heldSeconds(until, now + ROOM.verdictMs), 0);
        assert.equal(verdictStands(new Date(now - 1000).toISOString(), now), false, 'a turn under way stands no verdict');
        assert.equal(verdictStands('', now), false);
        assert.equal(verdictStands(undefined, now), false);
        // A turn that has not begun has its whole minute still, and is not late.
        assert.equal(secondsLeft(until, now), ROOM.turnSeconds);
        assert.equal(turnIsLate(until, now), false);
    });

    it('lets a hung call go before the page is counted away or its turn is spent: the page waits twelve seconds for an answer, and asks again', () => {
        assert.equal(ROOM.callMs, 12000);
        assert.ok(ROOM.callMs < ROOM.goneSeconds * 1000, 'a page is gone only after forty seconds without an asking: a call let go is asked again before that');
        assert.ok(ROOM.callMs < ROOM.turnSeconds * 1000, 'and before the turn’s clock is spent');
        // The opening of a round alone may take long: Gulliver writes a phrase, and another page’s write may be waited for.
        assert.equal(ROOM.openCallMs, 45000);
        assert.ok(ROOM.openCallMs > ROOM.callMs, 'and waits longer than the rest');
    });

    it('keeps of a phrase said what the table may read: its words on one line, and no more than eighty marks', () => {
        assert.equal(saidKept('  We went   walking\n with wild winds '), 'We went walking with wild winds');
        assert.equal(saidKept('x'.repeat(100)).length, ROOM.saidChars);
        assert.equal(saidKept(undefined), '');
        assert.equal(saidKept(42), '');
    });

    it('turns the wheel to a slice and never a shorter way back', () => {
        assert.equal(SLICE_MARKS.length, SLICES.length);
        for (const one of SLICES) assert.ok(colourOf(one.id) >= 1 && colourOf(one.id) <= SLICES.length, one.id);
        assert.equal(SLICE_DEG, 40, 'nine slices of forty degrees');
        assert.equal(angleOf('vowel'), 340, 'the first slice is the first ninth, its middle brought under the pointer');
        assert.equal(angleOf('hint'), 60, 'the one before the last');
        assert.equal(angleOf('lose'), 20, 'the last slice, beside the first on the other side');
        assert.equal(angleOf('no-slice'), 0);
        assert.equal(turnTo(0, 340), 360 * SPIN.turns + 340);
        assert.equal(turnTo(340, 340), 340 + 360 * SPIN.turns, 'SPIN.turns whole turns ahead, never none');
        assert.ok(turnTo(100, 50) - 100 >= 360 * SPIN.turns);
        assert.ok(Math.abs(((turnTo(100, 50) % 360) - 50 + 360) % 360) < 1e-9);
    });

    it('turns as the wheel of a fairground does: pushed, it gathers speed for a moment and then only slows, a long way through its last slices', () => {
        assert.equal(spinFraction(0), 0);
        assert.equal(spinFraction(1), 1);
        assert.equal(spinFraction(-1), 0);
        assert.equal(spinFraction(2), 1);
        let before = 0;
        for (let at = 1; at <= 200; at++) {
            const now = spinFraction(at / 200);
            assert.ok(now > before, `it never stands still nor goes back: ${now} after ${before}`);
            before = now;
        }
        assert.ok(spinFraction(0.5) > 0.7, 'more than half the way in half the time: the slowing is long');
        assert.ok(spinFraction(SPIN.push) < 0.08, 'and little of it while the push lasts');
        const gone = (/** @type {number} */ from, /** @type {number} */ to) => spinFraction(to) - spinFraction(from);
        assert.ok(gone(0.1, 0.2) > gone(0.2, 0.3) && gone(0.2, 0.3) > gone(0.3, 0.4) && gone(0.6, 0.7) > gone(0.8, 0.9), 'it goes slower and slower once the push is over');
        assert.ok(gone(0, SPIN.push / 2) < gone(SPIN.push / 2, SPIN.push), 'and faster and faster while the push lasts');
        assert.ok(SPIN.ms >= 4000 && SPIN.turns >= 3, 'a turn long enough, and with turns enough, for the slowing to be seen');
    });
});

// ── A room ──────────────────────────────────────────────────────────────

describe('a room of Ruleta', () => {
    it('starts with whoever opened it in it and running it, with no round yet; another enters with the code', async () => {
        const { db, code } = await room(['ana']);
        const alone = await state(db, 'ana', code);
        assert.match(code, /^[A-Z2-9]{5}$/);
        assert.equal(alone.status, 'idle');
        assert.equal(alone.round, null);
        assert.equal(alone.host, true);
        assert.equal(alone.canOpen, false);
        assert.equal(alone.nextWhy, 'alone');
        assert.equal(alone.canClose, false);
        assert.deepEqual(alone.members.map((one) => [one.name, one.host, one.mine, one.here]), [['ANA', true, true, true]]);
        addUser(db, 'bo', { name: 'BO' });

        const joined = await joinRoom(db, { userId: 'bo', code, day: DAY });
        assert.deepEqual(joined.members.map((one) => [one.name, one.host, one.mine, one.here]), [['ANA', true, false, true], ['BO', false, true, true]]);
        assert.equal(joined.canOpen, true);
        assert.equal(joined.nextWhy, '');
        assert.equal((await state(db, 'ana', code)).canOpen, true);
    });

    it('keeps its games apart: a Miroir code is no room of Ruleta, and the other way round', async () => {
        const db = new SqliteD1();
        const mine = await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        const theirs = await startMiroirRoom(db, { userId: 'bo', locale: 'en', day: DAY });
        await refuses(joinRoom(db, { userId: 'bo', code: theirs.code, day: DAY }), 404, 'no_room');
        assert.equal((await readRoom(db, 'bo', mine.code, DAY))?.preview?.members, 1, 'a room of Ruleta is told apart from a room of Miroir, and only enough to join');
        await refuses(openRound(db, fakeAi(), { userId: 'bo', code: theirs.code, day: DAY }), 404, 'no_room');
        assert.equal(await readRoom(db, 'ana', theirs.code, DAY), null);
        assert.deepEqual(await listRooms(db, 'bo', DAY), []);
    });

    it('opens a round on the first of the day’s phrases for the rooms, in the room’s order, with no model asked', async () => {
        const { db, code } = await room();
        const ai = fakeAi();
        const opened = await open(db, 'bo', code, ai);
        assert.equal(ai.calls.length, 0);
        assert.equal(opened.status, 'playing');
        assert.equal(opened.canOpen, false);
        assert.equal(opened.canClose, false, 'bo does not run the room');
        assert.equal((await state(db, 'ana', code)).canClose, true, 'ana does');
        const { round } = opened;
        assert.equal(round.no, 1);
        assert.equal(round.day, DAY);
        assert.equal(round.phase, 'playing');
        // The first turn is the room's first seat's, whoever opened the round.
        assert.deepEqual([round.turn?.name, round.turn?.mine, round.turn?.left > 0], ['ANA', false, true]);
        assert.equal((await state(db, 'ana', code)).round.turn.mine, true);
        assert.deepEqual(round.words, POOL[0].phrase.split(' ').map((one) => '_'.repeat(lettersOf(one).length)), 'the phrase comes with its letters hidden');
        assert.deepEqual(round.asked, []);
        assert.deepEqual(round.trail, []);
        assert.equal(round.slice, '');
        assert.equal(round.hint, '');
        assert.equal(round.secret, null);
        assert.equal(round.end, null);
        assert.equal(round.turnNo, 1);
        assert.deepEqual(round.scores.map((one) => [one.name, one.points]), [['ANA', 0], ['BO', 0]]);
        assert.equal(JSON.stringify(round).includes('winter'), false, 'nothing tells a word of the phrase');
        assert.equal(roundRow(db, code).day_id, `pool:${DAY}:en:${ROOM_POOL[0]}`, 'the first phrase waiting for a room');
        assert.equal(roundRow(db, code).phrase, POOL[0].phrase);
        assert.equal(db.rows('SELECT no FROM ruleta_days WHERE id = ?', roundRow(db, code).day_id)[0].no, ROOM_POOL[0]);
        assert.deepEqual(opened.tally.map((one) => [one.points, one.rounds]), [[0, 0], [0, 0]], 'whoever is in the room stands on the day’s table, with nothing yet');
    });

    it('never plays the daily’s phrase, never one phrase twice, and asks Gulliver for the next when none is waiting', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'ANA' });
        addUser(db, 'bo', { name: 'BO' });
        addUser(db, 'cleo', { name: 'CLEO' });
        // The day's own phrase, and a replay's, as the daily leaves them.
        for (const no of [1, 2]) {
            await db
                .prepare('INSERT INTO ruleta_days (id, locale, ruleta_date, no, kind, param, phrase, model, reserved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .bind(`daily:${no}`, 'en', DAY, no, POOL[0].kind, POOL[0].param, POOL[0].phrase, 'test', 0)
                .run();
        }
        await addPhrases(db, { phrases: [POOL[1], POOL[2]] });
        const first = await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
        await joinRoom(db, { userId: 'bo', code: first.code, day: DAY });
        const second = await createRoom(db, { userId: 'cleo', locale: 'en', day: DAY });
        await joinRoom(db, { userId: 'bo', code: second.code, day: DAY });

        const here = await open(db, 'ana', first.code);
        assert.equal(roundRow(db, first.code).phrase, POOL[1].phrase, 'never the daily’s');
        const there = await open(db, 'cleo', second.code, fakeAi(['{"phrase":"Nope nope nope"}']));
        assert.equal(roundRow(db, second.code).phrase, POOL[2].phrase, 'another room takes the next phrase, not the same');
        assert.equal(roundRow(db, first.code).day_id !== roundRow(db, second.code).day_id, true);

        // A third room finds nothing waiting: Gulliver is asked, by the quick model, and what he writes is kept.
        const written = kept('tautogram', 2);
        const day = dayDrawing({ kind: written.kind, param: written.param });
        const far = await createRoom(db, { userId: 'cleo', locale: 'en', day });
        await joinRoom(db, { userId: 'bo', code: far.code, day });
        const ai = fakeAi(['{"phrase":"Nope nope nope"}', JSON.stringify({ phrase: written.phrase })]);
        await open(db, 'cleo', far.code, ai, day);
        assert.equal(ai.calls.length, 2);
        assert.ok(ai.calls.every((one) => one.model === QUICK), 'never the model that thinks');
        const row = roundRow(db, far.code);
        assert.equal(row.phrase, written.phrase);
        assert.equal(row.reserved, 0);
        assert.equal(row.model, QUICK);
        assert.equal(db.rows('SELECT no FROM ruleta_days WHERE id = ?', row.day_id)[0].no, ROOM_POOL[0], 'written under the rooms’ first number of that day');

        // When he writes nothing, the reserve is read, and the round opens all the same.
        const tired = fakeAi(['{"phrase":"Nope nope nope"}', '{"phrase":"Still nope"}', '{"phrase":"Yet again nope"}']);
        await closeRound(db, { userId: 'cleo', code: far.code, day });
        await open(db, 'cleo', far.code, tired, day);
        assert.equal(tired.calls.length, 3);
        assert.equal(roundRow(db, far.code).reserved, 1);
        assert.notEqual(roundRow(db, far.code).day_id, row.day_id, 'another phrase of the day');
        assert.equal(here.round?.no, 1);
    });

    it('is opened by two with the room open at least, and no more than twelve rounds a day', async () => {
        const { db, code } = await room(['ana', 'bo'], { phrases: Array.from({ length: ROOM.roundsPerDay }, (_, at) => POOL[at % POOL.length]) });
        await gone(db, 'bo');
        await refuses(open(db, 'ana', code), 409, 'nobody_here');
        await state(db, 'bo', code);
        const limits = await listRooms(db, 'ana', DAY);
        assert.equal(limits.length, 1);
        for (let no = 1; no <= ROOM.roundsPerDay; no++) {
            const opened = await open(db, 'ana', code);
            assert.equal(opened.round?.no, no);
            await close(db, 'ana', code);
        }
        await refuses(open(db, 'ana', code), 429, 'too_many_rounds');
        const spent = await state(db, 'ana', code);
        assert.equal(spent.nextWhy, 'limit');
        assert.equal(spent.canOpen, false);
    });

    it('whoever opens a round waits for its phrase without asking after the room: a slow writing does not have them gone, and the first turn is theirs', async () => {
        const written = kept('tautogram', 2);
        const day = dayDrawing({ kind: written.kind, param: written.param });
        const { db, code } = await room(['ana', 'bo'], { phrases: [], day });
        // Gulliver is slow, and ana's page waits on him: by his answer it has been quiet longer than a page gone.
        const slow = {
            calls: [],
            /** @param {string} model @param {unknown} input */
            run: async (model, input) => {
                gone(db, 'ana');
                return fakeAi([JSON.stringify({ phrase: written.phrase })]).run(model, input);
            }
        };
        const opened = await open(db, 'ana', code, slow, day);
        assert.equal(opened.round?.no, 1);
        assert.equal(opened.round?.turn?.mine, true, 'the first turn stays with whoever opened the round');
        assert.equal(opened.round?.turnNo, 1);
        // And the other's page, asking a moment later, finds it so.
        const other = await state(db, 'bo', code, day);
        assert.equal(other.round?.turn?.name, 'ANA');
        assert.equal(other.round?.turnNo, 1);
        assert.equal(db.rows("SELECT COUNT(*) AS n FROM ruleta_room_moves WHERE type = 'pass'")[0].n, 0, 'no turn was passed');
    });
});

// ── The turn ────────────────────────────────────────────────────────────

describe('the turn: the wheel, a letter, the clock', () => {
    it('lets only whoever holds the turn spin, once until the slice is played, and starts the clock again at the spin', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await refuses(spin(db, 'bo', code, round.id), 409, 'not_your_turn');
        await refuses(ask(db, 'bo', code, round.id, 'w'), 409, 'not_your_turn');
        await refuses(ask(db, 'ana', code, round.id, 'w'), 409, 'spin_first');
        await refuses(say(db, 'bo', code, round.id, POOL[0].phrase), 409, 'not_your_turn');
        await refuses(name(db, 'bo', code, round.id, 'tautogram', 'w'), 409, 'not_your_turn');

        turned(db, code, 30);
        const spun = await spin(db, 'ana', code, round.id);
        assert.ok(SLICES.some((one) => one.id === spun.round.slice), 'a slice of the wheel waits');
        assert.ok(spun.round.turn.left > ROOM.turnSeconds - 5, 'the clock of the turn began again at the spin');
        await refuses(spin(db, 'ana', code, round.id), 409, 'slice_waiting');
        assert.equal(movesOf(db, code).length, 0, 'a spin is no move: nothing is scored until the slice is played');
    });

    it('the slice that loses the turn takes it at once: the move stands on the trail as a pass made by the wheel, the next turn is held as after a letter in vain, and no letter is asked', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        const taken = await spinWheel(db, { userId: 'ana', code, roundId: round.id, day: DAY, wheel: 'lose' });
        assert.equal(taken.round.slice, '', 'nothing waits to be played');
        assert.equal(taken.round.turn.name, 'BO', 'the turn went at once to the next in the order of the room');
        assert.equal(taken.round.turn.mine, false);
        assert.equal(taken.round.turn.holds, ROOM.verdictMs / 1000, 'and the verdict stands before the next turn begins');
        assert.equal(taken.round.turnNo, 2);
        assert.equal(pointsOf(taken, 'ana'), 0, 'and it costs nothing');
        assert.deepEqual(movesOf(db, code).map((one) => [one.type, one.user_id, one.why, one.slice]), [['pass', 'ana', 'wheel', 'lose']]);
        assert.deepEqual(taken.round.trail.map((one) => [one.type, one.by, one.why, one.slice, one.mine]), [['pass', 'ANA', 'wheel', 'lose', true]]);
        // While the verdict stands nothing moves, whoever asks; once the next turn has begun, whoever lost theirs may not even ask a letter.
        await refuses(ask(db, 'ana', code, round.id, 'a'), 409, 'verdict_standing');
        await refuses(spin(db, 'bo', code, round.id), 409, 'verdict_standing');
        assert.equal((await state(db, 'bo', code)).round.trail.at(-1).mine, false, 'and the others at the table see whose it was');
        assert.equal((await state(db, 'bo', code)).round.turn.mine, true);
        turned(db, code, 1);
        await refuses(ask(db, 'ana', code, round.id, 'a'), 409, 'not_your_turn', 'no letter is asked');
        const next = await spin(db, 'bo', code, round.id);
        assert.ok(SLICES.some((one) => one.id === next.round.slice) && next.round.slice !== 'lose', 'and the wheel is turned again as after any move');
    });

    it('asks for a letter under the slice only: a letter found keeps the turn and is worth its places, one in vain passes the turn', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'vowel');
        await refuses(ask(db, 'ana', code, round.id, 'q'), 400, 'letter_not_allowed');
        await refuses(ask(db, 'ana', code, round.id, '5'), 400, 'bad_letter');
        landed(db, code, 'free');
        const found = await ask(db, 'ana', code, round.id, 'W');
        assert.equal(found.round.turn.mine, true, 'a letter found keeps the turn');
        assert.equal(pointsOf(found, 'ana'), 70);
        assert.deepEqual(found.round.asked, [{ letter: 'w', found: true, by: 'ANA' }]);
        // Every place of the letter comes to light, and nothing else: the rest of each word stays hidden. The first word keeps its capital.
        assert.deepEqual(found.round.words, ['W_', 'w___', 'w______', 'w___', 'w___', 'w_____', 'w____']);
        assert.equal(found.round.slice, '', 'the slice is spent');
        await refuses(ask(db, 'ana', code, round.id, 'w'), 409, 'spin_first');
        landed(db, code, 'free');
        await refuses(ask(db, 'ana', code, round.id, 'w'), 400, 'letter_again');
        const vain = await ask(db, 'ana', code, round.id, ABSENT);
        assert.equal(vain.round.turn.name, 'BO', 'a letter in vain passes the turn');
        assert.equal(vain.round.turn.mine, false);
        assert.equal(pointsOf(vain, 'ana'), 70, 'and costs nothing');
        assert.equal(vain.round.turnNo, 2);
        assert.equal(vain.round.turn.holds, ROOM.verdictMs / 1000, 'and the letter in vain stands as a verdict before the next turn begins');
        assert.deepEqual(vain.round.trail.map((one) => [one.type, one.by, one.letter, one.found, one.points]), [
            ['letter', 'ANA', 'w', true, 70],
            ['letter', 'ANA', 'b', false, 0]
        ]);
        assert.equal((await state(db, 'bo', code)).round.turn.mine, true);
    });

    it('gives the double under double or nothing, and takes back all the round gave on a letter in vain', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'free');
        await ask(db, 'ana', code, round.id, 'w');
        landed(db, code, 'double');
        const doubled = await ask(db, 'ana', code, round.id, 'e');
        assert.equal(pointsOf(doubled, 'ana'), 70 + 60, 'three places at twenty');
        assert.equal(doubled.round.turn.mine, true);
        landed(db, code, 'double');
        const lost = await ask(db, 'ana', code, round.id, absentIn(POOL[0].phrase));
        assert.equal(pointsOf(lost, 'ana'), 0, 'nothing of the round is left');
        assert.equal(lost.round.turn.name, 'BO');
        landed(db, code, 'double');
        await refuses(ask(db, 'bo', code, round.id, 'n'), 409, 'verdict_standing');
        turned(db, code, 1);
        const keptTurn = await ask(db, 'bo', code, round.id, 'n');
        assert.equal(pointsOf(keptTurn, 'bo'), [...lettersOf(POOL[0].phrase)].filter((one) => one === 'n').length * 20);
        assert.equal(keptTurn.round.turn.name, 'BO');
    });

    it('ends the round where the last letter comes to light: the round is the asker’s, as if the phrase had been said', async () => {
        const { db, code } = await room(['ana', 'bo'], { phrases: [FROGS] });
        const { round } = await open(db, 'bo', code);
        let view = { round };
        for (const letter of FROG_LETTERS) {
            landed(db, code, 'free');
            view = await ask(db, 'ana', code, round.id, letter);
            if (letter !== FROG_LETTERS.at(-1)) {
                assert.equal(view.round.phase, 'playing');
                assert.equal(view.round.turn.mine, true);
            }
        }
        assert.equal(view.round.phase, 'done');
        assert.equal(view.round.words.join(' '), FROGS.phrase);
        assert.equal(view.round.secret?.kind, FROGS.kind);
        assert.equal(view.round.secret?.param, FROGS.param);
        assert.deepEqual({ ...view.round.end, at: 0 }, { how: 'complete', by: 'ANA', mine: true, at: 0 });
        assert.equal(pointsOf(view, 'ana'), lettersOf(FROGS.phrase).length * 10 + ROOM.phraseBonus);
        assert.equal(view.round.turn, null);
        assert.equal(view.round.slice, '');
        assert.equal(view.tally.find((one) => one.name === 'ANA')?.rounds, 1);
        assert.equal(roundRow(db, code).winner, 'ana');
        assert.equal(roundRow(db, code).how, 'complete');
        await refuses(ask(db, 'ana', code, round.id, 'a'), 409, 'round_over');
        await refuses(spin(db, 'ana', code, round.id), 409, 'round_over');
    });

    it('gives the hint to whoever takes it alone, and keeps the turn with them', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'hint');
        const took = await ask(db, 'ana', code, round.id, '');
        assert.equal(took.round.hint, 'ruleta.hint_tautogram', 'the hint names the kind of the secret, to this player alone');
        assert.equal(took.round.secret, null);
        assert.equal(took.round.turn.mine, true);
        assert.equal(took.round.slice, '');
        assert.equal(pointsOf(took, 'ana'), 0);
        assert.deepEqual(took.round.trail.map((one) => [one.type, one.by, one.mine]), [['hint', 'ANA', true]]);
        const other = await state(db, 'bo', code);
        assert.equal(other.round.hint, '');
        assert.equal(other.round.secret, null);
        assert.deepEqual(other.round.trail.map((one) => [one.type, one.by, one.mine]), [['hint', 'ANA', false]]);
        // The wheel never gives the hint again to one who took it: it is not among the slices that may come.
        assert.equal(playableSlices([], 'en', FROGS.phrase, true).includes('hint'), false);
    });

    it('passes by itself when its minute is spent, or its player is gone, and stands still while nobody is at the table', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        await open(db, 'cleo', code);
        turned(db, code, ROOM.turnSeconds + 1);
        const late = await state(db, 'bo', code);
        assert.equal(late.round.turn.name, 'BO', 'ana’s turn, spent, went to the next in the room’s order');
        assert.deepEqual(late.round.turn.mine, true);
        assert.deepEqual(late.round.trail.map((one) => [one.type, one.by, one.why]), [['pass', 'ANA', 'time']]);
        assert.equal(late.round.turnNo, 2);
        assert.equal(late.round.turn.holds, 0, 'a turn that passes by itself stands no verdict');
        assert.ok(late.round.turn.left > ROOM.turnSeconds - 3, 'and the next turn’s clock began then');

        // A player taken out of the room while their turn it is loses it at once; the turn goes around to the first of those left.
        await kick(db, 'ana', code, 'bo');
        const after = await state(db, 'cleo', code);
        assert.deepEqual(after.members.map((one) => one.name), ['ANA', 'CLEO']);
        assert.equal(after.round.turn.name, 'ANA');
        assert.deepEqual(after.round.trail.map((one) => [one.type, one.by, one.why]), [
            ['pass', 'ANA', 'time'],
            ['pass', 'BO', 'gone']
        ]);
        assert.equal(after.round.turnNo, 3);

        // A page quiet for forty seconds is gone too, and loses the turn at once.
        gone(db, 'ana', 0.7);
        const goneBy = await state(db, 'cleo', code);
        assert.equal(goneBy.round.turn.name, 'CLEO');
        assert.deepEqual(goneBy.round.trail.at(-1).why, 'gone');

        // While nobody is at the table nothing moves: a look does not pass a turn, whoever holds it.
        gone(db, 'cleo', 6);
        turned(db, code, ROOM.turnSeconds + 1);
        const before = roundRow(db, code).turn_no;
        assert.equal((await readRoom(db, 'cleo', code, DAY))?.view?.round?.turn?.name, 'CLEO');
        assert.equal(roundRow(db, code).turn_no, before, 'a look does not pass a turn');
        // Whoever comes back holds it at once, the other being gone.
        await state(db, 'ana', code);
        assert.equal(roundRow(db, code).turn_user, 'ana');
        assert.equal(roundRow(db, code).turn_no, before + 1);
        assert.equal(movesOf(db, code).filter((one) => one.type === 'pass').length, 4);
    });

    it('plays in the order the players entered, whoever comes late being last, and starts each round a seat on', async () => {
        const { db, code } = await room();
        addUser(db, 'cleo', { name: 'CLEO' });
        const first = await open(db, 'bo', code);
        assert.equal(first.round.turn.name, 'ANA');
        await joinRoom(db, { userId: 'cleo', code, day: DAY });
        turned(db, code, ROOM.turnSeconds + 1);
        assert.equal((await state(db, 'cleo', code)).round.turn.name, 'BO');
        turned(db, code, ROOM.turnSeconds + 1);
        assert.equal((await state(db, 'cleo', code)).round.turn.name, 'CLEO', 'who came in late is last');
        turned(db, code, ROOM.turnSeconds + 1);
        assert.equal((await state(db, 'cleo', code)).round.turn.name, 'ANA', 'and around to the first');
        await close(db, 'ana', code);
        assert.equal((await open(db, 'cleo', code)).round.turn.name, 'BO', 'the second round begins a seat on');
        await close(db, 'ana', code);
        assert.equal((await open(db, 'cleo', code)).round.turn.name, 'CLEO');
        await close(db, 'ana', code);
        assert.equal((await open(db, 'cleo', code)).round.turn.name, 'ANA');
    });
});

// ── Naming ──────────────────────────────────────────────────────────────

describe('saying the phrase and naming the secret', () => {
    it('gives the round to whoever says the phrase, and passes the turn of whoever says it wrong', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await refuses(say(db, 'ana', code, round.id, '   '), 400, 'bad_guess');
        const wrong = await say(db, 'ana', code, round.id, 'We went walking');
        assert.equal(wrong.verdict, 'wrong');
        assert.equal(wrong.view.round.phase, 'playing');
        assert.equal(wrong.view.round.turn.name, 'BO');
        assert.deepEqual(wrong.view.round.trail.map((one) => [one.type, one.by, one.phrase, one.ok]), [['guess', 'ANA', true, false]]);
        assert.equal(pointsOf(wrong.view, 'ana'), 0, 'a wrong naming costs nothing but the turn');
        assert.equal(wrong.view.round.turn.holds, ROOM.verdictMs / 1000, 'and what was said stands as a verdict before the next turn begins');
        landed(db, code, 'free');
        await refuses(say(db, 'bo', code, round.id, POOL[0].phrase), 409, 'verdict_standing');
        turned(db, code, 1);
        const right = await say(db, 'bo', code, round.id, 'We went WALKING with wild, winter winds');
        assert.equal(right.verdict, 'right');
        assert.equal(right.view.round.phase, 'done');
        assert.equal(right.view.status, 'done');
        assert.deepEqual({ ...right.view.round.end, at: 0 }, { how: 'phrase', by: 'BO', mine: true, at: 0 });
        assert.ok(Math.abs(Number(right.view.round.end?.at) - right.view.now) < 1500, 'the end has its moment, by the server’s clock');
        assert.equal(pointsOf(right.view, 'bo'), ROOM.phraseBonus);
        assert.equal(right.view.round.words.join(' '), POOL[0].phrase);
        assert.equal(right.view.round.secret?.kind, 'tautogram');
        assert.equal(right.view.canClose, false);
        assert.equal(right.view.canOpen, true);
        assert.equal(right.view.tally.find((one) => one.name === 'BO')?.rounds, 1);
        await refuses(say(db, 'ana', code, round.id, POOL[0].phrase), 409, 'round_over');
    });

    it('gives the round, with more, to whoever names the secret; a lesser truth and a wrong naming pass the turn', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        await refuses(name(db, 'ana', code, round.id, 'nonsense', 'w'), 400, 'bad_guess');
        await refuses(name(db, 'ana', code, round.id, 'tautogram', 'q'), 400, 'bad_guess');
        // The phrase keeps a weaker truth too: no letter o is in it, and o is a letter a phrase may be asked to leave out.
        const weaker = await name(db, 'ana', code, round.id, 'without', 'o');
        assert.equal(weaker.verdict, 'weaker');
        assert.equal(weaker.view.round.turn.name, 'BO');
        assert.deepEqual(weaker.view.round.trail.at(-1), { type: 'guess', by: 'ANA', mine: true, letter: '', found: false, slice: '', points: 0, ok: false, weaker: true, phrase: false, said: '', why: 'without:o' });
        await refuses(name(db, 'bo', code, round.id, 'carries', 'a'), 409, 'verdict_standing');
        turned(db, code, 1);
        const wrong = await name(db, 'bo', code, round.id, 'carries', 'a');
        assert.equal(wrong.verdict, 'wrong');
        assert.equal(wrong.view.round.turn.name, 'ANA');
        assert.equal(wrong.view.round.trail.at(-1).why, 'carries:a');
        // A slice that waited is dropped by a naming.
        landed(db, code, 'free');
        await refuses(name(db, 'ana', code, round.id, 'tautogram', 'w'), 409, 'verdict_standing');
        turned(db, code, 1);
        const right = await name(db, 'ana', code, round.id, 'tautogram', 'w');
        assert.equal(right.verdict, 'right');
        assert.equal(right.view.round.phase, 'done');
        assert.deepEqual({ ...right.view.round.end, at: 0 }, { how: 'rule', by: 'ANA', mine: true, at: 0 });
        assert.equal(right.view.round.secret?.param, 'w');
        assert.equal(pointsOf(right.view, 'ana'), ROOM.ruleBonus);
        assert.equal(right.view.round.slice, '');
        assert.deepEqual(movesOf(db, code).slice(-2).map((one) => [one.type, one.ok, one.phrase, one.why]), [
            ['guess', 1, 0, 'tautogram:w'],
            ['end', 0, 0, 'rule']
        ]);
        assert.deepEqual(right.view.earlier, []);
        const next = await open(db, 'bo', code);
        assert.equal(next.round.no, 2);
        assert.equal(next.round.words.join(' ').includes('_'), true);
        assert.deepEqual(next.earlier, [{ no: 1, how: 'rule', by: 'ANA', points: ROOM.ruleBonus }]);
        assert.deepEqual(next.tally.map((one) => [one.name, one.points, one.rounds]), [['ANA', ROOM.ruleBonus, 1], ['BO', 0, 0]]);
    });

    it('stands a letter asked for in vain as a verdict too: nothing moves until the next turn begins, and then it has its whole minute', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'free');
        const vain = await ask(db, 'ana', code, round.id, ABSENT);
        assert.equal(vain.round.turn.name, 'BO');
        assert.equal(vain.round.turn.holds, ROOM.verdictMs / 1000, 'the verdict stands before the next turn begins');
        assert.equal(vain.round.turn.left, ROOM.turnSeconds, 'and the next turn keeps its whole time');
        landed(db, code, 'free');
        await refuses(spin(db, 'bo', code, round.id), 409, 'verdict_standing');
        await refuses(ask(db, 'bo', code, round.id, 'a'), 409, 'verdict_standing');
        await refuses(say(db, 'bo', code, round.id, 'We went walking'), 409, 'verdict_standing');
        // A page may still look: it reads the verdict there.
        const seen = await state(db, 'bo', code);
        assert.equal(seen.round.turn.mine, true);
        assert.ok(seen.round.turn.holds > 0);
        assert.deepEqual([seen.round.trail.at(-1)?.type, seen.round.trail.at(-1)?.letter, seen.round.trail.at(-1)?.found], ['letter', ABSENT, false]);
        // Whoever runs the room may still close the round over a verdict.
        assert.equal((await state(db, 'ana', code)).canClose, true);
        // The pause over, the next player has the whole minute and plays.
        turned(db, code, 1);
        const after = await state(db, 'bo', code);
        assert.equal(after.round.turn.holds, 0);
        const played = await ask(db, 'bo', code, round.id, 'a');
        assert.equal(played.round.trail.at(-1)?.by, 'BO', 'the next player plays under the slice that waited');
    });

    it('keeps on the trail what a phrase said was, for the table to read, and gives the end its moment', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        const wrong = await say(db, 'ana', code, round.id, '  We went   walking\n with wild winds ');
        assert.equal(wrong.view.round.trail.at(-1)?.said, 'We went walking with wild winds');
        assert.equal(wrong.view.round.trail.at(-1)?.why, 'We went walking with wild winds', 'kept where the kind of a naming goes, which a saying has none of');
        turned(db, code, 1);
        const right = await say(db, 'bo', code, round.id, POOL[0].phrase);
        assert.equal(right.verdict, 'right');
        assert.equal(right.view.round.trail.at(-2)?.said, POOL[0].phrase, 'the phrase as it was said stands before the ending');
        assert.equal(right.view.round.trail.at(-1)?.type, 'end');
        assert.equal(typeof right.view.round.end?.at, 'number');
    });
});

// ── Whoever runs the room, and who is in it ─────────────────────────────

describe('whoever runs the room, and who is in it', () => {
    it('closes the round whatever is done: nobody takes it, the secret is told, and what each earned stays', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'free');
        await ask(db, 'ana', code, round.id, 'w');
        await refuses(close(db, 'bo', code), 403, 'not_host');
        const closed = await close(db, 'ana', code);
        assert.equal(closed.round.phase, 'done');
        assert.deepEqual({ ...closed.round.end, at: 0 }, { how: 'closed', by: 'ANA', mine: true, at: 0 });
        assert.equal(closed.round.secret?.kind, 'tautogram');
        assert.equal(pointsOf(closed, 'ana'), 70);
        assert.equal(closed.tally.find((one) => one.name === 'ANA')?.rounds, 0);
        assert.equal(closed.canOpen, true);
        assert.equal(closed.canClose, false);
        await refuses(close(db, 'ana', code), 409, 'no_round');
        assert.equal((await state(db, 'bo', code)).round.end.mine, false);
    });

    it('closes by itself a round of another day at the first ask, and opens the day’s own after it', async () => {
        const { db, code } = await room();
        await addPhrases(db, { day: TOMORROW });
        await open(db, 'ana', code);
        await refuses(open(db, 'ana', code), 409, 'round_open');
        const morning = await state(db, 'bo', code, TOMORROW);
        assert.equal(morning.status, 'done');
        assert.deepEqual({ ...morning.round.end, at: 0 }, { how: 'closed', by: '', mine: false, at: 0 });
        assert.equal(morning.canOpen, true);
        assert.equal(morning.tally.length, 2, 'yesterday’s points are not today’s');
        assert.deepEqual(morning.tally.map((one) => one.points), [0, 0]);
        const opened = await open(db, 'ana', code, fakeAi(), TOMORROW);
        assert.equal(opened.round.no, 2);
        assert.equal(opened.round.day, TOMORROW);
        assert.equal(roundRow(db, code).phrase, POOL[0].phrase, 'the phrases of another day are not that day’s: the first of today’s waiting is taken');
    });

    it('is handed to another by whoever runs it, and taken from whoever ran it and left', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        await open(db, 'ana', code);
        await refuses(hand(db, 'bo', code, 'cleo'), 403, 'not_host');
        await refuses(hand(db, 'ana', code, 'nobody'), 404, 'no_member');
        await refuses(hand(db, 'ana', code, 'ana'), 409, 'already_host');
        const handed = await hand(db, 'ana', code, 'cleo');
        assert.equal(handed.host, false);
        assert.deepEqual(handed.members.map((one) => [one.name, one.host]), [['ANA', false], ['BO', false], ['CLEO', true]]);
        assert.equal(handed.canClose, false);
        assert.equal((await state(db, 'cleo', code)).canClose, true);
        gone(db, 'cleo');
        assert.equal((await state(db, 'bo', code)).canTakeHost, true);
        const taken = await makeHost(db, { userId: 'bo', code, day: DAY });
        assert.equal(taken.host, true);
    });

    it('takes a player out at any moment; what they earned stays, and they may come back with the code', async () => {
        const { db, code } = await room(['ana', 'bo', 'cleo']);
        const { round } = await open(db, 'ana', code);
        await refuses(kick(db, 'bo', code, 'cleo'), 403, 'not_host');
        await refuses(kick(db, 'ana', code, 'ana'), 400, 'bad_target');
        await refuses(kick(db, 'ana', code, 'nobody'), 404, 'no_member');
        landed(db, code, 'free');
        await ask(db, 'ana', code, round.id, 'w');
        await kick(db, 'ana', code, 'bo');
        await refuses(state(db, 'bo', code), 403, 'not_a_member');
        const left = await state(db, 'cleo', code);
        assert.deepEqual(left.members.map((one) => one.name), ['ANA', 'CLEO']);
        assert.deepEqual(left.round.scores.map((one) => [one.name, one.points]), [['ANA', 70], ['CLEO', 0]]);
        const back = await joinRoom(db, { userId: 'bo', code, day: DAY });
        assert.deepEqual(back.members.map((one) => one.name), ['ANA', 'CLEO', 'BO'], 'bo comes back last in the order');
        assert.equal(back.round.turn.name, 'ANA', 'the turn never was bo’s: ana found a letter and kept it');
        turned(db, code, ROOM.turnSeconds + 1);
        assert.equal((await state(db, 'cleo', code)).round.turn.name, 'CLEO');
        turned(db, code, ROOM.turnSeconds + 1);
        assert.equal((await state(db, 'ana', code)).round.turn.name, 'BO', 'and the one who came back is asked after those who stayed');
    });

    it('is left for good by whoever leaves, with what they earned staying in its round', async () => {
        const { db, code } = await room();
        const { round } = await open(db, 'ana', code);
        landed(db, code, 'free');
        await ask(db, 'ana', code, round.id, 'w');
        await leaveRoom(db, { userId: 'bo', code, day: DAY });
        await refuses(state(db, 'bo', code), 403, 'not_a_member');
        await refuses(leaveRoom(db, { userId: 'bo', code, day: DAY }), 403, 'not_a_member');
        const alone = await state(db, 'ana', code);
        assert.deepEqual(alone.members.map((one) => one.name), ['ANA']);
        assert.equal(alone.round.turn.name, 'ANA', 'a round goes on with one who stays');
        assert.equal(alone.canOpen, false);
        assert.deepEqual(await listRooms(db, 'bo', DAY), []);
    });
});

// ── The ways in ─────────────────────────────────────────────────────────

describe('the ways in', () => {
    it('tell a stranger only enough to decide to join, and a member everything', async () => {
        const { db, code } = await room();
        assert.deepEqual(await readRoom(db, 'stranger', code, DAY, { missKey: 'a-stranger' }), { view: null, preview: { locale: 'en', members: 2, full: false, status: 'idle' } });
        await open(db, 'ana', code);
        const stranger = await readRoom(db, 'stranger', code, DAY, { missKey: 'a-stranger' });
        assert.equal(stranger?.preview?.status, 'playing');
        assert.equal(JSON.stringify(stranger).includes('winter'), false);
        const member = await readRoom(db, 'ana', code, DAY);
        assert.equal(member?.view?.status, 'playing');
        assert.equal(member?.preview, null);
        assert.equal(await readRoom(db, 'ana', 'ZZZZZ', DAY), null);
    });

    it('list, for the door, the rooms of Ruleta the player is in with how the latest round stands, and none of another game', async () => {
        const { db, code } = await room();
        const idle = await listRooms(db, 'ana', DAY);
        assert.deepEqual(idle, [{ code, locale: 'en', members: 2, status: 'idle' }]);
        await open(db, 'ana', code);
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'playing');
        await close(db, 'ana', code);
        assert.equal((await listRooms(db, 'bo', DAY))[0].status, 'done');
        assert.equal((await listRooms(db, 'bo', TOMORROW))[0].status, 'idle', 'a round of an earlier day is over, whatever it says');
        await startMiroirRoom(db, { userId: 'bo', locale: 'en', day: DAY });
        assert.equal((await listRooms(db, 'bo', DAY)).length, 1, 'a room of Miroir is no room of Ruleta');
    });

    it('let a guest play, and carry their moves, their turn and their rounds to the account they open', async () => {
        const { db, code } = await room([GUEST, 'bo']);
        const { round } = await open(db, GUEST, code);
        assert.equal(round.turn.mine, true);
        assert.match(round.turn.name, /^Guest /);
        landed(db, code, 'free');
        const played = await ask(db, GUEST, code, round.id, 'w');
        assert.equal(played.round.scores.find((one) => one.mine)?.points, 70);
        addUser(db, 'ana', { name: 'ANA' });
        await claimAnonymousWork(db, GUEST, 'ana');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM ruleta_room_moves WHERE user_id = ?', GUEST)[0].n, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM ruleta_room_moves WHERE user_id = ?', 'ana')[0].n, 1);
        const member = await state(db, 'ana', code);
        assert.equal(member.host, true, 'the room the guest ran is run by the member');
        assert.equal(member.round.turn.mine, true, 'and their turn is theirs');
        assert.equal(member.round.turn.name, 'ANA');
        assert.deepEqual(member.round.scores.map((one) => [one.name, one.points, one.mine]), [['ANA', 70, true], ['BO', 0, false]]);
        assert.equal(member.round.trail[0].mine, true);
        await close(db, 'ana', code);
        const opened = await open(db, 'ana', code);
        assert.equal(opened.round.turn.name, 'BO', 'the second round begins a seat on');
    });
});

describe('the ways to the room', () => {
    it('keep the ways to the room to its eleven endpoints, and its tables to the one migration', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/ruleta/room', import.meta.url)).sort(), ['ask', 'close', 'guess', 'host', 'join', 'kick', 'leave', 'open', 'spin', 'start', 'state']);
        assert.deepEqual(readdirSync(new URL('../migrations', import.meta.url)).filter((file) => /^0032_/.test(file)), ['0032_ruleta_rooms.sql']);
        const db = new SqliteD1();
        const columns = (/** @type {string} */ table) => db.rows(`PRAGMA table_info(${table})`).map((row) => String(row.name));
        assert.deepEqual(columns('ruleta_room_rounds'), ['id', 'room_id', 'round_no', 'day', 'day_id', 'kind', 'param', 'phrase', 'model', 'reserved', 'phase', 'slice', 'turn_user', 'turn_at', 'turn_no', 'how', 'winner', 'ended_at', 'created_at']);
        assert.deepEqual(columns('ruleta_room_moves'), ['id', 'round_id', 'user_id', 'type', 'letter', 'found', 'slice', 'points', 'ok', 'weaker', 'phrase', 'why', 'created_at']);
        const unique = (/** @type {string} */ table) => db.rows(`PRAGMA index_list(${table})`).map((row) => String(row.name));
        assert.ok(unique('ruleta_room_rounds').includes('ruleta_room_rounds_room'));
        assert.ok(unique('ruleta_room_rounds').includes('ruleta_room_rounds_phrase'), 'no two rounds play one phrase');
    });

    it('answers a saying or a naming with the room itself, as the page reads it, and the verdict beside it', async () => {
        const day = ruletaDay();
        const { db, code } = await room(['ana', 'bo'], { day });
        const { round } = await open(db, 'ana', code, fakeAi(), day);
        /** As the page asks the way: a player at a local address. @param {Record<string, unknown>} body @param {string} [who] */
        const ask = (body, who = 'ana') => {
            const path = '/api/ruleta/room/guess';
            return guessRoute({
                locals: { db, user: { id: who } },
                cookies: { get: () => undefined },
                request: new Request(`http://127.0.0.1:8788${path}`, { method: 'POST', headers: { origin: 'http://127.0.0.1:8788', 'content-type': 'application/json' }, body: JSON.stringify(body) }),
                url: new URL(`http://127.0.0.1:8788${path}`)
            });
        };
        const wrong = await ask({ code, roundId: round.id, phrase: 'We went walking' });
        assert.equal(wrong.status, 200);
        const wrongBody = await wrong.json();
        assert.equal(wrongBody.code, code, 'the room itself is at the top');
        assert.equal(wrongBody.verdict, 'wrong');
        assert.equal(wrongBody.round.turn.name, 'BO');
        assert.equal(wrongBody.round.turn.holds, ROOM.verdictMs / 1000, 'what was said stands as a verdict before the next turn begins');
        const tooSoon = await ask({ code, roundId: round.id, kind: POOL[0].kind, param: POOL[0].param }, 'bo');
        assert.equal(tooSoon.status, 409);
        assert.equal((await tooSoon.json()).error, 'verdict_standing');
        turned(db, code, 1);
        // The turn is bo's now: the naming is bo's, and takes the round.
        const right = await ask({ code, roundId: round.id, kind: POOL[0].kind, param: POOL[0].param }, 'bo');
        assert.equal(right.status, 200);
        const rightBody = await right.json();
        assert.equal(rightBody.code, code);
        assert.equal(rightBody.verdict, 'right');
        assert.equal(rightBody.round.phase, 'done');
        assert.equal(rightBody.round.end.how, 'rule');
        assert.equal(rightBody.round.end.mine, true);
    });
});

// ── Two asks that arrive together ───────────────────────────────────────

describe('a round of another day, asked after by two pages at once', () => {
    it('is closed once: the page that closed it says so, and not the other', async () => {
        const { db, code } = await room();
        await open(db, 'ana', code);
        const roundId = roundIdOf(db, code);
        // Another page closed the round between this page's reading and its writing.
        const putBack = beforeTheWrite(db, "SET phase = 'done', how = 'closed'", () => {
            db.db.prepare("UPDATE ruleta_room_rounds SET phase = 'done', how = 'closed', slice = '', ended_at = datetime('now') WHERE id = ?").run(roundId);
        });
        try {
            const morning = await state(db, 'bo', code, TOMORROW);
            assert.equal(morning.status, 'done');
        } finally {
            putBack();
        }
        assert.equal(movesOf(db, code).filter((one) => one.type === 'end' && one.why === 'closed').length, 0, 'not said again by the page that did not close it');
    });
});
