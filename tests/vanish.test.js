// Unit and server-flow tests for Vanish (daily three-step solo lipogram):
// deterministic letter selection, accent/ligature/ñ/ç matching, UTF-16 slip
// offsets, sequential step unlocking, board ranking, scoreboard opt-out, and
// anonymous guest transfer on sign-in; and the passes played again since
// 2026-12-16 — for a player whose day is done for, kept apart from the day's
// steps and scoring nothing, bounded in a day, carried onto an account.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    VANISH,
    VANISH_TIERS,
    checkVanish,
    dailyLetters,
    dailySpark,
    findSlips,
    matchesBanned,
    replayLetters
} from '../src/lib/oulipo/vanish-rules.js';
import {
    claimAnonymousVanish,
    claimAnonymousVanishReplays,
    getVanishBoard,
    prepareVanishReplay,
    readVanishEntries,
    submitVanish,
    submitVanishReplay,
    vanishClockKey,
    vanishDay,
    vanishReplayClockKey,
    vanishReplayClockRound,
    vanishStatus
} from '../src/lib/server/vanish.js';
import { openClock } from '../src/lib/server/clock.js';
import { askedRound } from '../src/routes/api/clock/_clock.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { SqliteD1, addUser } from './helpers.js';

/** Build a clean 45-word piece containing none of the banned letters. */
function makePieceWithout(banned, count = 45) {
    // Pool of safe words per possible banned letter.
    const pools = {
        R: ['calm', 'mist', 'hung', 'upon', 'an', 'old', 'bay', 'dock', 'at', 'dawn', 'as', 'two', 'tall', 'boats', 'slid', 'by', 'quiet', 'pilings', 'with', 'soft', 'waves'],
        S: ['warm', 'light', 'fell', 'upon', 'a', 'quiet', 'harbor', 'quay', 'at', 'dawn', 'and', 'two', 'old', 'boatmen', 'carried', 'heavy', 'lantern', 'oil', 'up', 'the', 'ramp'],
        N: ['a', 'clear', 'gray', 'sky', 'lit', 'up', 'the', 'old', 'harbor', 'wall', 'at', 'daybreak', 'while', 'two', 'small', 'craft', 'rocked', 'by', 'cold', 'salt', 'spray'],
        T: ['a', 'warm', 'gray', 'glow', 'hung', 'over', 'our', 'harbor', 'wall', 'as', 'calm', 'waves', 'rolled', 'by', 'cold', 'wooden', 'pilings', 'and', 'old', 'iron', 'rings'],
        L: ['a', 'warm', 'mist', 'hung', 'over', 'our', 'harbor', 'dock', 'at', 'dawn', 'as', 'two', 'dark', 'ships', 'moved', 'through', 'deep', 'gray', 'water', 'near', 'shore'],
        A: ['our', 'old', 'wooden', 'skiff', 'drifted', 'under', 'thick', 'mist', 'while', 'two', 'quiet', 'fishermen', 'hung', 'iron', 'hooks', 'beside', 'cold', 'stone', 'steps', 'by', 'dusk'],
        O: ['a', 'pale', 'mist', 'drifted', 'past', 'the', 'gray', 'quay', 'as', 'dark', 'waves', 'slapped', 'against', 'wet', 'granite', 'steps', 'and', 'tall', 'masts', 'creaked', 'nearby'],
        I: ['a', 'warm', 'sun', 'rose', 'above', 'our', 'gray', 'harbor', 'wall', 'as', 'two', 'calm', 'boats', 'floated', 'past', 'dark', 'stone', 'ramps', 'under', 'soft', 'clouds'],
        U: ['a', 'gray', 'mist', 'drifted', 'over', 'the', 'old', 'harbor', 'wall', 'at', 'dawn', 'as', 'two', 'tall', 'ships', 'glided', 'past', 'wet', 'stone', 'steps', 'nearby'],
        E: ['a', 'dark', 'mist', 'hung', 'on', 'our', 'harbor', 'dock', 'at', 'dawn', 'as', 'two', 'tall', 'boats', 'slid', 'past', 'cold', 'wood', 'pilings', 'with', 'calm', 'salt', 'spray']
    };
    const words = pools[banned.toUpperCase()];
    assert.ok(words, `no fixture pool for ${banned}`);
    const out = [];
    for (let i = 0; i < count; i++) out.push(words[i % words.length]);
    const text = out.join(' ') + '.';
    assert.equal(findSlips(text, banned).count, 0, `fixture for ${banned} leaked a slip`);
    return text;
}

