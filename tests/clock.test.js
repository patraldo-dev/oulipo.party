// The writing clock (src/lib/oulipo/clock-rules.js, src/lib/server/clock.js):
// where a clock stands, what the server keeps of one, and what each game
// gives way to under it — and only under it. A round without a clock open on
// the server plays by every rule it ever had, whatever a page may say.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CLOCK, ROOM_CLOCK, clockLeft, clockMinutes, clockPhase, clockReadout, roomClockOf } from '../src/lib/oulipo/clock-rules.js';
import { analyze, countWords } from '../src/lib/oulipo/engine.js';
import { SMUGGLE, pickFiveWords, scoreGuesses } from '../src/lib/oulipo/smuggle-rules.js';
import { SNEAK, scoreSneak } from '../src/lib/oulipo/sneak-rules.js';
import { DUEL } from '../src/lib/oulipo/duel-rules.js';
import { dailyLetters } from '../src/lib/oulipo/vanish-rules.js';
import { clockMarks, clockView, closeClock, dropClock, openClock, readClock } from '../src/lib/server/clock.js';
import { DuelError, duelClockKey, duelClockRound, duelDay, lockDuel, prepareDuel } from '../src/lib/server/oulipo-duel.js';
import { ensureSmuggleDay, readSmuggleEntry, smuggleClockKey, submitSmuggle } from '../src/lib/server/smuggle.js';
import { getVanishBoard, readVanishEntries, submitVanish, vanishClockKey, vanishStatus } from '../src/lib/server/vanish.js';
import { createRoom as startSiege, dropClock as putOutSiegeClock, joinRoom as joinSiege, lockSiege, openClock as lightSiegeClock, prepareSiege, siegeClockKey, siegeClockRound, sitOut as siegeSitOut, stateOf as siegeState } from '../src/lib/server/siege.js';
import { createRoom as startSneak, dropClock as putOutSneakClock, guessSneak, joinRoom as joinSneak, lockSneak, nextRound as nextSneakRound, openClock as lightSneakClock, prepareSneak, sneakClockKey, sneakClockRound, sneakReadClockKey, stateOf as sneakState, stopClock } from '../src/lib/server/sneak.js';
import { POST as stopRoute } from '../src/routes/api/sneak/clock/stop/+server.js';
import { lightRoomClock, putOutRoomClock } from '../src/lib/server/room-clock.js';
import { POST as guessRoute } from '../src/routes/api/sneak/guess/+server.js';
import { SqliteD1, SCENES, addPrompt, addUser, beforeTheWrite, fakeAi } from './helpers.js';

// Days safely in the past, so that nothing here depends on the real calendar.
const DAY = '2026-11-20';
const DUEL_DAY = '2026-11-23';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** The count before a sheet opens, in ms. */
const COUNT = CLOCK.countSeconds * SECOND;

const PROMPT = 'Write about a door left open on the last night of winter, and what walks in.';
/** Gulliver's hidden piece: rich enough to deal from. */
const PIECE =
    'The lighthouse keeper poured lukewarm coffee into a chipped enamel mug and watched the fog swallow the harbor. ' +
    'Somewhere beneath the water, a sunken trawler held its rusted secrets, and the buoy moaned against the kelp. ' +
    'She opened a weathered logbook, its pages soft with salt, and read about a winter storm that shattered the lantern glass. ' +
    'A curlew wandered across the shingle, probing the wrack for crabs, indifferent to her melancholy. ' +
    'When twilight deepened, she climbed the spiral staircase, lit the wick, and listened to the machinery hum. ' +
    'The beam swept across the headland, touching a derelict cottage, a tangle of blackthorn, a deserted cove.';

/** Gulliver's blind guess for a piece: his picks, then his remark. @param {string[]} words */
const blind = (words) => fakeAi([JSON.stringify({ guesses: words }), 'A remark.']);

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

const keysOf = (/** @type {string} */ story, /** @type {import('../src/lib/oulipo/types.js').Lang} */ lang) =>
    analyze(story, lang).types.map((type) => type.key);

describe('clock-rules: lengths, the count, the last seconds, the face', () => {
    it('gives a round one of five lengths, and the first of them to anything else', () => {
        assert.deepEqual([...CLOCK.minutes], [2, 3, 5, 10, 15]);
        assert.equal(clockMinutes(2), 2);
        assert.equal(clockMinutes('10'), 10);
        assert.equal(clockMinutes(15), 15);
        for (const other of [0, 1, 7, 60, -5, null, undefined, 'soon', {}]) assert.equal(clockMinutes(other), CLOCK.defaultMinutes);
        assert.equal(CLOCK.defaultMinutes, 5);
        assert.equal(CLOCK.countSeconds, 10);
        assert.equal(CLOCK.warnSeconds, 5);
    });

    it('counts ten to one over the sheet, runs, calls out the last five seconds, and runs out', () => {
        const opened = 1_800_000_000_000;
        const clock = { startsAt: opened + COUNT, endsAt: opened + COUNT + 5 * MINUTE };
        assert.equal(clockPhase(clock, opened), 'count');
        // Ten at the first moment, one in the last second before the sheet opens, never zero.
        assert.equal(clockLeft(clock, opened), 10);
        assert.equal(clockLeft(clock, opened + 1), 10);
        assert.equal(clockLeft(clock, opened + COUNT - SECOND), 1);
        assert.equal(clockLeft(clock, opened + COUNT - 1), 1);

        assert.equal(clockPhase(clock, clock.startsAt), 'run');
        assert.equal(clockReadout(clockLeft(clock, clock.startsAt)), '5:00');
        // Twenty-three seconds in: four minutes and thirty-seven left.
        assert.equal(clockPhase(clock, clock.startsAt + 23_000), 'run');
        assert.equal(clockReadout(clockLeft(clock, clock.startsAt + 23_000)), '4:37');
        assert.equal(clockReadout(clockLeft(clock, clock.startsAt + 63_000)), '3:57');

        assert.equal(clockPhase(clock, clock.endsAt - 5_001), 'run');
        assert.equal(clockPhase(clock, clock.endsAt - 5_000), 'low');
        assert.equal(clockReadout(clockLeft(clock, clock.endsAt - 5_000)), '0:05');
        assert.equal(clockPhase(clock, clock.endsAt - 1), 'low');
        assert.equal(clockReadout(clockLeft(clock, clock.endsAt - 1)), '0:01');

        assert.equal(clockPhase(clock, clock.endsAt), 'out');
        assert.equal(clockLeft(clock, clock.endsAt), 0);
        assert.equal(clockLeft(clock, clock.endsAt + MINUTE), 0);
        assert.equal(clockReadout(-3), '0:00');
    });
});

describe('a dealt word the piece does not hold', () => {
    const words = ['lantern', 'curlew', 'brass', 'tide', 'kelp'];

    it('is neither caught nor smuggled in Smuggle', () => {
        const story = 'She carried the lantern past the curlew and the brass rail, along a cold and quiet shore at first light.';
        // Gulliver picks three dealt words; the piece holds two of them.
        const scored = scoreGuesses(story, words, ['lantern', 'curlew', 'tide'], 'en');
        assert.deepEqual(scored.absent, ['tide', 'kelp']);
        assert.deepEqual(scored.spotted, ['lantern', 'curlew']);
        assert.deepEqual(scored.smuggledWords, ['brass']);
        assert.deepEqual(scored.guesses, ['lantern', 'curlew'], 'a word not in the piece is no guess');
        assert.equal(scored.smuggled, 1);
        assert.equal(scored.spottedCount, 2);
        // A piece that holds all five is scored as it ever was.
        const whole = `${story} The tide left kelp on the stones.`;
        const full = scoreGuesses(whole, words, ['lantern', 'curlew', 'tide'], 'en');
        assert.deepEqual(full.absent, []);
        assert.deepEqual(full.smuggledWords, ['brass', 'kelp']);
        assert.equal(full.smuggled, 2);
    });

    it('earns nobody anything in Sneakle', () => {
        const whole = 'We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter, speaking of lantern, curlew, brass, tide and kelp.';
        const part = 'We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter, speaking of lantern and brass.';
        const entries = [
            { userId: 'ana', words, story: part },
            { userId: 'bo', words: ['dock', 'clerk', 'mugs', 'counter', 'warm'], story: whole }
        ];
        // Bo reads Ana and picks two words of hers that are not there and one that is; Ana reads Bo and catches two of his.
        const guesses = [
            { entryUserId: 'ana', readerId: 'bo', words: ['tide', 'lantern'] },
            { entryUserId: 'bo', readerId: 'ana', words: ['dock', 'clerk'] }
        ];
        const scored = scoreSneak({ entries, guesses, lang: 'en' });
        // Of Ana's five, one was caught and two were never in the piece: only brass got past Bo. Ana caught two of Bo's words as she read.
        assert.deepEqual(scored.players.find((one) => one.userId === 'ana'), { userId: 'ana', words, story: part, smuggled: 1, caught: 2, bonus: 0, score: 3 });
        const anaPiece = scored.pieces.find((one) => one.userId === 'ana');
        assert.deepEqual(anaPiece?.words.map((one) => [one.word, one.absent]), [
            ['lantern', false],
            ['curlew', true],
            ['brass', false],
            ['tide', true],
            ['kelp', true]
        ]);
        const boPiece = scored.pieces.find((one) => one.userId === 'bo');
        assert.equal(boPiece?.words.every((one) => !one.absent), true);
        assert.equal(boPiece?.words.filter((one) => one.caughtBy.length === 0).length, 3);
    });
});

