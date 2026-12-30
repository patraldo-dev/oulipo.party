// How the end of a round of Ruleta is revealed (src/lib/oulipo/ruleta-reveal.js): the phrase
// and the rule are two secrets, each revealed in a way of its own and in an act of its own,
// the one that took the round first, with a breath between; every second card has its ding;
// and a page that learns of the end late begins where the others are — the cards skip what is
// over already, and the rule's card stands open once its turn began — while one that comes
// long after finds it whole.
//   node --test tests/ruleta-reveal.test.js

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { REVEAL, revealDings, revealFrom, revealPlan } from '../src/lib/oulipo/ruleta-reveal.js';

const turn = (letters) => letters * REVEAL.stepMs;

describe('the reveal of a round of Ruleta', () => {
    it('reveals the phrase first and the rule after it, in acts of their own, with a breath between', () => {
        const plan = revealPlan(20, { first: 'cards' });
        assert.equal(plan.hold, REVEAL.holdMs);
        assert.deepEqual(plan.cards, { at: REVEAL.holdMs, end: REVEAL.holdMs + turn(20) });
        // The rule’s card begins a breath after the last card, and lies open once it has turned whole.
        assert.deepEqual(plan.rule, { at: plan.cards.end + REVEAL.betweenMs, end: plan.cards.end + REVEAL.betweenMs + REVEAL.flipMs });
        assert.equal(plan.rest, plan.rule.end + REVEAL.restMs);
        assert.deepEqual(plan.acts, { rule: 2, cards: 1 });
    });

    it('reveals the rule first when the rule took the round, and the phrase after it', () => {
        const plan = revealPlan(20, { first: 'rule' });
        assert.deepEqual(plan.rule, { at: REVEAL.holdMs, end: REVEAL.holdMs + REVEAL.flipMs });
        assert.deepEqual(plan.cards, { at: plan.rule.end + REVEAL.betweenMs, end: plan.rule.end + REVEAL.betweenMs + turn(20) });
        assert.equal(plan.rest, plan.cards.end + REVEAL.restMs);
        assert.deepEqual(plan.acts, { rule: 1, cards: 2 });
        // Either way round, the two secrets take the same time all told.
        assert.equal(plan.rest, revealPlan(20, { first: 'cards' }).rest);
    });

    it('turns no card when the phrase was known already: only the rule is revealed, and the rest follows it', () => {
        const plan = revealPlan(20, { first: 'rule', known: true });
        assert.deepEqual(plan.cards, { at: REVEAL.holdMs, end: REVEAL.holdMs });
        assert.deepEqual(plan.rule, { at: REVEAL.holdMs, end: REVEAL.holdMs + REVEAL.flipMs });
        assert.equal(plan.rest, plan.rule.end + REVEAL.restMs);
        assert.deepEqual(plan.acts, { rule: 1, cards: 0 });
        assert.deepEqual(revealDings(20, { known: true }), []);
        // The rule comes first all the same when the phrase was said first.
        assert.deepEqual(revealPlan(20, { first: 'cards', known: true }).rule, plan.rule);
    });

    it('gives a round that ended without a guess no first act', () => {
        const plan = revealPlan(20, { stand: false });
        assert.equal(plan.hold, 0);
        assert.equal(plan.cards.at, 0);
        assert.equal(plan.rule.at, turn(20) + REVEAL.betweenMs);
        assert.ok(revealPlan(0, { stand: false }).cards.end > 0, 'a phrase with no letter still has a turn of the cards');
    });

    it('has a ding for every second card, and never more than sixteen', () => {
        assert.deepEqual(revealDings(6), [REVEAL.holdMs + 70, REVEAL.holdMs + 210, REVEAL.holdMs + 350]);
        assert.equal(revealDings(100).length, REVEAL.maxDings);
        assert.deepEqual(revealDings(1, { stand: false }), [REVEAL.stepMs]);
        // The rule first: the cards turn later, and their dings with them.
        const later = revealPlan(6, { first: 'rule' }).cards.at;
        assert.deepEqual(revealDings(6, { first: 'rule' }), [later + 70, later + 210, later + 350]);
    });

    it('plays everything for a page on time: the guess, the cards, a breath, the rule, the rest', () => {
        const plan = revealPlan(20);
        const now = revealFrom(20, 0, {});
        assert.equal(now.act, 0);
        assert.equal(now.whole, false);
        assert.equal(now.deal, true);
        assert.equal(now.cardsAfter, plan.hold);
        assert.equal(now.cardsSkip, 0);
        assert.equal(now.ruleAfter, plan.rule.at);
        assert.equal(now.ruleEnd, plan.rule.end);
        assert.equal(now.rest, plan.rest);
        assert.equal(now.dings.length, 10);
        assert.equal(now.dings[0], plan.cards.at + 70);
        // A clock a little ahead of the server’s is no late page.
        assert.equal(revealFrom(20, -400).cardsAfter, plan.hold);
    });

    it('begins a page late where the others are: the cards skip what is over, the rule’s card stands open once it began', () => {
        const plan = revealPlan(20);
        // In the cards’ act, a third of the way through.
        const inCards = revealFrom(20, plan.hold + 350);
        assert.equal(inCards.act, 1);
        assert.equal(inCards.cardsAfter, 0);
        assert.equal(inCards.cardsSkip, 350);
        assert.equal(inCards.ruleAfter, plan.rule.at - plan.hold - 350);
        // A ding due this very moment is not struck again: the next one is a card away.
        assert.equal(inCards.dings[0], plan.cards.at + 7 * REVEAL.stepMs - plan.hold - 350);
        assert.equal(inCards.dings.length, 7);
        // The rule’s card half turned: it stands open, and nothing more is ahead of it.
        const inFlip = revealFrom(20, plan.rule.at + 400);
        assert.equal(inFlip.act, 2);
        assert.equal(inFlip.ruleAfter, 0);
        assert.equal(inFlip.ruleEnd, REVEAL.flipMs - 400);
        assert.equal(inFlip.cardsSkip, plan.rule.at + 400 - plan.cards.at);
        assert.equal(inFlip.rest, plan.rest - plan.rule.at - 400);
        // The rule first, a page that comes while it turns.
        const ruleFirst = revealPlan(20, { first: 'rule' });
        const atFlip = revealFrom(20, ruleFirst.hold + 100, { first: 'rule' });
        assert.equal(atFlip.act, 1);
        assert.equal(atFlip.ruleAfter, 0);
        assert.equal(atFlip.cardsAfter, ruleFirst.cards.at - ruleFirst.hold - 100);
        assert.equal(atFlip.cardsSkip, 0);
        assert.equal(atFlip.dings.length, 10);
    });

    it('finds the result whole for a page that comes once the reveal is over, or long after', () => {
        const plan = revealPlan(20);
        assert.deepEqual([revealFrom(20, plan.rest).act, revealFrom(20, plan.rest).whole, revealFrom(20, plan.rest).deal], [3, true, false]);
        // A round whose phrase is long is not whole merely because its cards take long to turn.
        assert.equal(revealFrom(400, plan.rest + 1000).whole, false);
        assert.equal(revealFrom(400, REVEAL.lateMs + 1).whole, true);
        // A whole result skips all of the cards’ turning, of a long phrase and of the rule first, where they end latest.
        const whole = revealFrom(400, REVEAL.lateMs + 1, { first: 'rule' });
        assert.deepEqual([whole.cardsSkip, whole.ruleAfter, whole.rest, whole.dings], [revealPlan(400, { first: 'rule' }).cards.end, 0, 0, []]);
        // And a page that asks that nothing move asks for the result ever so late.
        assert.deepEqual([revealFrom(400, Infinity).whole, revealFrom(400, Infinity).deal], [true, false]);
    });

    it('gives a known phrase three acts alone: the guess, the rule, the rest', () => {
        const plan = revealPlan(20, { known: true });
        const start = revealFrom(20, 0, { known: true });
        assert.deepEqual([start.act, start.deal, start.cardsAfter, start.cardsSkip, start.ruleAfter, start.dings], [0, false, 0, 0, plan.hold, []]);
        const flipping = revealFrom(20, plan.hold + 10, { known: true });
        assert.equal(flipping.act, 1);
        assert.equal(flipping.rest, plan.rest - plan.hold - 10);
        // Once the rule lies open the act runs on to the rest: there is no second secret.
        assert.equal(revealFrom(20, plan.rule.end + 10, { known: true }).act, 1);
        assert.equal(revealFrom(20, plan.rest, { known: true }).whole, true);
    });
});