describe('vanish-rules: daily letters, accents, ligatures, ñ, ç, and slip offsets', () => {
    it('picks three deterministic escalating letters ending in E', () => {
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            const first = dailyLetters('2026-12-08', locale);
            const again = dailyLetters('2026-12-08', locale);
            assert.deepEqual(first, again);
            assert.equal(first.length, 3);
            assert.ok(VANISH_TIERS[0].includes(first[0]));
            assert.ok(VANISH_TIERS[1].includes(first[1]));
            assert.equal(first[2], 'E');
            assert.ok(dailySpark('2026-12-08', locale).length > 10);
        }
    });

    it('matches accented vowels, ligatures, ç, and keeps ñ distinct from n', () => {
        // Accented vowels match base letter (both precomposed and decomposed).
        for (const ch of ['e', 'E', 'é', 'è', 'ê', 'ë', 'É', 'e\u0301']) {
            assert.equal(matchesBanned(ch, 'E'), true, `${ch} should match E`);
        }
        assert.equal(matchesBanned('á', 'A'), true);
        assert.equal(matchesBanned('ô', 'O'), true);
        assert.equal(matchesBanned('ï', 'I'), true);
        assert.equal(matchesBanned('ü', 'U'), true);
        assert.equal(matchesBanned('ç', 'C'), true);

        // Ligatures match both constituent letters.
        assert.equal(matchesBanned('œ', 'O'), true);
        assert.equal(matchesBanned('œ', 'E'), true);
        assert.equal(matchesBanned('Œ', 'E'), true);
        assert.equal(matchesBanned('æ', 'A'), true);
        assert.equal(matchesBanned('æ', 'E'), true);

        // ñ stands apart from n (both NFC and NFD).
        assert.equal(matchesBanned('ñ', 'N'), false);
        assert.equal(matchesBanned('Ñ', 'N'), false);
        assert.equal(matchesBanned('n\u0303', 'N'), false);
        assert.equal(matchesBanned('n', 'N'), true);
    });

    it('finds exact UTF-16 slip offsets across accented words, ñ, and French ligatures', () => {
        const es = 'Un año tranquilo para el niño.';
        const slipsN = findSlips(es, 'N');
        // "Un" (n), "tranquilo" (n), "niño" (first n only, NOT ñ) → 3 slips.
        assert.equal(slipsN.count, 3);
        assert.deepEqual(
            slipsN.words.map((w) => w.word),
            ['Un', 'tranquilo', 'niño']
        );
        for (const w of slipsN.words) {
            const ch = es.slice(w.firstHitStart, w.firstHitEnd);
            assert.equal(ch.toLowerCase(), 'n');
        }

        const fr = 'Mon cœur bat, café chaud.';
        const slipsE = findSlips(fr, 'E');
        assert.equal(slipsE.count, 2);
        assert.deepEqual(
            slipsE.words.map((w) => fr.slice(w.firstHitStart, w.firstHitEnd)),
            ['œ', 'é']
        );
    });

    it('checks word bounds and cleanliness', () => {
        const short = 'A bold cat sat by a wall.';
        assert.equal(checkVanish(short, 'E').tooShort, true);
        assert.equal(checkVanish(short, 'E').ready, false);

        const clean = makePieceWithout('E', 45);
        const res = checkVanish(clean, 'E');
        assert.equal(res.wordCount, 45);
        assert.equal(res.slips, 0);
        assert.equal(res.ready, true);

        const dirty = clean + ' café';
        assert.equal(checkVanish(dirty, 'E').slips, 1);
        assert.equal(checkVanish(dirty, 'E').ready, false);
    });

    it('give every pass after the day the letters that follow in their tiers, around, and the same to everyone who plays it', () => {
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            const day = dailyLetters('2026-12-08', locale);
            /** @type {[string[], string[]]} */
            const had = [[day[0]], [day[1]]];
            for (let pass = 2; pass <= 6; pass++) {
                const letters = replayLetters('2026-12-08', locale, pass);
                assert.equal(letters[2], 'E', `${locale}: pass ${pass}`);
                assert.ok(VANISH_TIERS[0].includes(letters[0]) && VANISH_TIERS[1].includes(letters[1]), `${locale}: pass ${pass}: ${letters.join(' ')}`);
                // Five consonants and four vowels: the day's consonant comes again on the sixth pass, its vowel on the fifth.
                if (pass <= 5) assert.ok(!had[0].includes(letters[0]), `${locale}: pass ${pass} drew ${letters[0]}, a consonant already had`);
                if (pass <= 4) assert.ok(!had[1].includes(letters[1]), `${locale}: pass ${pass} drew ${letters[1]}, a vowel already had`);
                had[0].push(letters[0]);
                had[1].push(letters[1]);
            }
            assert.equal(replayLetters('2026-12-08', locale, 6)[0], day[0]);
            assert.equal(replayLetters('2026-12-08', locale, 5)[1], day[1]);
            // On another day the letters follow that day's.
            const tomorrow = dailyLetters('2026-12-09', locale);
            assert.deepEqual(replayLetters('2026-12-09', locale, 2), [
                VANISH_TIERS[0][(VANISH_TIERS[0].indexOf(tomorrow[0]) + 1) % VANISH_TIERS[0].length],
                VANISH_TIERS[1][(VANISH_TIERS[1].indexOf(tomorrow[1]) + 1) % VANISH_TIERS[1].length],
                'E'
            ]);
            assert.deepEqual(replayLetters('2026-12-09', locale, 2), replayLetters('2026-12-09', locale, 2));
        }
    });
});

