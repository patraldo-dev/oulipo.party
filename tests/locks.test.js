// What holds when two asks arrive together (2026-12-21, the second reading
// of a report on the site's safety): a writer lets go of its own lock and of
// nobody else's; a stake is charged where the purse stands, and a round keeps
// so many open; a wager pays once; a guest's slot is counted before it is
// judged; and a road refuses a request that does not name the site itself.
// Each of these was otherwise for a moment, when the asks arrived together.
// node --test tests/locks.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SIDE_BET } from '../src/lib/oulipo/duel-rules.js';
import { SMUGGLE } from '../src/lib/oulipo/smuggle-rules.js';
import { VANISH } from '../src/lib/oulipo/vanish-rules.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { oneWrites } from '../src/lib/server/once.js';
import { placeWager, readPurse, settleWagers } from '../src/lib/server/purse.js';
import { takeAnonymousSlot as smuggleSlot } from '../src/lib/server/smuggle.js';
import { takeAnonymousSlot as vanishSlot } from '../src/lib/server/vanish.js';
import { rejectCrossOrigin } from '../src/routes/api/_player.js';
import { SqliteD1 } from './helpers.js';

const DAY = '2026-12-21';
/** A moment, in a test that waits for a lock to be given up. */
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** How many of the answers came, and of the refusals, the first. @param {PromiseSettledResult<unknown>[]} answers */
const kept = (answers) => ({
    came: answers.filter((one) => one.status === 'fulfilled').length,
    refused: /** @type {PromiseRejectedResult} */ (answers.find((one) => one.status === 'rejected'))?.reason
});
/** One stake on a round of a day. @param {ReturnType<typeof SqliteD1>} db @param {string} word @param {number} stake */
const stake = (db, word, stake) =>
    placeWager(db, { roundId: 'a-round', userId: 'ana', locale: 'en', day: DAY, wordKey: word, wordForm: word, side: 'uses', stake, odds: SIDE_BET.usesPays });

describe('the lock of the one writer', () => {
    it('a writer that was taken over does not let go of the lock of whoever took it', async () => {
        const db = new SqliteD1();
        const held = () => Number(db.rows("SELECT COUNT(*) AS n FROM day_locks WHERE name = 'a-piece'")[0].n);
        let finishFirst = () => {};
        let finishSecond = () => {};
        let began = () => {};
        const begun = new Promise((ok) => {
            began = ok;
        });
        const nothingWritten = () => Promise.resolve(null);
        const first = oneWrites(db, 'a-piece', {
            patienceMs: 80,
            firstWaitMs: 5,
            isDone: nothingWritten,
            write: () => new Promise((ok) => (finishFirst = ok))
        });
        await pause(30);
        assert.equal(held(), 1, 'the first writer holds the lock');
        const second = oneWrites(db, 'a-piece', {
            patienceMs: 80,
            firstWaitMs: 5,
            isDone: nothingWritten,
            write: () => {
                began();
                return new Promise((ok) => (finishSecond = ok));
            }
        });
        await begun;
        assert.equal(held(), 1, 'the second writer took the lock over');
        // The first finishes all the same, long after its lock was taken from it.
        finishFirst('late');
        assert.equal(await first, 'late');
        assert.equal(held(), 1, 'and the lock of whoever took it stands');
        finishSecond('second');
        assert.equal(await second, 'second');
        assert.equal(held(), 0, 'let go of by its own writer');
    });
});

describe('a stake on the Duel', () => {
    it('is charged where the purse stands: two asks together, each with the whole purse on it, take it once', async () => {
        const db = new SqliteD1();
        const answers = await Promise.all([stake(db, 'ocean', 6), stake(db, 'ocean', 6)]);
        assert.deepEqual(
            answers.map((one) => one.ok).sort(),
            [false, true]
        );
        assert.deepEqual(answers.find((one) => !one.ok), { ok: false, error: 'purse_short' });
        assert.equal(await readPurse(db, 'ana'), SIDE_BET.startPurse - 6);
    });

    it('a round keeps so many open, however fast the asks come, and what is not written is given back', async () => {
        const db = new SqliteD1();
        const answers = await Promise.all(['one', 'two', 'three', 'four', 'five'].map((word) => stake(db, word, 1)));
        assert.equal(answers.filter((one) => one.ok).length, SIDE_BET.maxOpen);
        assert.ok(answers.filter((one) => !one.ok).every((one) => !one.ok && one.error === 'bet_limit'));
        assert.equal(await readPurse(db, 'ana'), SIDE_BET.startPurse - SIDE_BET.maxOpen);
    });
});

describe('the settling of the wagers', () => {
    it('pays once, though two settlements arrive together', async () => {
        const db = new SqliteD1();
        await stake(db, 'ocean', 2);
        const settle = () => settleWagers(db, { roundId: 'a-round', userId: 'ana', usedKeys: new Set(['ocean']) });
        const both = await Promise.all([settle(), settle()]);
        const paid = both.flat().reduce((sum, one) => sum + one.payout, 0);
        assert.equal(paid, 2 * SIDE_BET.usesPays);
        assert.equal(await readPurse(db, 'ana'), SIDE_BET.startPurse - 2 + 2 * SIDE_BET.usesPays);
    });
});

describe('the slot of a guest’s address', () => {
    /** @param {string} table @param {ReturnType<typeof SqliteD1>} db @param {number} limit */
    const oneLeft = (table, db, limit) => db.prepare(`INSERT INTO ${table} (ip_hash, limit_date, hits) VALUES (?, ?, ?)`).bind('an-address', DAY, limit - 1).run();

    it('Smuggle counts it before judging it: the last two asks of a day take one slot', async () => {
        const db = new SqliteD1();
        await oneLeft('smuggle_guest_limits', db, SMUGGLE.anonDailyIpLimit);
        const { came, refused } = kept(await Promise.allSettled([smuggleSlot(db, 'an-address', DAY), smuggleSlot(db, 'an-address', DAY)]));
        assert.equal(came, 1);
        assert.ok(refused instanceof DuelError && refused.status === 429 && refused.code === 'detective_failed');
    });

    it('Vanish, the same', async () => {
        const db = new SqliteD1();
        await oneLeft('vanish_guest_limits', db, VANISH.anonDailyIpLimit);
        const { came, refused } = kept(await Promise.allSettled([vanishSlot(db, 'an-address', DAY), vanishSlot(db, 'an-address', DAY)]));
        assert.equal(came, 1);
        assert.ok(refused instanceof DuelError && refused.status === 429 && refused.code === 'vanish_limit');
    });
});

describe('the refusal of a road', () => {
    const url = new URL('https://oulipo.party/api/duel/wager');
    /** @param {string} [origin] */
    const asking = (origin) => new Request(url, { method: 'POST', ...(origin ? { headers: { origin } } : {}) });

    it('asks that a request which changes something name the site itself', () => {
        assert.equal(rejectCrossOrigin(asking('https://oulipo.party'), url), null);
        for (const origin of [undefined, 'https://another.example', 'null', 'http://oulipo.party', 'https://oulipo.party.another.example']) {
            const answer = rejectCrossOrigin(asking(origin), url);
            assert.ok(answer, `an origin of ${origin} is refused`);
            assert.equal(answer.status, 403);
        }
    });
});