describe('the clock on the server', () => {
    it('opens a round under the clock after the count, and a round keeps the clock it has', async () => {
        const db = new SqliteD1();
        const round = { userId: 'ana', game: 'smuggle', roundKey: '2026-11-20:en' };
        assert.equal(await readClock(db, round), null, 'nothing open');

        const now = Date.now();
        const clock = await openClock(db, { ...round, minutes: 3, now });
        assert.ok(clock);
        assert.equal(clock.minutes, 3);
        assert.equal(clock.startsAt, now + COUNT, 'the sheet opens after the count');
        assert.equal(clock.endsAt, clock.startsAt + 3 * MINUTE);

        // Asked of it again — a page that came back — the answer is the clock that is open, wherever it stands.
        assert.deepEqual(await openClock(db, { ...round, minutes: 15, now: now + MINUTE }), clock);
        assert.deepEqual(await readClock(db, round), clock);

        // Another round of the same game has a clock of its own, and a length it cannot be given is the first one.
        const other = await openClock(db, { ...round, roundKey: '2026-11-21:en', minutes: 7, now });
        assert.ok(other);
        assert.notEqual(other.id, clock.id);
        assert.equal(other.minutes, CLOCK.defaultMinutes);
        assert.deepEqual(await readClock(db, round), clock, 'the first round keeps its clock');

        // The page takes the times, where the clock stands, and the server's now.
        const view = clockView(clock, clock.startsAt + 2 * MINUTE);
        assert.deepEqual(view.clock, { minutes: 3, startsAt: clock.startsAt, endsAt: clock.endsAt, phase: 'run' });
        assert.equal(view.serverNow, clock.startsAt + 2 * MINUTE);
        assert.equal(clockView(clock, now).clock?.phase, 'count');
        assert.equal(clockView(clock, clock.endsAt - SECOND).clock?.phase, 'low');
        assert.equal(clockView(clock, clock.endsAt).clock?.phase, 'out');
        assert.deepEqual(clockView(null, 7), { clock: null, serverNow: 7 });
    });

    it('takes the clock off a round, and closes it with the round', async () => {
        const db = new SqliteD1();
        const round = { userId: 'ana', game: 'duel', roundKey: 'round:1' };
        const clock = await openClock(db, { ...round, minutes: 5 });
        assert.ok(clock);
        await dropClock(db, round);
        assert.equal(await readClock(db, round), null);
        // Asking of a round with no clock is nothing.
        await dropClock(db, round);

        const again = await openClock(db, { ...round, minutes: 5 });
        assert.ok(again);
        assert.notEqual(again.id, clock.id, 'a new clock for the round');
        await closeClock(db, clock);
        assert.deepEqual(await readClock(db, round), again, 'closing a clock already closed touches nothing');
        await closeClock(db, again);
        assert.equal(await readClock(db, round), null);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM writing_clocks WHERE done_at IS NULL')[0].n, 0);
    });

    it('keeps how long a round was given, and how much of it went by when the round was sent', async () => {
        const db = new SqliteD1();
        const now = Date.now();
        const clock = await openClock(db, { userId: 'ana', game: 'siege', roundKey: 'round:1', minutes: 2, now });
        assert.ok(clock);
        assert.deepEqual(clockMarks(null, now), { timedMinutes: null, clockSeconds: null });
        // Sent during the count: nothing of the clock was used.
        assert.deepEqual(clockMarks(clock, now + 4_000), { timedMinutes: 2, clockSeconds: 0 });
        assert.deepEqual(clockMarks(clock, clock.startsAt + 37_400), { timedMinutes: 2, clockSeconds: 37 });
        // Sent after the clock ran out: the whole length, and no more.
        assert.deepEqual(clockMarks(clock, clock.endsAt + MINUTE), { timedMinutes: 2, clockSeconds: 120 });
    });

    it('gives way to nothing when its table cannot be read: the games go on without a clock', async () => {
        const db = new SqliteD1();
        db.db.exec('DROP TABLE writing_clocks');
        const round = { userId: 'ana', game: 'smuggle', roundKey: 'x' };
        assert.equal(await readClock(db, round), null);
        assert.equal(await openClock(db, { ...round, minutes: 5 }), null);
        await dropClock(db, round);
        await closeClock(db, { id: 'none', minutes: 5, startsAt: 0, endsAt: 0 });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM smuggle_entries')[0].n, 0, 'nothing else was touched');
    });
});

describe('Smuggle under the clock', () => {
    async function day(db) {
        const row = await ensureSmuggleDay(db, fakeAi([PROMPT, PIECE]), DAY, 'en');
        return /** @type {string[]} */ (JSON.parse(String(row.words)));
    }

    it('is not held to the five words, and a word it does not hold is nobody’s', async () => {
        const db = new SqliteD1();
        await addUser(db, 'ana');
        const words = await day(db);
        const withFour =
            `She carried the ${words[0]} past the ${words[1]} and the ${words[2]} rail, along a cold and quiet shore at first light, ` +
            'and set the heavy bag down on the wet stones. She held her coat close, turned toward home, and thought of nothing at all ' +
            `until the gate clicked shut behind her on the empty road, the ${words[3]} still in her hand.`;
        assert.ok(countWords(withFour) >= SMUGGLE.minWords, 'a piece, by its length');
        assert.equal(withFour.includes(words[4]), false);

        // No clock open: the ask means nothing, and the rule is the rule.
        await refuses(submitSmuggle(db, blind(words), { userId: 'ana', locale: 'en', day: DAY, story: withFour, timed: true }), 400, 'words_missing');

        const round = { userId: 'ana', game: 'smuggle', roundKey: smuggleClockKey(DAY, 'en') };
        assert.equal(round.roundKey, `${DAY}:en`);
        const clock = await openClock(db, { ...round, minutes: 5 });
        assert.ok(clock);
        const entry = await submitSmuggle(db, blind(words), { userId: 'ana', locale: 'en', day: DAY, story: withFour, timed: true });
        assert.deepEqual(entry.absent, [words[4]]);
        assert.equal(entry.spotted.includes(words[4]), false);
        assert.equal(entry.smuggledWords.includes(words[4]), false);
        assert.equal(entry.spottedCount + entry.smuggled, 4, 'only the words the piece holds are scored');
        assert.equal(entry.timedMinutes, 5);
        assert.equal(entry.clockSeconds, 0, 'sent during the count');
        assert.equal(await readClock(db, round), null, 'closed with the round');
        // A page that comes back reads the same.
        const kept = await readSmuggleEntry(db, 'ana', DAY, 'en');
        assert.deepEqual(kept?.absent, [words[4]]);
        assert.equal(kept?.timedMinutes, 5);
        assert.equal(kept?.clockSeconds, 0);

        // Another player, no clock, asked of the round without one: still every rule.
        await addUser(db, 'bo');
        await refuses(submitSmuggle(db, blind(words), { userId: 'bo', locale: 'en', day: DAY, story: withFour }), 400, 'words_missing');
        const whole = `${withFour} Then the ${words[4]} went with them.`;
        const full = await submitSmuggle(db, blind(words), { userId: 'bo', locale: 'en', day: DAY, story: whole });
        assert.deepEqual(full.absent, []);
        assert.equal(full.timedMinutes, null);
        assert.equal(full.clockSeconds, null);
    });

    it('still takes nothing under the clock that is not a piece', async () => {
        const db = new SqliteD1();
        await addUser(db, 'ana');
        const words = await day(db);
        const round = { userId: 'ana', game: 'smuggle', roundKey: smuggleClockKey(DAY, 'en') };
        const clock = await openClock(db, { ...round, minutes: 2 });
        assert.ok(clock);
        await refuses(submitSmuggle(db, blind(words), { userId: 'ana', locale: 'en', day: DAY, story: `Too short, with ${words[0]}.`, timed: true }), 400, 'story_too_short');
        await refuses(submitSmuggle(db, blind(words), { userId: 'ana', locale: 'en', day: DAY, story: '   ', timed: true }), 400, 'story_missing');
        assert.deepEqual(await readClock(db, round), clock, 'a round refused keeps its clock');
    });
});