describe('vanish server flow: sequential steps, board ranking, and guest transfer', () => {
    it('enforces sequential unlocking, clean prose, and uniqueness per step', async () => {
        const db = new SqliteD1();
        const day = '2026-12-08';
        const locale = 'en';
        const [L1, L2, L3] = dailyLetters(day, locale);
        await addUser(db, 'u1', { username: 'alice', name: 'Alice' });

        // Step 2 is locked before Step 1.
        await assert.rejects(
            () => submitVanish(db, { userId: 'u1', locale, day, step: 2, story: makePieceWithout(L2, 45) }),
            (err) => err.code === 'step_locked' && err.status === 409
        );

        // Piece containing the banned letter is rejected.
        await assert.rejects(
            () => submitVanish(db, { userId: 'u1', locale, day, step: 1, story: makePieceWithout(L1, 45) + ` ${L1.toLowerCase()}lip` }),
            (err) => err.code === 'banned_letter' && err.status === 400
        );

        // Step 1 → Step 2 → Step 3 succeed in sequence.
        const r1 = await submitVanish(db, { userId: 'u1', locale, day, step: 1, story: makePieceWithout(L1, 44) });
        assert.equal(r1.entries.length, 1);
        assert.equal(r1.entry.letter, L1);

        // Duplicate Step 1 is refused.
        await assert.rejects(
            () => submitVanish(db, { userId: 'u1', locale, day, step: 1, story: makePieceWithout(L1, 45) }),
            (err) => err.code === 'already_submitted' && err.status === 409
        );

        await submitVanish(db, { userId: 'u1', locale, day, step: 2, story: makePieceWithout(L2, 50) });
        const r3 = await submitVanish(db, { userId: 'u1', locale, day, step: 3, story: makePieceWithout(L3, 60) });
        assert.equal(r3.entries.length, 3);
        assert.deepEqual(
            r3.entries.map((e) => [e.step, e.letter, e.wordCount]),
            [
                [1, L1, 44],
                [2, L2, 50],
                [3, 'E', 60]
            ]
        );
        assert.deepEqual(await vanishStatus(db, 'u1', day, locale), { cleared: 3, total: 3 });
    });

    it('ranks the board by steps cleared then total words, honors opt-out, and transfers guest play on sign-in', async () => {
        const db = new SqliteD1();
        const day = '2026-12-08';
        const locale = 'en';
        const [L1, L2, L3] = dailyLetters(day, locale);

        await addUser(db, 'u1', { username: 'alice', name: 'Alice' });
        await addUser(db, 'u2', { username: 'bob', name: 'Bob' });
        await addUser(db, 'u3', { username: 'quiet', name: 'Quiet', onBoard: 0 });

        // Alice clears 2 steps (45 + 55 = 100w).
        await submitVanish(db, { userId: 'u1', locale, day, step: 1, story: makePieceWithout(L1, 45) });
        await submitVanish(db, { userId: 'u1', locale, day, step: 2, story: makePieceWithout(L2, 55) });

        // Bob clears 2 steps (60 + 60 = 120w) — beats Alice on words.
        await submitVanish(db, { userId: 'u2', locale, day, step: 1, story: makePieceWithout(L1, 60) });
        await submitVanish(db, { userId: 'u2', locale, day, step: 2, story: makePieceWithout(L2, 60) });

        // Quiet clears all 3 but opted out of the board.
        await submitVanish(db, { userId: 'u3', locale, day, step: 1, story: makePieceWithout(L1, 45) });
        await submitVanish(db, { userId: 'u3', locale, day, step: 2, story: makePieceWithout(L2, 45) });
        await submitVanish(db, { userId: 'u3', locale, day, step: 3, story: makePieceWithout(L3, 45) });

        // Guest clears all 3 anonymously — off the board until sign-in.
        const guestId = 'anon:guest-vanish-1';
        await submitVanish(db, { userId: guestId, locale, day, step: 1, story: makePieceWithout(L1, 42), anonymousIpHash: 'ip1' });
        await submitVanish(db, { userId: guestId, locale, day, step: 2, story: makePieceWithout(L2, 42), anonymousIpHash: 'ip1' });
        await submitVanish(db, { userId: guestId, locale, day, step: 3, story: makePieceWithout(L3, 42), anonymousIpHash: 'ip1' });

        const before = await getVanishBoard(db, locale, day, { userId: 'u1' });
        assert.deepEqual(
            before.map((r) => [r.name, r.steps, r.totalWords]),
            [
                ['Bob', 2, 120],
                ['Alice', 2, 100]
            ]
        );

        // Guest signs up as Carol → all 3 steps transfer and she takes 1st place.
        await addUser(db, 'u4', { username: 'carol', name: 'Carol' });
        await claimAnonymousWork(db, guestId, 'u4');

        const carolEntries = await readVanishEntries(db, 'u4', day, locale);
        assert.equal(carolEntries.length, 3);
        const after = await getVanishBoard(db, locale, day, { userId: 'u4' });
        assert.deepEqual(
            after.map((r) => [r.name, r.steps, r.totalWords, r.mine]),
            [
                ['Carol', 3, 126, true],
                ['Bob', 2, 120, false],
                ['Alice', 2, 100, false]
            ]
        );

        // Claiming a duplicate guest step onto a member who already cleared it drops the guest duplicate cleanly.
        const guest2 = 'anon:guest-vanish-2';
        await submitVanish(db, { userId: guest2, locale, day, step: 1, story: makePieceWithout(L1, 45), anonymousIpHash: 'ip2' });
        const claimed = await claimAnonymousVanish(db, guest2, 'u4');
        assert.equal(claimed, 0);
        assert.equal((await readVanishEntries(db, guest2, day, locale)).length, 0);
    });
});

