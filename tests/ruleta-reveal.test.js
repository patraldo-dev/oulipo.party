// How the end of a round of Ruleta is revealed (src/lib/oulipo/ruleta-reveal.js): the acts
// come in order and at a pace set once; every second card has its ding; and a page that
// learns of the end late begins where the others are — the cards skip what is over already,
// counted from where the plan begins them — while one that comes long after finds it whole.
//   node --test tests/ruleta-reveal.test.js

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { REVEAL, revealAt, revealDings, revealPlan } from '../src/lib/oulipo/ruleta-reveal.js';

describe('the reveal of a round of Ruleta', () => {
    it('sets its acts in order: the guess stands, the cards turn, the secret lands, the rest rises', () => {
        const plan = revealPlan(20, true);
        assert.equal(plan.hold, REVEAL.holdMs);
        assert.equal(plan.secret, REVEAL.holdMs + 20 * REVEAL.stepMs + REVEAL.secretMs);
        assert.equal(plan.rest, plan.secret + REVEAL.restMs);
        // Without a guess standing, the first card turns at once, and all the rest comes sooner.
        const bare = revealPlan(20, false);
        assert.equal(bare.hold, 0);
        assert.equal(bare.secret, plan.secret - REVEAL.holdMs);
        // A phrase with no letter still has a turn of the cards.
        assert.ok(revealPlan(0, false).secret > 0);
    });

    it('has a ding for every second card, and never more than sixteen', () => {
        assert.deepEqual(revealDings(6, true), [REVEAL.holdMs + 70, REVEAL.holdMs + 210, REVEAL.holdMs + 350]);
        assert.equal(revealDings(100, true).length, REVEAL.maxDings);
        assert.deepEqual(revealDings(1, false), [REVEAL.stepMs]);
    });

    it('begins a page on time at the first act with nothing to skip, and a page late where the others are', () => {
        const plan = revealPlan(20, true);
        assert.deepEqual(revealAt(20, 0, true), { act: 0, hold: plan.hold, skip: 0, whole: false });
        // A clock a little ahead of the server’s is no late page.
        assert.deepEqual(revealAt(20, -400, true), { act: 0, hold: plan.hold, skip: 0, whole: false });
        assert.deepEqual(revealAt(20, plan.hold + 350, true), { act: 1, hold: plan.hold, skip: plan.hold + 350, whole: false });
        assert.deepEqual(revealAt(20, plan.secret, true), { act: 2, hold: plan.hold, skip: plan.secret, whole: false });
        // What a page skips is what is over: the cards then begin where the plan has them.
        const late = revealAt(20, plan.hold + 350, true);
        assert.equal(plan.hold + 5 * REVEAL.stepMs - late.skip, 0);
    });

    it('finds the result whole for a page that comes once the reveal is over, or long after', () => {
        const plan = revealPlan(20, true);
        assert.deepEqual(revealAt(20, plan.rest, true), { act: 3, hold: plan.hold, skip: REVEAL.lateMs, whole: true });
        // A round whose phrase is long is not whole merely because its cards take long to turn.
        assert.equal(revealAt(400, plan.rest + 1000, true).whole, false);
        assert.equal(revealAt(400, REVEAL.lateMs + 1, true).whole, true);
        // A whole result skips all of the cards’ turning.
        assert.ok(REVEAL.lateMs > revealPlan(400, true).secret);
    });

    it('gives a round that ended without a guess no first act', () => {
        assert.deepEqual(revealAt(20, 0, false), { act: 1, hold: 0, skip: 0, whole: false });
        assert.equal(revealDings(20, false)[0], REVEAL.stepMs);
    });
});