describe('Vanish under the clock', () => {
    /** Words with none of each letter a first step may drop. */
    const POOLS = {
        R: ['calm', 'mist', 'hung', 'upon', 'an', 'old', 'bay', 'dock', 'at', 'dawn', 'as', 'two', 'tall', 'boats', 'slid', 'by', 'quiet', 'pilings', 'with', 'soft', 'waves'],
        S: ['warm', 'light', 'fell', 'upon', 'a', 'quiet', 'harbor', 'quay', 'at', 'dawn', 'and', 'two', 'old', 'boatmen', 'carried', 'heavy', 'lantern', 'oil', 'up', 'the', 'ramp'],
        N: ['a', 'clear', 'gray', 'sky', 'lit', 'up', 'the', 'old', 'harbor', 'wall', 'at', 'daybreak', 'while', 'two', 'small', 'craft', 'rocked', 'by', 'cold', 'salt', 'spray'],
        T: ['a', 'warm', 'gray', 'glow', 'hung', 'over', 'our', 'harbor', 'wall', 'as', 'calm', 'waves', 'rolled', 'by', 'cold', 'wooden', 'pilings', 'and', 'old', 'iron', 'rings'],
        L: ['a', 'warm', 'mist', 'hung', 'over', 'our', 'harbor', 'dock', 'at', 'dawn', 'as', 'two', 'dark', 'ships', 'moved', 'through', 'deep', 'gray', 'water', 'near', 'shore'],
        A: ['our', 'old', 'wooden', 'skiff', 'drifted', 'under', 'thick', 'mist', 'while', 'two', 'quiet', 'fishermen', 'hung', 'iron', 'hooks', 'beside', 'cold', 'stone', 'steps', 'by', 'dusk'],
        O: ['a', 'pale', 'mist', 'drifted', 'past', 'the', 'gray', 'quay', 'as', 'dark', 'waves', 'slapped', 'against', 'wet', 'granite', 'steps', 'and', 'tall', 'masts', 'creaked', 'nearby'],
        I: ['a', 'warm', 'sun', 'rose', 'above', 'our', 'gray', 'harbor', 'wall', 'as', 'two', 'calm', 'boats', 'floated', 'past', 'dark', 'stone', 'ramps', 'under', 'soft', 'clouds'],
        U: ['a', 'gray', 'mist', 'drifted', 'over', 'the', 'old', 'harbor', 'wall', 'at', 'dawn', 'as', 'two', 'tall', 'ships', 'glided', 'past', 'wet', 'stone', 'steps', 'nearby']
    };
    /** A clean piece of forty-five words without a step's letter. @param {string} banned */
    const without = (banned) => {
        const pool = /** @type {string[]} */ (POOLS[banned]);
        assert.ok(pool, `no fixture pool for ${banned}`);
        return Array.from({ length: 45 }, (_, i) => pool[i % pool.length]).join(' ') + '.';
    };
    const [letter, nextLetter] = dailyLetters(DAY, 'en');
    const clean = without(letter);
    const cleanNext = without(nextLetter);
    const round = (step) => ({ userId: 'ana', game: 'vanish', roundKey: vanishClockKey(DAY, 'en', step) });

    it('holds every rule until the clock runs out', async () => {
        const db = new SqliteD1();
        await addUser(db, 'ana');
        assert.equal(round(1).roundKey, `${DAY}:en:1`);
        const clock = await openClock(db, { ...round(1), minutes: 5 });
        assert.ok(clock);
        // Before the clock runs out, a slip is a slip, and the step is refused.
        await refuses(submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: `${clean} ${letter} ${letter.toLowerCase()}`, timed: true }), 400, 'banned_letter');
        await refuses(submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: 'Too short.', timed: true }), 400, 'story_too_short');

        const { entry } = await submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: clean, timed: true });
        assert.equal(entry.cleared, true);
        assert.equal(entry.slips, 0);
        assert.equal(entry.timedMinutes, 5);
        assert.equal(await readClock(db, round(1)), null, 'closed with the step');
        // An old row, from before the clock, is one that was cleared.
        assert.deepEqual(await vanishStatus(db, 'ana', DAY, 'en'), { cleared: 1, total: 3 });
    });

    it('when the clock runs out takes the step as it stands, and one not cleared ends the day there', async () => {
        const db = new SqliteD1();
        await addUser(db, 'ana', { name: 'Ana' });
        // A clock opened, counted, and run out some minutes ago.
        const clock = await openClock(db, { ...round(1), minutes: 2, now: Date.now() - 3 * MINUTE - COUNT });
        assert.ok(clock);
        assert.ok(Date.now() >= clock.endsAt);

        const kept = await submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: `${clean} ${letter} ${letter.toLowerCase()}`, timed: true });
        assert.equal(kept.entry.cleared, false);
        assert.equal(kept.entry.slips, 2, 'the letters are counted');
        assert.equal(kept.entry.letter, letter);
        assert.equal(kept.entry.timedMinutes, 2);
        assert.equal(kept.entry.clockSeconds, 120, 'the clock ran out first');
        assert.equal(await readClock(db, round(1)), null);

        // It clears nothing: not the card, not the board.
        assert.equal(await vanishStatus(db, 'ana', DAY, 'en'), null);
        assert.deepEqual(await getVanishBoard(db, 'en', DAY), []);
        assert.deepEqual((await readVanishEntries(db, 'ana', DAY, 'en')).map((one) => [one.step, one.cleared]), [[1, false]]);
        // The step is spent for today, and the day ends on it.
        await refuses(submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: clean }), 409, 'already_submitted');
        await refuses(submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 2, story: cleanNext }), 409, 'step_locked');
    });

    it('when the clock runs out on too short a piece keeps it too, said so by its length', async () => {
        const db = new SqliteD1();
        await addUser(db, 'ana');
        const short = without(letter)
            .split(' ')
            .slice(0, 9)
            .join(' ') + '.';
        const clock = await openClock(db, { ...round(1), minutes: 2, now: Date.now() - 5 * MINUTE });
        assert.ok(clock);
        const { entry } = await submitVanish(db, { userId: 'ana', locale: 'en', day: DAY, step: 1, story: short, timed: true });
        assert.equal(entry.cleared, false);
        assert.equal(entry.slips, 0);
        assert.ok(entry.wordCount < 40);
        // Nothing written is nothing sent, clock or no clock.
        await refuses(submitVanish(db, { userId: 'bo', locale: 'en', day: DAY, step: 1, story: '   ', timed: true }), 400, 'story_missing');
    });
});

describe('Duel and Siege under the clock', () => {
    /** A piece far short of thirty words, with words in it to send. */
    const SHORT = 'The keeper counted the gulls again by the lamp, and wrote the number down.';
    /** Its first word that the prompt did not give: a rope to send. */
    const ROPE = keysOf(SHORT, 'en').filter((key) => !keysOf(PROMPT, 'en').includes(key)).find((key) => key === 'lamp') ?? keysOf(SHORT, 'en')[3];

    it('Duel: a word in the box is a piece under the clock, and thirty are still asked without one', async () => {
        const db = new SqliteD1();
        await addUser(db, 'player');
        await addPrompt(db, DUEL_DAY, 'en', 'The prompt of the day');
        await prepareDuel(db, fakeAi([PROMPT, SCENES.en.draft]), 'player', 'en', DUEL_DAY);
        assert.ok(countWords(SHORT) > 0 && countWords(SHORT) < DUEL.minStoryWords, 'short of thirty words, and not empty');
        assert.ok(keysOf(SHORT, 'en').includes(ROPE));

        // No clock open for the round: the ask means nothing.
        await refuses(lockDuel(db, fakeAi(), { userId: 'player', locale: 'en', day: DUEL_DAY, story: SHORT, ropes: [ROPE], timed: true }), 400, 'story_too_short');
        await refuses(lockDuel(db, fakeAi(), { userId: 'player', locale: 'en', day: DUEL_DAY, story: '   ', ropes: [ROPE], timed: true }), 400, 'story_missing');

        const roundKey = await duelClockRound(db, 'player', DUEL_DAY);
        assert.ok(roundKey);
        assert.match(roundKey, /^round:/);
        assert.equal(duelClockKey('abc'), 'round:abc');
        assert.equal(await duelClockRound(db, 'nobody', DUEL_DAY), null, 'a round that is not under way');
        const clock = await openClock(db, { userId: 'player', game: 'duel', roundKey, minutes: 3 });
        assert.ok(clock);

        const view = await lockDuel(db, fakeAi(), { userId: 'player', locale: 'en', day: DUEL_DAY, story: SHORT, ropes: [ROPE], timed: true });
        assert.equal(view.timedMinutes, 3);
        assert.equal(typeof view.clockSeconds, 'number');
        assert.equal(await readClock(db, { userId: 'player', game: 'duel', roundKey }), null, 'closed with the round');
        // Nothing of the least length is asked any more: there is no round to ask it of.
        assert.equal(await duelClockRound(db, 'player', DUEL_DAY), null);
    });

    it('Siege: a word in the box is a piece under the clock, kept with the locked words', async () => {
        const players = ['ana', 'bo', 'cleo'];
        const db = new SqliteD1();
        for (const id of players) addUser(db, id, { name: id.toUpperCase() });
        addPrompt(db, DAY, 'en', 'You find an old map in a drawer, and one street on it is missing.');
        const started = await startSiege(db, { userId: players[0], locale: 'en', day: DAY });
        for (const id of players.slice(1)) await joinSiege(db, { userId: id, code: started.code, day: DAY });
        await prepareSiege(db, fakeAi([SCENES.en.draft]), { userId: players[0], code: started.code, day: DAY });

        const rope = ['lamp'];
        await refuses(lockSiege(db, fakeAi(), { userId: 'ana', code: started.code, day: DAY, story: SHORT, ropes: rope, timed: true }), 400, 'story_too_short');

        const roundKey = await siegeClockRound(db, 'ana', started.code, DAY);
        assert.ok(roundKey);
        // A room the player is not in is not theirs to put under the clock.
        await assert.rejects(siegeClockRound(db, 'stranger', started.code, DAY), (error) => error instanceof DuelError && error.code === 'not_a_member');
        assert.equal(siegeClockKey('r1'), 'round:r1');
        const clock = await openClock(db, { userId: 'ana', game: 'siege', roundKey, minutes: 2 });
        assert.ok(clock);

        const mine = await lockSiege(db, fakeAi(), { userId: 'ana', code: started.code, day: DAY, story: SHORT, ropes: rope, timed: true });
        assert.equal(mine.you, 'locked');
        assert.equal(await readClock(db, { userId: 'ana', game: 'siege', roundKey }), null, 'closed with the round');

        // The others lock as ever, and the round is scored.
        for (const id of players.slice(1)) await lockSiege(db, fakeAi(), { userId: id, code: started.code, day: DAY, story: SCENES.en.story, ropes: SCENES.en.ropes });
        const seen = await siegeState(db, 'ana', started.code, DAY);
        assert.equal(seen.status, 'resolved');
        assert.equal(seen.result?.mine?.timedMinutes, 2);
        assert.equal(typeof seen.result?.mine?.clockSeconds, 'number');
        const bo = await siegeState(db, 'bo', started.code, DAY);
        assert.equal(bo.result?.mine?.timedMinutes ?? null, null, 'a round without the clock keeps nothing of one');
    });
});

