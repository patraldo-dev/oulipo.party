// Unit and server-flow tests for Vanish (daily three-step solo lipogram):
// deterministic letter selection, accent/ligature/ñ/ç matching, UTF-16 slip
// offsets, sequential step unlocking, board ranking, scoreboard opt-out, and
// anonymous guest transfer on sign-in.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    VANISH,
    VANISH_TIERS,
    checkVanish,
    dailyLetters,
    dailySpark,
    findSlips,
    matchesBanned
} from '../src/lib/oulipo/vanish-rules.js';
import {
    claimAnonymousVanish,
    getVanishBoard,
    readVanishEntries,
    submitVanish,
    vanishStatus
} from '../src/lib/server/vanish.js';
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
