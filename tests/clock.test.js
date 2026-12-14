// The writing clock (src/lib/oulipo/clock-rules.js, src/lib/server/clock.js):
// where a clock stands, what the server keeps of one, and what each game
// gives way to under it — and only under it. A round without a clock open on
// the server plays by every rule it ever had, whatever a page may say.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CLOCK, clockLeft, clockMinutes, clockPhase, clockReadout } from '../src/lib/oulipo/clock-rules.js';
import { analyze, countWords } from '../src/lib/oulipo/engine.js';
import { SMUGGLE, pickFiveWords, scoreGuesses } from '../src/lib/oulipo/smuggle-rules.js';
import { scoreSneak } from '../src/lib/oulipo/sneak-rules.js';
import { DUEL } from '../src/lib/oulipo/duel-rules.js';
import { dailyLetters } from '../src/lib/oulipo/vanish-rules.js';
import { clockMarks, clockView, closeClock, dropClock, openClock, readClock } from '../src/lib/server/clock.js';
import { DuelError, duelClockKey, duelClockRound, lockDuel, prepareDuel } from '../src/lib/server/oulipo-duel.js';
import { ensureSmuggleDay, readSmuggleEntry, smuggleClockKey, submitSmuggle } from '../src/lib/server/smuggle.js';
import { getVanishBoard, readVanishEntries, submitVanish, vanishClockKey, vanishStatus } from '../src/lib/server/vanish.js';
import { createRoom as startSiege, joinRoom as joinSiege, lockSiege, prepareSiege, siegeClockKey, siegeClockRound, stateOf as siegeState } from '../src/lib/server/siege.js';
import { createRoom as startSneak, guessSneak, joinRoom as joinSneak, lockSneak, prepareSneak, sneakClockKey, sneakClockRound } from '../src/lib/server/sneak.js';
import { SqliteD1, SCENES, addPrompt, addUser, fakeAi } from './helpers.js';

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
        assert.deepEqual(scored.players.find((one) => one.userId === 'ana'), { userId: 'ana', words, story: part, smuggled: 1, caught: 2, score: 3 });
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
        const part = pieceFor([...ana.words.slice(0, 3), 'lantern', 'harbor']);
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