describe('Sneakle under the clock', () => {
    const SNEAK_PROMPT = 'You find an old map in a drawer, and one street on it is missing.';
    /** Words in every piece below that Gulliver's piece never holds: safe to pick as bait. */
    const BAIT = ['compass', 'ferry', 'bell'];
    /** A piece of the right length holding the five words it is given. @param {string[]} words */
    const pieceFor = (words) =>
        (
            `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
            `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
            `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
            `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
            `echoed across ${words[4]} and the dark water.`
        ).trim();

    /** A room of two with its players and the day's page. */
    async function room() {
        const db = new SqliteD1();
        for (const id of ['ana', 'bo']) addUser(db, id, { name: id.toUpperCase() });
        await db
            .prepare('INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(`day-en-${DAY}`, 'en', DAY, SNEAK_PROMPT, PIECE, JSON.stringify(pickFiveWords(PIECE, SNEAK_PROMPT, 'en')), 'test')
            .run();
        const started = await startSneak(db, { userId: 'ana', locale: 'en', day: DAY });
        await joinSneak(db, { userId: 'bo', code: started.code, day: DAY });
        return { db, code: started.code };
    }

    it('is not held to the five words, and the words it does not hold earn nobody anything', async () => {
        const { db, code } = await room();
        const ana = await prepareSneak(db, fakeAi(), { userId: 'ana', code, day: DAY });
        const bo = await prepareSneak(db, fakeAi(), { userId: 'bo', code, day: DAY });
        // Ana's piece holds her first three words; the other two are stood in for by words never dealt.
        const part = pieceFor([...ana.words.slice(0, 3), 'teapot', 'oboe']);
        assert.equal(part.includes(ana.words[3]), false);

        // No clock open: the rule is the rule.
        await refuses(lockSneak(db, { userId: 'ana', code, day: DAY, story: part, timed: true }), 400, 'words_missing');

        const roundKey = await sneakClockRound(db, 'ana', code, DAY);
        assert.ok(roundKey);
        assert.equal(sneakClockKey('r9'), 'round:r9');
        await assert.rejects(sneakClockRound(db, 'stranger', code, DAY), (error) => error instanceof DuelError && error.code === 'not_a_member');
        const clock = await openClock(db, { userId: 'ana', game: 'sneak', roundKey, minutes: 5 });
        assert.ok(clock);

        let view = await lockSneak(db, { userId: 'ana', code, day: DAY, story: part, timed: true });
        assert.equal(view.you, 'guessing');
        assert.equal(await readClock(db, { userId: 'ana', game: 'sneak', roundKey }), null, 'closed with the piece');
        // Still nothing that is not a piece.
        await refuses(lockSneak(db, { userId: 'bo', code, day: DAY, story: 'Too short.', timed: true }), 400, 'story_too_short');

        view = await lockSneak(db, { userId: 'bo', code, day: DAY, story: pieceFor(bo.words) });
        assert.equal(view.status, 'guessing');
        // Each reads the other: Bo catches one of Ana's and falls for four words of her own; Ana catches one of Bo's.
        await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [ana.words[0], ...BAIT, 'bench'] });
        view = await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [bo.words[1], ...BAIT, 'bench'] });
        assert.equal(view.status, 'resolved');

        // Of Ana's five, one was caught and two were never in the piece: two got past Bo.
        assert.equal(view.result?.mine.smuggled, 2);
        assert.equal(view.result?.mine.timedMinutes, 5);
        assert.equal(typeof view.result?.mine.clockSeconds, 'number');
        const anaPiece = view.result?.pieces.find((one) => one.userId === 'ana');
        assert.deepEqual(anaPiece?.absent, [ana.words[3], ana.words[4]]);
        assert.deepEqual(anaPiece?.smuggled, [ana.words[1], ana.words[2]]);
        assert.deepEqual(anaPiece?.spotted, [ana.words[0]]);
        assert.equal(view.result?.table.find((row) => row.userId === 'ana')?.smuggled, 2);
        const boPiece = view.result?.pieces.find((one) => one.userId === 'bo');
        assert.deepEqual(boPiece?.absent, []);
        assert.equal((boPiece?.smuggled.length ?? 0) + (boPiece?.spotted.length ?? 0), 5);
    });
});