describe('vanish: passes played again', () => {
    const DAY = vanishDay();
    const refused =
        (/** @type {string} */ code, /** @type {number} */ status) =>
        (/** @type {{ code: string, status: number }} */ error) =>
            error.code === code && error.status === status;
    /** The rows of a question. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
    const rows = (db, sql, ...args) => db.rows(sql, ...args);
    /** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
    const count = (db, sql, ...args) => Number(rows(db, sql, ...args)[0]?.n ?? 0);
    /** The day's three steps, cleared, with 45, 50 and 55 words. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @returns {Promise<[string, string, string]>} */
    async function playDay(db, userId) {
        const letters = dailyLetters(DAY, 'en');
        for (const [index, letter] of letters.entries()) {
            await submitVanish(db, { userId, locale: 'en', day: DAY, step: index + 1, story: makePieceWithout(letter, 45 + index * 5) });
        }
        return letters;
    }
    /** The second step of a pass, sent as its clock ran out: kept, and not cleared, so the pass ends there. Step 1 must be cleared. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @param {number} pass */
    async function missUnderClock(db, userId, pass) {
        await openClock(db, { userId, game: 'vanish', roundKey: pass === 1 ? vanishClockKey(DAY, 'en', 2) : vanishReplayClockKey(DAY, 'en', pass, 2), minutes: 2, now: Date.now() - 3 * 60_000 });
        return pass === 1
            ? submitVanish(db, { userId, locale: 'en', day: DAY, step: 2, story: 'Too short.', timed: true })
            : submitVanishReplay(db, { userId, locale: 'en', day: DAY, pass, step: 2, story: 'Too short.', timed: true });
    }

    it('come only once the day is done for: its three steps cleared, or one the clock did not clear; nothing is written until a step is', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await assert.rejects(prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY }), refused('first_pass_first', 409));
        await assert.rejects(
            submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass: 2, step: 1, story: makePieceWithout('R') }),
            refused('first_pass_first', 409)
        );
        await submitVanish(db, { userId: 'alice', locale: 'en', day: DAY, step: 1, story: makePieceWithout(dailyLetters(DAY, 'en')[0]) });
        await assert.rejects(prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY }), refused('first_pass_first', 409), 'two steps are still to write');
        // The day ended on its second step, under the clock.
        assert.equal((await missUnderClock(db, 'alice', 1)).entry.cleared, false);
        assert.equal((await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY })).pass, 2);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays'), 0, 'nothing is written until a step is');
        // Another player, whose day is whole.
        addUser(db, 'bob');
        await playDay(db, 'bob');
        assert.equal((await prepareVanishReplay(db, { userId: 'bob', locale: 'en', day: DAY })).pass, 2);
        // A step of a pass is checked as the day's is: too short is too short, and nothing is kept.
        await assert.rejects(submitVanishReplay(db, { userId: 'bob', locale: 'en', day: DAY, pass: 2, step: 1, story: 'Nowhere near long enough.' }), (/** @type {{ code: string, status: number }} */ error) => error.code === 'story_too_short' && error.status === 400);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays WHERE user_id = ?', 'bob'), 0);
    });

    it('give the pass the consonant and the vowel after the day’s, and E again, and keep it under way as it stands', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetters = await playDay(db, 'alice');
        const first = await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY });
        assert.deepEqual(first, { pass: 2, letters: replayLetters(DAY, 'en', 2), entries: [] });
        assert.ok(VANISH_TIERS[0].includes(first.letters[0]) && first.letters[0] !== dayLetters[0]);
        assert.ok(VANISH_TIERS[1].includes(first.letters[1]) && first.letters[1] !== dayLetters[1]);
        assert.equal(first.letters[2], 'E');
        // Asked for again before any step is written: the same pass, the same letters, and still nothing written.
        assert.deepEqual(await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY }), first);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays'), 0);
        const one = await submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass: 2, step: 1, story: makePieceWithout(first.letters[0]) });
        assert.deepEqual(one.entries.map((e) => [e.step, e.letter, e.cleared]), [[1, first.letters[0], true]]);
        // And under way: with the step it holds.
        const underWay = await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY });
        assert.equal(underWay.pass, 2);
        assert.deepEqual(underWay.letters, first.letters);
        assert.deepEqual(underWay.entries.map((e) => [e.step, e.letter, e.cleared]), [[1, first.letters[0], true]]);
    });

    it('keep each step apart from the day’s, under its own letters, the steps unlocking in order — the day’s steps, status and board do not move', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice', { name: 'Alice' });
        const dayLetters = await playDay(db, 'alice');
        const dayWords = (await readVanishEntries(db, 'alice', DAY, 'en')).reduce((sum, e) => sum + e.wordCount, 0);
        const boardBefore = await getVanishBoard(db, 'en', DAY, { userId: 'alice' });
        const { pass, letters } = await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY });
        /** @param {number} step @param {string} story */
        const send = (step, story) => submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass, step, story });

        await assert.rejects(send(2, makePieceWithout(letters[1])), refused('step_locked', 409));
        await assert.rejects(send(1, `${makePieceWithout(letters[0])} ${letters[0].toLowerCase()}ip`), (/** @type {{ code: string, detail: string | null }} */ error) => error.code === 'banned_letter' && error.detail === letters[0]);
        const one = await send(1, makePieceWithout(letters[0], 44));
        assert.deepEqual(one.entries.map((e) => [e.step, e.letter, e.cleared]), [[1, letters[0], true]]);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_entries WHERE user_id = ?', 'alice'), 3);
        await assert.rejects(send(1, makePieceWithout(letters[0])), refused('already_submitted', 409));
        await send(2, makePieceWithout(letters[1], 50));
        const three = await send(3, makePieceWithout('E', 60));
        assert.deepEqual(
            three.entries.map((e) => [e.step, e.letter, e.cleared]),
            [
                [1, letters[0], true],
                [2, letters[1], true],
                [3, 'E', true]
            ]
        );
        assert.deepEqual(
            rows(db, 'SELECT pass, step, banned_letter, cleared FROM vanish_replays ORDER BY step').map((row) => [Number(row.pass), Number(row.step), row.banned_letter, Number(row.cleared)]),
            [
                [2, 1, letters[0], 1],
                [2, 2, letters[1], 1],
                [2, 3, 'E', 1]
            ]
        );
        // The day stands as it was: its steps, the card's count, the board.
        assert.deepEqual(
            (await readVanishEntries(db, 'alice', DAY, 'en')).map((e) => [e.step, e.letter, e.wordCount]),
            [
                [1, dayLetters[0], 45],
                [2, dayLetters[1], 50],
                [3, 'E', 55]
            ]
        );
        assert.deepEqual(await vanishStatus(db, 'alice', DAY, 'en'), { cleared: 3, total: 3 });
        assert.deepEqual(await getVanishBoard(db, 'en', DAY, { userId: 'alice' }), boardBefore);
        assert.equal(boardBefore[0]?.totalWords, dayWords);
        // The next pass is the third, with the letters after.
        const next = await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY });
        assert.deepEqual(next, { pass: 3, letters: replayLetters(DAY, 'en', 3), entries: [] });
        assert.notEqual(next.letters[0], letters[0]);
        assert.notEqual(next.letters[1], letters[1]);
    });

    it('end on a step the clock did not clear, as the day does; the clock of each step is its own', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        // No clock for a pass before the day is done for.
        assert.equal(await vanishReplayClockRound(db, 'alice', DAY, 'en', 2, 1), null);
        await playDay(db, 'alice');
        const { pass, letters } = await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY });
        assert.equal(vanishReplayClockKey(DAY, 'en', pass, 1), `${DAY}:en:again:2:1`);
        assert.equal(await vanishReplayClockRound(db, 'alice', DAY, 'en', pass, 1), `${DAY}:en:again:2:1`);
        assert.equal(await vanishReplayClockRound(db, 'alice', DAY, 'en', 3, 1), null, 'the third pass is not the one to write in');
        /** The clock's route, asked for a round. @param {Record<string, unknown>} input */
        const ask = (input) => askedRound({ locals: { db, locale: 'en' } }, 'alice', input);
        assert.equal((await ask({ game: 'vanish', step: 4 })).roundKey, `${DAY}:en:again:2:1`, 'the page tells a pass by its steps counted past the day’s three');
        assert.equal((await ask({ game: 'vanish', step: 6 })).roundKey, `${DAY}:en:again:2:3`);
        assert.equal((await ask({ game: 'vanish', step: 2 })).roundKey, `${DAY}:en:2`, 'the day’s step keeps its clock');
        assert.equal(await ask({ game: 'vanish', step: 7 }), null, 'no third pass yet');

        await submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass, step: 1, story: makePieceWithout(letters[0]) });
        const missed = await missUnderClock(db, 'alice', pass);
        assert.equal(missed.entry.cleared, false);
        assert.equal(missed.entry.letter, letters[1]);
        assert.equal(missed.entry.timedMinutes, 2);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays WHERE pass = 2 AND cleared = 0'), 1);
        await assert.rejects(submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass, step: 3, story: makePieceWithout('E') }), refused('step_locked', 409));
        assert.equal(await vanishReplayClockRound(db, 'alice', DAY, 'en', pass, 3), null, 'the pass ended: nothing is under its clock');
        assert.equal((await prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY })).pass, 3);
        assert.deepEqual(await vanishStatus(db, 'alice', DAY, 'en'), { cleared: 3, total: 3 }, 'and the card still counts the day alone');
    });

    it('refuse a pass that is not the one to write in', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await playDay(db, 'alice');
        for (const bad of [1, 0, -2, 1.5, 'two', null, undefined, 3, VANISH.replaysPerDay + 2]) {
            await assert.rejects(
                submitVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY, pass: bad, step: 1, story: makePieceWithout(VANISH_TIERS[0][0]) }),
                refused('no_pass', 409),
                `pass ${String(bad)}`
            );
        }
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays'), 0);
    });

    it('are bounded in a day — thirty passes for a player, thirty for a guest’s address — and take no slot of the day’s', async () => {
        assert.equal(VANISH.replaysPerDay, 30);
        const db = new SqliteD1();
        addUser(db, 'alice');
        await playDay(db, 'alice');
        /** Play `howMany` passes whole, one after another. @param {string} player @param {number} howMany @param {string | null} hash */
        const passes = async (player, howMany, hash) => {
            for (let i = 0; i < howMany; i++) {
                const opened = await prepareVanishReplay(db, { userId: player, locale: 'en', day: DAY, anonymousIpHash: hash });
                assert.equal(opened.pass, i + 2);
                for (const [index, letter] of opened.letters.entries()) {
                    await submitVanishReplay(db, { userId: player, locale: 'en', day: DAY, pass: opened.pass, step: index + 1, story: makePieceWithout(letter) });
                }
            }
        };
        await passes('alice', VANISH.replaysPerDay, null);
        await assert.rejects(prepareVanishReplay(db, { userId: 'alice', locale: 'en', day: DAY }), refused('again_limit', 429));
        assert.equal(count(db, 'SELECT COUNT(DISTINCT pass) AS n FROM vanish_replays WHERE user_id = ?', 'alice'), VANISH.replaysPerDay);

        // A guest's address: the same number, whoever's cookie asks, each with the day's pass played first.
        const guests = ['anon:one', 'anon:two'];
        for (const id of guests) await playDay(db, id);
        const hash = 'one-address';
        await passes(guests[0], 15, hash);
        await passes(guests[1], 15, hash);
        await playDay(db, 'anon:three');
        await assert.rejects(prepareVanishReplay(db, { userId: 'anon:three', locale: 'en', day: DAY, anonymousIpHash: hash }), refused('again_limit', 429));
        assert.equal((await prepareVanishReplay(db, { userId: 'anon:three', locale: 'en', day: DAY, anonymousIpHash: 'another' })).pass, 2, 'another address is another count');
        // The day's steps are bounded apart: no step of a pass took a slot of the day's.
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_guest_limits'), 0);
    });

    it('move with a guest onto the account they open; where the account already has a pass of that number, the guest’s steps of it go', async () => {
        const db = new SqliteD1();
        /** `player` plays a second pass whole, and the first step of a third. @param {string} player */
        const twoPasses = async (player) => {
            await playDay(db, player);
            const second = await prepareVanishReplay(db, { userId: player, locale: 'en', day: DAY });
            for (const [index, letter] of second.letters.entries()) {
                await submitVanishReplay(db, { userId: player, locale: 'en', day: DAY, pass: 2, step: index + 1, story: makePieceWithout(letter) });
            }
            const third = await prepareVanishReplay(db, { userId: player, locale: 'en', day: DAY });
            await submitVanishReplay(db, { userId: player, locale: 'en', day: DAY, pass: 3, step: 1, story: makePieceWithout(third.letters[0]) });
            return third;
        };
        const guest = 'anon:guest';
        const third = await twoPasses(guest);
        addUser(db, 'newcomer');
        await claimAnonymousWork(db, guest, 'newcomer');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays WHERE user_id = ?', guest), 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays WHERE user_id = ?', 'newcomer'), 4);
        // The pass under way is the account's now, as it stands — the same letters, its step.
        const opened = await prepareVanishReplay(db, { userId: 'newcomer', locale: 'en', day: DAY });
        assert.equal(opened.pass, 3);
        assert.deepEqual(opened.letters, third.letters);
        assert.deepEqual(opened.entries.map((e) => e.step), [1]);
        assert.equal((await submitVanishReplay(db, { userId: 'newcomer', locale: 'en', day: DAY, pass: 3, step: 2, story: makePieceWithout(third.letters[1]) })).entry.step, 2);

        // Another guest, on the same day: their second and third passes give way to the account's; the fourth is theirs alone, and moves.
        const other = 'anon:other';
        await twoPasses(other);
        for (const [index, letter] of replayLetters(DAY, 'en', 3).slice(1).entries()) {
            await submitVanishReplay(db, { userId: other, locale: 'en', day: DAY, pass: 3, step: index + 2, story: makePieceWithout(letter) });
        }
        const fourth = await prepareVanishReplay(db, { userId: other, locale: 'en', day: DAY });
        assert.equal(fourth.pass, 4);
        await submitVanishReplay(db, { userId: other, locale: 'en', day: DAY, pass: 4, step: 1, story: makePieceWithout(fourth.letters[0]) });
        assert.equal(await claimAnonymousVanishReplays(db, other, 'newcomer'), 1, 'the fourth pass alone moves');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vanish_replays WHERE user_id = ?', other), 0);
        assert.deepEqual(
            rows(db, 'SELECT pass, step FROM vanish_replays WHERE user_id = ? ORDER BY pass, step', 'newcomer').map((row) => `${row.pass}.${row.step}`),
            ['2.1', '2.2', '2.3', '3.1', '3.2', '4.1'],
            'the account’s own steps, and the guest’s fourth pass alone'
        );
    });
});

