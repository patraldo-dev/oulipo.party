// What the page does beyond its words when a result comes (src/lib/announce.js):
// its tiles turn in; a result that was already on the page when it was
// arrived at is not announced. The drawing itself is the browser's, so what
// is tested here is what the page decides.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ARRIVE_MS, arrivedHere, justArrived, newlyLocked, nothingLocked, resultCame } from '../src/lib/announce.js';

/** A result as the page would hold it, with only what announce.js touches. @param {{ tiles?: boolean, win?: string }} [what] */
function came(what = {}) {
    const added = [];
    return {
        added,
        matches: (selector) => (what.tiles ?? true) && selector === 'dl.tiles',
        classList: { add: (name) => added.push(name) },
        getAttribute: (name) => (name === 'data-win' ? (what.win ?? null) : null),
        querySelector: () => null
    };
}

describe('what a page does when a result comes', () => {
    it('a result is old only when it comes just after the page was arrived at', () => {
        arrivedHere();
        const then = performance.now();
        assert.equal(justArrived(then + 500), true);
        assert.equal(justArrived(then + ARRIVE_MS - 1), true);
        assert.equal(justArrived(then + ARRIVE_MS + 1), false);
        arrivedHere();
        assert.equal(justArrived(performance.now()), true, 'and new again after another arrival');
    });

    it("the tiles of a result turn in, whether it is new or was already there", () => {
        const fresh = came();
        const old = came();
        const before = performance.now();
        resultCame(fresh, before + ARRIVE_MS + 1);
        resultCame(old, before + 10);
        assert.deepEqual(fresh.added, ['turn']);
        assert.deepEqual(old.added, ['turn']);
    });

    it('a result without tiles, such as a table, is taken as it is', () => {
        const table = came({ tiles: false, win: 'true' });
        resultCame(table, performance.now() + ARRIVE_MS + 1);
        assert.deepEqual(table.added, [], 'nothing to turn');
    });
});

describe('who locked a piece while the page was open', () => {
    /** The players of a round as a page sees them. @param {string} id @param {string} name @param {boolean} locked @param {boolean} mine */
    const one = (id, name, locked, mine) => ({ userId: id, name, locked, mine });

    it('what was locked when the page arrived is silent; what comes after is said, and only the others', () => {
        arrivedHere();
        const seen = nothingLocked();
        const start = performance.now();
        assert.deepEqual(newlyLocked([one('a', 'Ana', true, false), one('b', 'Bo', false, false)], seen, 'r1', start + 200), [], 'already locked when the page came');
        const later = start + 10_000;
        assert.deepEqual(newlyLocked([one('a', 'Ana', true, false), one('b', 'Bo', true, false), one('c', 'Cleo', true, true)], seen, 'r1', later), ['Bo'], 'Bo locked; one’s own lock is not said');
        assert.deepEqual(newlyLocked([one('a', 'Ana', true, false), one('b', 'Bo', true, false), one('c', 'Cleo', true, true)], seen, 'r1', later + 3000), [], 'and not twice');
    });

    it('a round of another number starts from nothing', () => {
        arrivedHere();
        const seen = nothingLocked();
        const later = performance.now() + 10_000;
        newlyLocked([one('a', 'Ana', true, false)], seen, 'r1', later);
        assert.deepEqual(newlyLocked([one('a', 'Ana', true, false)], seen, 'r2', later + 1000), ['Ana'], 'locked again in the new round');
    });
});