describe('the clock of a room', () => {
    const SNEAK_PROMPT = 'You find an old map in a drawer, and one street on it is missing.';
    /** Words in every piece below that Gulliver's piece never holds: safe to pick as bait. */
    const BAIT = ['compass', 'ferry', 'bell'];
    /** A piece of the right length holding the five words it is given. @param {string[]} words */
    const pieceFor = (words) =>
        (
            `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
            `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
            `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
            `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
            `echoed across ${words[4]} and the dark water.`
        ).trim();
    /** A piece far short of thirty words, with a word in it to send. */
    const SHORT = 'The keeper counted the gulls again by the lamp, and wrote the number down.';
    /** A room of Sneakle with `players` in it, each having asked after the room, and the round's id. */
    async function sneakTable(players) {
        const db = new SqliteD1();
        for (const id of players) addUser(db, id, { name: id.toUpperCase() });
        await db
            .prepare('INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(`day-en-${DAY}`, 'en', DAY, SNEAK_PROMPT, PIECE, JSON.stringify(pickFiveWords(PIECE, SNEAK_PROMPT, 'en')), 'test')
            .run();
        const started = await startSneak(db, { userId: players[0], locale: 'en', day: DAY });
        for (const id of players.slice(1)) await joinSneak(db, { userId: id, code: started.code, day: DAY });
        const words = {};
        for (const id of players) words[id] = (await prepareSneak(db, fakeAi(), { userId: id, code: started.code, day: DAY })).words;
        const roundId = String((await sneakState(db, players[0], started.code, DAY)).roundId);
        return { db, code: started.code, roundId, words };
    }
    /** A room of Siege with `players` in it, each having asked after the room. */
    async function siegeTable(players) {
        const db = new SqliteD1();
        for (const id of players) addUser(db, id, { name: id.toUpperCase() });
        addPrompt(db, DAY, 'en', 'You find an old map in a drawer, and one street on it is missing.');
        const started = await startSiege(db, { userId: players[0], locale: 'en', day: DAY });
        for (const id of players.slice(1)) await joinSiege(db, { userId: id, code: started.code, day: DAY });
        await prepareSiege(db, fakeAi([SCENES.en.draft]), { userId: players[0], code: started.code, day: DAY });
        for (const id of players) await siegeState(db, id, started.code, DAY);
        return { db, code: started.code };
    }
    /** A round's clock, read from its row. @param {SqliteD1} db @param {'sneak' | 'siege'} game @param {string} roundId */
    const kept = async (db, game, roundId) =>
        roomClockOf(await db.prepare(`SELECT clock_minutes, clock_starts_at, clock_ends_at, clock_by FROM ${game}_rounds WHERE id = ?`).bind(roundId).first());

    it('is read from the round’s own columns, or is not there', () => {
        assert.equal(ROOM_CLOCK.minPlayers, 2);
        assert.equal(ROOM_CLOCK.openSeconds, 60);
        assert.equal(ROOM_CLOCK.graceSeconds, 10);
        assert.equal(roomClockOf(null), null);
        assert.equal(roomClockOf({}), null);
        assert.equal(roomClockOf({ clock_minutes: 5, clock_starts_at: '2026-11-20T00:00:00.000Z' }), null, 'half a clock is none');
        assert.equal(roomClockOf({ clock_minutes: 5, clock_starts_at: 'soon', clock_ends_at: '2026-11-20T00:05:00.000Z' }), null);
        const at = Date.parse('2026-11-20T00:00:10.000Z');
        assert.deepEqual(roomClockOf({ clock_minutes: 5, clock_starts_at: '2026-11-20T00:00:10.000Z', clock_ends_at: '2026-11-20T00:05:10.000Z', clock_by: 'ana' }), {
            minutes: 5,
            startsAt: at,
            endsAt: at + 5 * MINUTE,
            by: 'ana',
            stoppedBy: null
        });
        // Kept on the round too: whoever stopped it with a whole piece.
        assert.equal(roomClockOf({ clock_minutes: 5, clock_starts_at: '2026-11-20T00:00:10.000Z', clock_ends_at: '2026-11-20T00:00:40.000Z', clock_by: 'ana', clock_stopped_by: 'bo' })?.stoppedBy, 'bo');
        assert.equal(roomClockOf({ clock_minutes: 5, clock_starts_at: '2026-11-20T00:00:10.000Z', clock_ends_at: '2026-11-20T00:05:10.000Z' })?.by, '');
    });

    it('Sneakle: anyone at their sheet lights it once two have the room open; the round keeps it, and only who lit it or runs the room puts it out', async () => {
        const { db, code, roundId } = await sneakTable(['ana', 'bo', 'cleo']);
        let view = await sneakState(db, 'cleo', code, DAY);
        assert.equal(view.clock, null);
        assert.equal(view.canOpenClock, true, 'three are writing with the room open');
        assert.equal(view.canDropClock, false);
        assert.equal(typeof view.serverNow, 'number');

        // Whoever last asked a while ago is not at their sheet: one alone cannot light the room.
        await db.prepare("UPDATE sneak_entries SET updated_at = datetime('now', '-120 seconds') WHERE user_id <> 'cleo'").bind().run();
        view = await sneakState(db, 'cleo', code, DAY);
        assert.equal(view.canOpenClock, false);
        await refuses(lightSneakClock(db, { userId: 'cleo', code, day: DAY, minutes: 5 }), 409, 'clock_room_alone');

        // A clock Ana had opened on her own for the round is closed: from now on the round has the room's.
        const own = { userId: 'ana', game: 'sneak', roundKey: sneakClockKey(roundId) };
        assert.ok(await openClock(db, { ...own, minutes: 15 }));
        for (const id of ['ana', 'bo']) await sneakState(db, id, code, DAY);
        const before = Date.now();
        const lit = await lightSneakClock(db, { userId: 'bo', code, day: DAY, minutes: 3 });
        assert.ok(lit.clock);
        assert.equal(lit.clock.minutes, 3);
        assert.ok(lit.clock.startsAt >= before + COUNT && lit.clock.startsAt <= Date.now() + COUNT, 'the sheets open after the count');
        assert.equal(lit.clock.endsAt, lit.clock.startsAt + 3 * MINUTE);
        assert.equal(lit.clock.phase, 'count');
        assert.equal(lit.canDropClock, true, 'whoever lit it may put it out');
        assert.equal(lit.canOpenClock, false);
        assert.equal(await readClock(db, own), null);
        assert.deepEqual(await kept(db, 'sneak', roundId), { minutes: 3, startsAt: lit.clock.startsAt, endsAt: lit.clock.endsAt, by: 'bo', stoppedBy: null });

        // The other sheets are told at their next ask: the same clock, wherever it stands.
        view = await sneakState(db, 'ana', code, DAY);
        assert.deepEqual(view.clock, lit.clock);
        assert.equal(view.canDropClock, true, 'and whoever runs the room may put it out too');
        view = await sneakState(db, 'cleo', code, DAY);
        assert.deepEqual(view.clock, lit.clock);
        assert.equal(view.canDropClock, false, 'but not whoever neither lit it nor runs the room');
        assert.equal(view.canOpenClock, false, 'a round takes one clock');

        // Lit again, the answer is that someone already did.
        await refuses(lightSneakClock(db, { userId: 'cleo', code, day: DAY, minutes: 5 }), 409, 'clock_room_taken');
        // Whoever is not counted in cannot light it.
        await addUser(db, 'dani');
        await refuses(lightSneakClock(db, { userId: 'dani', code, day: DAY, minutes: 5 }), 403, 'not_a_member');

        // Put out: not by whoever may not; by whoever runs the room, yes.
        await refuses(putOutSneakClock(db, { userId: 'cleo', code, day: DAY }), 403, 'clock_room_not_yours');
        view = await putOutSneakClock(db, { userId: 'ana', code, day: DAY });
        assert.equal(view.clock, null);
        assert.equal(view.canDropClock, false);
        assert.equal(view.canOpenClock, true);
        assert.equal(await kept(db, 'sneak', roundId), null);

        // Once its sheet has opened, the clock stays; and a length that is not one of the five is the first.
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - SECOND });
        await putOutSneakClock(db, { userId: 'bo', code, day: DAY }).catch(() => {});
        assert.equal((await kept(db, 'sneak', roundId))?.minutes, 2, 'the page is told the clock has started, and nothing is put out');
        assert.equal((await sneakState(db, 'bo', code, DAY)).canDropClock, false, 'and no page offers to');

        // In the last two seconds of the count, while the sheets are still covered, it no longer goes: a sheet that heard of the clock could not hear of its going in time. A moment sooner, it still does.
        await db.prepare('UPDATE sneak_rounds SET clock_minutes = NULL, clock_starts_at = NULL, clock_ends_at = NULL, clock_by = NULL WHERE id = ?').bind(roundId).run();
        const almost = await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() });
        await refuses(putOutRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', mayAlso: null, now: almost.startsAt - ROOM_CLOCK.lastSeconds * 1000 }), 409, 'clock_room_started');
        await putOutRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', mayAlso: null, now: almost.startsAt - ROOM_CLOCK.lastSeconds * 1000 - 1 });
        assert.equal(await kept(db, 'sneak', roundId), null, 'a moment sooner, it goes');
        assert.ok(ROOM_CLOCK.lastSeconds * 1000 < COUNT, 'the last seconds are part of the count');
        assert.ok(ROOM_CLOCK.countPollMs * 2 <= ROOM_CLOCK.lastSeconds * 1000, 'a sheet asks twice in the time it has to hear');

        // A length that is not one of the five is the first.
        assert.equal((await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 7, now: Date.now() })).minutes, CLOCK.defaultMinutes);
        // Lit for a round that is not being written: nothing.
        await db.prepare("UPDATE sneak_rounds SET status = 'resolved' WHERE id = ?").bind(roundId).run();
        await db.prepare('UPDATE sneak_rounds SET clock_minutes = NULL WHERE id = ?').bind(roundId).run();
        await refuses(lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 5 }), 409, 'clock_room_taken');
    });

    it('Sneakle: once the room’s clock runs out the pieces lock as they stand, whoever locked nothing is left out, and nobody comes in to write', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo', 'cleo']);
        // A clock of two minutes, lit by Bo, whose count and minutes are over: it ran out five seconds ago.
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - 2 * MINUTE - 5_000 });
        let view = await sneakState(db, 'ana', code, DAY);
        assert.equal(view.clock?.phase, 'out');
        assert.equal(view.canDropClock, false);
        assert.equal(view.present, 3, 'for a moment after zero the last sheets are still waited for');

        // Nobody comes in to write: not a newcomer…
        await addUser(db, 'dani');
        assert.equal((await joinSneak(db, { userId: 'dani', code, day: DAY })).you, 'none');
        await refuses(prepareSneak(db, fakeAi(), { userId: 'dani', code, day: DAY }), 409, 'clock_room_over');
        // …nor whoever sat out of the round before the clock ran out.
        await db.prepare("UPDATE sneak_entries SET present = 0, sat_out = 1 WHERE round_id = ? AND user_id = 'cleo'").bind(roundId).run();
        assert.equal((await joinSneak(db, { userId: 'cleo', code, day: DAY })).you, 'out');
        await db.prepare("UPDATE sneak_entries SET present = 1, sat_out = 0 WHERE round_id = ? AND user_id = 'cleo'").bind(roundId).run();

        // The pieces lock as they stand — three of Ana's five words are enough — and carry the room's clock, whatever the page says of its own.
        const part = pieceFor([...words.ana.slice(0, 3), 'teapot', 'oboe']);
        view = await lockSneak(db, { userId: 'ana', code, day: DAY, story: part });
        assert.equal(view.status, 'writing');
        assert.equal(view.locked, 1);

        // The moment after zero has passed: whoever locked nothing is left out, and the round waits no longer.
        await db.prepare('UPDATE sneak_rounds SET clock_ends_at = ? WHERE id = ?').bind(new Date(Date.now() - (ROOM_CLOCK.graceSeconds + 1) * SECOND).toISOString(), roundId).run();
        // Bo does not come back into the round, and is left out as soon as the moment has passed.
        assert.equal((await sneakState(db, 'bo', code, DAY)).you, 'out');
        assert.equal((await joinSneak(db, { userId: 'bo', code, day: DAY })).you, 'out');
        view = await lockSneak(db, { userId: 'cleo', code, day: DAY, story: pieceFor([...words.cleo.slice(0, 2), 'teapot', 'oboe', 'ferry']) });
        assert.equal(view.status, 'guessing', 'open for reading without Bo');
        assert.deepEqual(view.players.map((one) => one.userId).sort(), ['ana', 'cleo']);
        assert.equal(db.rows("SELECT present FROM sneak_entries WHERE round_id = ? AND user_id = 'bo'", roundId)[0].present, 0);
        // Bo's page, still open, asks after the room while the round is read: that does not bring him back into the round that opened without him.
        assert.equal((await sneakState(db, 'bo', code, DAY)).you, 'out');
        assert.equal(db.rows("SELECT present FROM sneak_entries WHERE round_id = ? AND user_id = 'bo'", roundId)[0].present, 0, 'still out of the round');
        // Bo's page, still open, asks after the room while the round is read: that does not bring him back into the round that opened without him.
        assert.equal((await sneakState(db, 'bo', code, DAY)).you, 'out');
        assert.equal(db.rows("SELECT present FROM sneak_entries WHERE round_id = ? AND user_id = 'bo'", roundId)[0].present, 0, 'still out of the round');

        // The round is read and scored with the two.
        const picksFor = (id) => [words[id][0], ...BAIT, 'bench'];
        await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'cleo', words: picksFor('cleo') });
        view = await guessSneak(db, { userId: 'cleo', code, day: DAY, target: 'ana', words: [words.ana[0], ...BAIT, 'bench'] });
        assert.equal(view.status, 'resolved');
        assert.equal(view.result?.players, 2);
        assert.equal(view.result?.table.length, 2);
        assert.deepEqual([view.result?.mine.timedMinutes, view.result?.mine.clockSeconds], [2, 2 * 60], 'written under the room’s clock, to its end');
        assert.equal((await sneakState(db, 'ana', code, DAY)).result?.mine?.clockSeconds, 2 * 60);
        // Bo has no place in it: to the round that opened without him, he only came late.
        assert.equal((await sneakState(db, 'bo', code, DAY)).you, 'late');
    });

    it('Sneakle: the clock of the room is stopped only while it runs, and only with a whole piece', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo', 'cleo']);
        // No clock of the room: nothing to stop.
        await refuses(stopClock(db, { userId: 'ana', code, day: DAY, story: pieceFor(words.ana) }), 409, 'clock_room_not_running');
        // Its sheet is not open yet.
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - 2_000 });
        await refuses(stopClock(db, { userId: 'ana', code, day: DAY, story: pieceFor(words.ana) }), 409, 'clock_room_not_running');
        // It runs: a piece without the five words is not whole, nor is one too short.
        await db
            .prepare('UPDATE sneak_rounds SET clock_starts_at = ?, clock_ends_at = ? WHERE id = ?')
            .bind(new Date(Date.now() - COUNT - 30_000).toISOString(), new Date(Date.now() + 60_000).toISOString(), roundId)
            .run();
        await refuses(stopClock(db, { userId: 'ana', code, day: DAY, story: pieceFor([...words.ana.slice(0, 4), 'teapot']) }), 400, 'words_missing');
        await refuses(stopClock(db, { userId: 'ana', code, day: DAY, story: SHORT }), 400, 'story_too_short');
        // Whoever sat out of the round is not in it to stop anything.
        await db.prepare("UPDATE sneak_entries SET sat_out = 1 WHERE round_id = ? AND user_id = 'cleo'").bind(roundId).run();
        await refuses(stopClock(db, { userId: 'cleo', code, day: DAY, story: pieceFor(words.cleo) }), 403, 'not_in');
        assert.equal(db.rows('SELECT clock_stopped_by FROM sneak_rounds WHERE id = ?', roundId)[0].clock_stopped_by, null, 'nothing was stopped');
    });

    it('Sneakle: a whole piece stops the clock of the room, once; the others keep what they hold, and the round is scored with the bonus', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo', 'cleo']);
        // Bo lit a clock of two minutes; the sheets opened half a minute ago.
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - 30_000 });
        const before = Date.now();
        let view = await stopClock(db, { userId: 'ana', code, day: DAY, story: pieceFor(words.ana) });
        const round = db.rows('SELECT clock_ends_at, clock_stopped_by FROM sneak_rounds WHERE id = ?', roundId)[0];
        assert.equal(round.clock_stopped_by, 'ana');
        assert.ok(Math.abs(Date.parse(round.clock_ends_at) - before) < 5_000, `the clock ends at the instant of the stop: ${round.clock_ends_at}`);
        assert.equal(view.status, 'writing', 'the others are still waited for, for the moment the room gives');
        assert.equal(view.locked, 1);
        assert.equal(view.clock?.phase, 'out');
        assert.equal(view.clock?.stoppedBy, 'ana');
        const own = db.rows('SELECT bonus, timed_minutes, clock_seconds, locked_at FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0];
        assert.deepEqual([own.bonus, own.timed_minutes, own.locked_at !== null], [SNEAK.stopBonus, 2, true]);
        assert.ok(Math.abs(Number(own.clock_seconds) - 30) <= 2, `written under the clock to its stop: ${own.clock_seconds}`);

        // Nobody stops it twice.
        await refuses(stopClock(db, { userId: 'bo', code, day: DAY, story: pieceFor(words.bo) }), 409, 'clock_room_not_running');
        // Bo’s sheet sends what it holds, as at zero; Cleo holds nothing.
        view = await lockSneak(db, { userId: 'bo', code, day: DAY, story: pieceFor([...words.bo.slice(0, 3), 'teapot', 'oboe']) });
        assert.equal(view.locked, 2);
        // The moment the room gives has passed: Cleo is left out, and the round opens for reading.
        await db.prepare('UPDATE sneak_rounds SET clock_ends_at = ? WHERE id = ?').bind(new Date(Date.now() - (ROOM_CLOCK.graceSeconds + 1) * SECOND).toISOString(), roundId).run();
        assert.equal((await sneakState(db, 'cleo', code, DAY)).you, 'out');
        assert.equal((await sneakState(db, 'ana', code, DAY)).status, 'guessing');

        // Read and scored: the bonus stands with what the words earned, in the table and in the player's own numbers.
        const picksFor = (id) => [words[id][0], ...BAIT, 'bench'];
        await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: picksFor('bo') });
        view = await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: picksFor('ana') });
        assert.equal(view.status, 'resolved');
        assert.equal(view.result?.players, 2);
        assert.equal(view.result?.mine.bonus, 0, 'Bo stopped nothing');
        const ana = (await sneakState(db, 'ana', code, DAY)).result;
        assert.equal(ana?.mine?.bonus, SNEAK.stopBonus);
        const row = ana?.table.find((one) => one.userId === 'ana');
        assert.equal(row?.bonus, SNEAK.stopBonus);
        assert.equal(row?.score, (row?.smuggled ?? 0) + (row?.caught ?? 0) + SNEAK.stopBonus);
        assert.equal(db.rows('SELECT score FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0].score, row?.score, 'and so it is kept');
    });

    it('Sneakle: a piece locked by another page of its player between the reading and the stopping is not locked twice', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo', 'cleo']);
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - 30_000 });
        // Another page of Ana locks her piece while this one is about to.
        const putBack = beforeTheWrite(db, 'bonus = ?', () => {
            db.db.prepare("UPDATE sneak_entries SET locked_at = datetime('now'), present = 1 WHERE round_id = ? AND user_id = 'ana'").run(roundId);
        });
        try {
            await refuses(stopClock(db, { userId: 'ana', code, day: DAY, story: pieceFor(words.ana) }), 409, 'already_locked');
        } finally {
            putBack();
        }
        assert.equal(db.rows('SELECT clock_stopped_by FROM sneak_rounds WHERE id = ?', roundId)[0].clock_stopped_by, 'ana', 'the clock of the room was stopped all the same');
        const own = db.rows('SELECT bonus FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0];
        assert.equal(Number(own.bonus), 0, 'the bonus of a stop goes with its locking, not with a piece another page locked');
    });

    it('Sneakle: a clock lit again between the reading and the putting out is not put out', async () => {
        const { db, code, roundId } = await sneakTable(['ana', 'bo', 'cleo']);
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() });
        const again = { startsAt: Date.now() + COUNT, endsAt: Date.now() + COUNT + 5 * MINUTE };
        // The first was put out and another lit, by another hand, while Bo's ask was on its way to the writing.
        const putBack = beforeTheWrite(db, 'clock_minutes = NULL', () => {
            db.db
                .prepare("UPDATE sneak_rounds SET clock_minutes = 5, clock_starts_at = ?, clock_ends_at = ?, clock_by = 'cleo' WHERE id = ?")
                .run(new Date(again.startsAt).toISOString(), new Date(again.endsAt).toISOString(), roundId);
        });
        try {
            await putOutRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', mayAlso: null, now: Date.now() });
        } finally {
            putBack();
        }
        assert.deepEqual(await kept(db, 'sneak', roundId), { minutes: 5, startsAt: again.startsAt, endsAt: again.endsAt, by: 'cleo', stoppedBy: null });
    });

    it('the score carries a player’s bonus, and a piece taken from the round earns nobody anything', () => {
        const scored = scoreSneak({
            entries: [
                { userId: 'a', words: ['alpha', 'beta', 'gamma', 'delta', 'epsilon'], story: 'alpha beta gamma delta epsilon', bonus: 3 },
                { userId: 'b', words: ['zeta', 'eta', 'theta', 'iota', 'kappa'], story: 'zeta eta theta iota kappa', voided: true }
            ],
            guesses: [
                { entryUserId: 'a', readerId: 'b', words: ['alpha', 'beta'] },
                { entryUserId: 'b', readerId: 'a', words: ['zeta', 'eta'] }
            ],
            lang: 'en'
        });
        const a = scored.players.find((one) => one.userId === 'a');
        const b = scored.players.find((one) => one.userId === 'b');
        assert.deepEqual([a?.smuggled, a?.caught, a?.bonus, a?.score], [3, 0, 3, 6], 'two of the five were caught; the picks in the taken piece are nothing');
        assert.deepEqual([b?.smuggled, b?.caught, b?.bonus, b?.score], [0, 2, 0, 2], 'taken from the round: its words earned it nothing');
        assert.deepEqual(scored.pieces.map((one) => one.voided), [false, true]);
    });

    it('Sneakle: the route of a stop passes the piece on, as the page asks it', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo']);
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - 10_000 });
        // The page asks with no day, so the server takes today's: the round is today's, then.
        await db.prepare('UPDATE sneak_rounds SET duel_date = ? WHERE id = ?').bind(duelDay(), roundId).run();
        /** As the page asks the route: a member at a local address. */
        const ask = (/** @type {Record<string, unknown>} */ body) =>
            stopRoute({
                locals: { db, user: { id: 'ana' } },
                cookies: { get: () => undefined },
                request: new Request('http://127.0.0.1:8788/api/sneak/clock/stop', { method: 'POST', headers: { origin: 'http://127.0.0.1:8788', 'content-type': 'application/json' }, body: JSON.stringify(body) }),
                url: new URL('http://127.0.0.1:8788/api/sneak/clock/stop')
            });
        const sent = await ask({ code, story: pieceFor(words.ana) });
        assert.equal(sent.status, 200, 'a whole piece, while the clock runs');
        assert.equal((await sent.json()).clock?.stoppedBy, 'ana');
    });

    it('Sneakle: a round left with one piece when the room’s clock ran out is going nowhere, and whoever is left may open another', async () => {
        const { db, code, roundId } = await sneakTable(['ana', 'bo']);
        await lightRoomClock(db, 'sneak_rounds', roundId, { userId: 'ana', minutes: 2, now: Date.now() - COUNT - 2 * MINUTE - (ROOM_CLOCK.graceSeconds + 2) * SECOND });
        // Ana's piece is too short to be a piece: nothing is locked, and Bo, at an empty sheet, locked nothing either.
        await refuses(lockSneak(db, { userId: 'ana', code, day: DAY, story: 'Too short, and no more.' }), 400, 'story_too_short');
        let view = await sneakState(db, 'ana', code, DAY);
        assert.equal(view.locked, 0);
        assert.equal(view.status, 'writing', 'fewer than two pieces: no round');
        assert.equal(view.you, 'out');
        assert.equal(view.canNext, true, 'but not one to wait in');
        assert.equal((await sneakState(db, 'bo', code, DAY)).you, 'out');
        // The next round is open to anyone, and has no clock of its own until someone lights one.
        view = await nextSneakRound(db, { userId: 'ana', code, day: DAY });
        assert.notEqual(view.roundId, roundId);
        assert.equal(view.clock, null);
        assert.equal(view.you, 'writing');
        assert.equal((await prepareSneak(db, fakeAi([SNEAK_PROMPT, PIECE]), { userId: 'ana', code, day: DAY })).words.length, 5);
        assert.equal((await sneakState(db, 'ana', code, DAY)).canOpenClock, false, 'alone at the table of the new round until Bo asks after it');
        await sneakState(db, 'bo', code, DAY);
        assert.equal((await sneakState(db, 'ana', code, DAY)).canOpenClock, true);
    });

    it('Siege: anyone at their sheet lights it once two have the room open; the round keeps it, and only who lit it puts it out', async () => {
        const { db, code } = await siegeTable(['ana', 'bo', 'cleo']);
        let view = await siegeState(db, 'cleo', code, DAY);
        assert.equal(view.clock, null);
        assert.equal(view.canOpenClock, true);
        assert.equal(view.canDropClock, false);
        assert.equal(typeof view.serverNow, 'number');

        // One alone cannot light the room. A Siege room has no one who runs it: the count is of writers only.
        await db.prepare("UPDATE siege_entries SET updated_at = datetime('now', '-120 seconds') WHERE user_id <> 'cleo'").bind().run();
        view = await siegeState(db, 'cleo', code, DAY);
        assert.equal(view.canOpenClock, false);
        await refuses(lightSiegeClock(db, { userId: 'cleo', code, day: DAY, minutes: 5 }), 409, 'clock_room_alone');
        for (const id of ['ana', 'bo']) await siegeState(db, id, code, DAY);

        // A clock Ana had opened on her own for the round is closed: from now on the round has the room's.
        const roundId = String(db.rows('SELECT id FROM siege_rounds')[0].id);
        assert.ok(await openClock(db, { userId: 'ana', game: 'siege', roundKey: siegeClockKey(roundId), minutes: 15 }));
        const before = Date.now();
        const lit = await lightSiegeClock(db, { userId: 'bo', code, day: DAY, minutes: 3 });
        assert.ok(lit.clock);
        assert.equal(lit.clock.minutes, 3);
        assert.ok(lit.clock.startsAt >= before + COUNT && lit.clock.startsAt <= Date.now() + COUNT, 'the sheets open after the count');
        assert.equal(lit.clock.endsAt, lit.clock.startsAt + 3 * MINUTE);
        assert.equal(lit.clock.phase, 'count');
        assert.equal(lit.canDropClock, true, 'whoever lit it may put it out');
        assert.equal(lit.canOpenClock, false);
        assert.equal(await readClock(db, { userId: 'ana', game: 'siege', roundKey: siegeClockKey(roundId) }), null);
        assert.deepEqual(await kept(db, 'siege', roundId), { minutes: 3, startsAt: lit.clock.startsAt, endsAt: lit.clock.endsAt, by: 'bo', stoppedBy: null });
        view = await siegeState(db, 'ana', code, DAY);
        assert.deepEqual(view.clock, lit.clock);
        assert.equal(view.canDropClock, false, 'and nobody else');
        await refuses(lightSiegeClock(db, { userId: 'ana', code, day: DAY, minutes: 5 }), 409, 'clock_room_taken');
        await refuses(putOutSiegeClock(db, { userId: 'ana', code, day: DAY }), 403, 'clock_room_not_yours');
        view = await putOutSiegeClock(db, { userId: 'bo', code, day: DAY });
        assert.equal(view.clock, null);
        assert.equal(view.canOpenClock, true);
        assert.equal(await kept(db, 'siege', roundId), null);

        // Once its sheet has opened, the clock stays.
        for (const id of ['ana', 'bo']) await siegeState(db, id, code, DAY);
        const again = await lightSiegeClock(db, { userId: 'bo', code, day: DAY, minutes: 2 });
        assert.ok(again.clock);
        await refuses(putOutRoomClock(db, 'siege_rounds', roundId, { userId: 'bo', mayAlso: null, now: again.clock.startsAt }), 409, 'clock_room_started');
    });

    it('Siege: once the room’s clock runs out the text stands and the words are picked without a clock; nobody comes in to write', async () => {
        const { db, code } = await siegeTable(['ana', 'bo', 'cleo']);
        const roundId = String(db.rows('SELECT id FROM siege_rounds')[0].id);
        // A clock of two minutes, lit by Bo, that ran out five seconds ago.
        await lightRoomClock(db, 'siege_rounds', roundId, { userId: 'bo', minutes: 2, now: Date.now() - COUNT - 2 * MINUTE - 5_000 });
        let view = await siegeState(db, 'ana', code, DAY);
        assert.equal(view.clock?.phase, 'out');
        assert.equal(view.you, 'writing', 'whoever was at their sheet keeps their text');
        assert.equal(view.canDropClock, false);
        assert.equal(view.canOpenClock, false);

        // Nobody comes in to write: not a member who had not opened the room today…
        await addUser(db, 'dani');
        await db.prepare('INSERT INTO siege_members (room_id, user_id) SELECT room_id, ? FROM siege_rounds WHERE id = ?').bind('dani', roundId).run();
        assert.equal((await siegeState(db, 'dani', code, DAY)).you, 'none');
        assert.equal((await joinSiege(db, { userId: 'dani', code, day: DAY })).you, 'none');
        // …nor whoever sat out.
        assert.equal((await siegeSitOut(db, { userId: 'cleo', code, day: DAY })).you, 'out');
        assert.equal((await joinSiege(db, { userId: 'cleo', code, day: DAY })).you, 'out');

        // A word in the box is a piece, whatever the page says of a clock of its own: the words are picked after the clock.
        view = await lockSiege(db, fakeAi(), { userId: 'ana', code, day: DAY, story: SHORT, ropes: ['lamp'] });
        assert.equal(view.you, 'locked');
        assert.equal(view.status, 'writing', 'Bo is still picking his words, and is waited for as ever');
        view = await lockSiege(db, fakeAi(), { userId: 'bo', code, day: DAY, story: SCENES.en.story, ropes: SCENES.en.ropes });
        assert.equal(view.status, 'resolved');
        assert.deepEqual([view.result?.mine?.timedMinutes, view.result?.mine?.clockSeconds], [2, 2 * 60]);
        const ana = await siegeState(db, 'ana', code, DAY);
        assert.deepEqual([ana.result?.mine?.timedMinutes, ana.result?.mine?.clockSeconds], [2, 2 * 60]);
        assert.equal(ana.result?.table.length, 2);
        assert.equal((await siegeState(db, 'dani', code, DAY)).you, 'late');
    });

    it('Sneakle: the route of a reading passes the clock on, as the page asks it — at zero a piece goes as it stands', async () => {
        /** As the page asks the route: a member at a local address. */
        const ask = (/** @type {ReturnType<typeof SqliteD1>} */ db, /** @type {Record<string, unknown>} */ body) =>
            guessRoute({
                locals: { db, user: { id: 'ana' } },
                cookies: { get: () => undefined },
                request: new Request('http://127.0.0.1:8788/api/sneak/guess', { method: 'POST', headers: { origin: 'http://127.0.0.1:8788', 'content-type': 'application/json' }, body: JSON.stringify(body) }),
                url: new URL('http://127.0.0.1:8788/api/sneak/guess')
            });
        const room = await sneakTable(['ana', 'bo']);
        for (const id of ['ana', 'bo']) await lockSneak(room.db, { userId: id, code: room.code, day: DAY, story: pieceFor(room.words[id]) });
        assert.ok(await openClock(room.db, { userId: 'ana', game: 'sneak-read', roundKey: sneakReadClockKey(room.roundId), minutes: 3, now: Date.now() - COUNT - 3 * MINUTE }));
        const sent = await ask(room.db, { code: room.code, target: 'bo', words: [room.words.bo[0], room.words.bo[1], ...BAIT], timed: true });
        assert.equal(sent.status, 200, 'four picks, under the clock, at zero');
        assert.equal((await sent.json()).you, 'guessed');
        assert.deepEqual({ ...room.db.rows('SELECT read_timed_minutes, read_clock_seconds FROM sneak_entries WHERE round_id = ? AND user_id = ?', room.roundId, 'ana')[0] }, { read_timed_minutes: 3, read_clock_seconds: 180 });

        // Asked without the flag, fewer than five are refused, as ever.
        const plain = await sneakTable(['ana', 'bo']);
        for (const id of ['ana', 'bo']) await lockSneak(plain.db, { userId: id, code: plain.code, day: DAY, story: pieceFor(plain.words[id]) });
        assert.ok(await openClock(plain.db, { userId: 'ana', game: 'sneak-read', roundKey: sneakReadClockKey(plain.roundId), minutes: 3, now: Date.now() - COUNT - 3 * MINUTE }));
        const refused = await ask(plain.db, { code: plain.code, target: 'bo', words: [plain.words.bo[0], ...BAIT.slice(0, 2)] });
        assert.equal(refused.status, 400);
        assert.equal((await refused.json()).error, 'words_count');
    });

    it('Sneakle: a reading under a clock of its own sends, once the clock runs out, what is picked as it stands — nothing included', async () => {
        const { db, code, roundId, words } = await sneakTable(['ana', 'bo', 'cleo']);
        assert.equal(await sneakClockRound(db, 'ana', code, DAY, 'read'), null, 'no clock for a reading before the round is open for it');
        for (const id of ['ana', 'bo', 'cleo']) await lockSneak(db, { userId: id, code, day: DAY, story: pieceFor(words[id]) });
        assert.equal(await sneakClockRound(db, 'ana', code, DAY), sneakClockKey(roundId), 'the writing keeps its own clock');
        const readKey = await sneakClockRound(db, 'ana', code, DAY, 'read');
        assert.equal(readKey, `read:${roundId}`);
        assert.equal(sneakReadClockKey('r1'), 'read:r1');

        // Without a clock, fewer than five picks are refused.
        await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: BAIT.slice(0, 2), timed: true }), 400, 'words_count');
        // Ana's reading clock of three minutes, run out five seconds ago; Bo's still counting.
        assert.ok(await openClock(db, { userId: 'ana', game: 'sneak-read', roundKey: readKey, minutes: 3, now: Date.now() - COUNT - 3 * MINUTE - 5_000 }));
        assert.ok(await openClock(db, { userId: 'bo', game: 'sneak-read', roundKey: readKey, minutes: 3 }));
        await refuses(guessSneak(db, { userId: 'bo', code, day: DAY, target: 'cleo', words: BAIT.slice(0, 2), timed: true }), 400, 'words_count');

        // Run out: what is picked goes as it stands, from nothing up — but each pick is still one word of the piece, and no more than five.
        await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: ['teapot'], timed: true }), 400, 'word_not_in_piece');
        await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: ['brass', ...BAIT, 'bench', 'newspaper'], timed: true }), 400, 'words_count');
        await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: 'x', timed: true }), 400, 'words_missing');
        let view = await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [words.bo[0]], timed: true });
        assert.equal(view.you, 'guessing', 'one piece still to read');
        // Nothing picked is a read that found none.
        view = await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'cleo', words: [], timed: true });
        assert.equal(view.you, 'guessed');
        assert.equal(await readClock(db, { userId: 'ana', game: 'sneak-read', roundKey: readKey }), null, 'closed with the reading');
        // (A row of the test double has no prototype of its own: copied plain to be compared.)
        assert.deepEqual({ ...db.rows('SELECT read_timed_minutes, read_clock_seconds FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0] }, {
            read_timed_minutes: 3,
            read_clock_seconds: 180
        });

        // The others read as ever, five each; Bo under a clock that had barely begun.
        const picksFor = (id) => [words[id][0], ...BAIT, 'bench'];
        await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: picksFor('ana'), timed: true });
        await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'cleo', words: picksFor('cleo'), timed: true });
        await guessSneak(db, { userId: 'cleo', code, day: DAY, target: 'ana', words: picksFor('ana') });
        view = await guessSneak(db, { userId: 'cleo', code, day: DAY, target: 'bo', words: picksFor('bo') });
        assert.equal(view.status, 'resolved');

        const ana = await sneakState(db, 'ana', code, DAY);
        assert.deepEqual([ana.result?.mine?.readTimedMinutes, ana.result?.mine?.readClockSeconds], [3, 180]);
        assert.deepEqual([(await sneakState(db, 'bo', code, DAY)).result?.mine?.readClockSeconds], [0]);
        assert.equal(view.result?.mine?.readTimedMinutes, null, 'a reading without a clock keeps nothing of one');
        assert.equal(view.result?.mine?.timedMinutes, null);
        const cleo = ana.result?.pieces.find((one) => one.userId === 'cleo');
        const anaRead = cleo?.reads.find((one) => one.readerId === 'ana');
        assert.deepEqual([anaRead?.hits, anaRead?.decoys, anaRead?.points], [[], [], 0]);
        assert.equal(cleo?.caughtBy.some((one) => one.names.includes('ANA')), false, 'every word of Cleo’s that the piece holds got past Ana');
        assert.equal(cleo?.caughtBy.find((one) => one.word === words.cleo[0])?.names.join(), 'BO', 'and only Bo caught one');
        assert.equal(cleo?.smuggled.length, 4, 'the other four got past the room');
        // A piece read only by a reader who picked nothing still stands with the writer's words shown as dealt.
        assert.deepEqual(cleo?.absent, []);
    });
});
