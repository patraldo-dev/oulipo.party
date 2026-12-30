// src/lib/oulipo/ruleta-reveal.js
// How the end of a round of Ruleta is revealed, in acts, and at the same
// pace on every page. The phrase and the rule are two secrets, and each is
// revealed in a way of its own: the phrase by its cards turning over one
// after another, the rule by one card of its own turning over whole — and
// each in an act of its own, the one that took the round first, with a breath
// between them. A guess stands first, the cards still hidden and the rule's
// card still face down; then the first secret, then the second, and the
// outcome and the points rise once both are shown. The acts are placed from
// the moment the round ended by the server's clock, so a page that learns of
// the end late — by a poll, say — begins where the others are, and a page
// that comes to a result long over finds it whole. Pure: nothing here knows
// the page, and nothing is asked of a model.

/** The pauses of the reveal. */
export const REVEAL = Object.freeze({
    /** How long a guess stands, both secrets hidden, before the first is shown. */
    holdMs: 1400,
    /** The time between one card of the phrase turning and the next. */
    stepMs: 70,
    /** How long the rule's card takes to turn over. */
    flipMs: 900,
    /** The breath between one secret and the other. */
    betweenMs: 900,
    /** The breath between the second secret and the rest. */
    restMs: 900,
    /** A ding for every second card, and never more than this many. */
    maxDings: 16,
    /** A page that learns of an end later than this finds the result whole. */
    lateMs: 30_000
});

/**
 * How a round's end is revealed.
 * - `stand`: a guess stands first — a phrase said or a rule named — and not a phrase completed letter by letter nor a round closed.
 * - `first`: which secret is shown first, the one that took the round: `'rule'` for the rule's card, `'cards'` for the phrase's cards — the cards when none took it.
 * - `known`: the phrase was shown before the round ended (the day's bronze kept, or its rule named after the phrase was said): its cards stand open from the first act and turn nothing; only the rule is revealed.
 * @typedef {{ stand?: boolean, first?: 'cards' | 'rule', known?: boolean }} RevealHow
 */

/**
 * When each secret of a reveal is due, in milliseconds from the end of the
 * round, and in which act.
 * @param {number} letters How many cards the phrase has, apostrophes and hyphens aside
 * @param {RevealHow} [how]
 * @returns {{ hold: number, cards: { at: number, end: number }, rule: { at: number, end: number }, rest: number, acts: { rule: 1 | 2, cards: 0 | 1 | 2 }, known: boolean }} `cards.at`: when the first card turns, `cards.end` when the last has; `rule.at` when the rule's card begins to turn over, `rule.end` when it lies open; `rest`: when the outcome and the points rise; `acts`: the act of each secret, the cards' 0 when their phrase was known already
 */
export function revealPlan(letters, how = {}) {
    const { stand = true, first = 'cards', known = false } = how;
    const hold = stand ? REVEAL.holdMs : 0;
    const turning = known ? 0 : Math.max(1, letters) * REVEAL.stepMs;
    const flip = { at: hold, end: hold + REVEAL.flipMs };
    const deal = { at: hold, end: hold + turning };
    const ruleFirst = first === 'rule' && !known;
    const cards = ruleFirst ? { at: flip.end + REVEAL.betweenMs, end: flip.end + REVEAL.betweenMs + turning } : deal;
    const rule = ruleFirst || known ? flip : { at: deal.end + REVEAL.betweenMs, end: deal.end + REVEAL.betweenMs + REVEAL.flipMs };
    return {
        hold,
        cards,
        rule,
        rest: Math.max(cards.end, rule.end) + REVEAL.restMs,
        acts: { rule: ruleFirst || known ? 1 : 2, cards: known ? 0 : ruleFirst ? 2 : 1 },
        known
    };
}

/**
 * The moments a ding is struck while the cards turn, from the end of the
 * round: one for every second card; none when the phrase was known already.
 * @param {number} letters
 * @param {RevealHow} [how]
 * @returns {number[]}
 */
export function revealDings(letters, how = {}) {
    const plan = revealPlan(letters, how);
    if (plan.known) return [];
    return Array.from({ length: Math.min(REVEAL.maxDings, Math.ceil(Math.max(1, letters) / 2)) }, (_, at) => plan.cards.at + (at * 2 + 1) * REVEAL.stepMs);
}

/**
 * A reveal as a page takes it `since` milliseconds after the round ended:
 * where it stands, and what is still ahead, counted from now — so a page in
 * time plays all of it, a page that learned of the end late begins where the
 * others are, and one that comes long after finds the result whole.
 * @param {number} letters
 * @param {number} [since]
 * @param {RevealHow} [how]
 * @returns {{ act: 0 | 1 | 2 | 3, whole: boolean, known: boolean, deal: boolean, cardsAct: 0 | 1 | 2, ruleAct: 1 | 2, cardsAfter: number, cardsSkip: number, ruleAfter: number, ruleEnd: number, rest: number, dings: number[] }} `act`: where it stands — 0 a guess standing, 1 the first secret, 2 the second, 3 the rest; `whole`: nothing is played (a page that asks that nothing move asks for a result `Infinity` late); `deal`: the cards are laid and turn (false when the phrase was known, and for a whole result); `cardsAfter`: how long before the first card turns; `cardsSkip`: how much of their turning is over — all of it for a whole result; `ruleAfter`: how long before the rule's card turns over, 0 once it has begun; `ruleEnd`: how long before it lies open; `rest`: how long before the rest rises; `dings`: how long before each ding
 */
export function revealFrom(letters, since = 0, how = {}) {
    const plan = revealPlan(letters, how);
    const at = Math.max(0, since);
    const whole = at >= plan.rest || at > REVEAL.lateMs;
    /** What is still ahead of a moment of the plan. @param {number} ms */
    const ahead = (ms) => Math.max(0, ms - at);
    if (whole) return { act: 3, whole: true, known: plan.known, deal: false, cardsAct: plan.acts.cards, ruleAct: plan.acts.rule, cardsAfter: 0, cardsSkip: plan.cards.end, ruleAfter: 0, ruleEnd: 0, rest: 0, dings: [] };
    // The second act begins when the second secret does; a phrase known already has no second secret, and its one act runs to the rest.
    const second = plan.known ? plan.rest : Math.max(plan.cards.at, plan.rule.at);
    return {
        act: at < plan.hold ? 0 : at < second ? 1 : 2,
        whole: false,
        known: plan.known,
        deal: !plan.known,
        cardsAct: plan.acts.cards,
        ruleAct: plan.acts.rule,
        cardsAfter: plan.known ? 0 : ahead(plan.cards.at),
        cardsSkip: plan.known || at < plan.cards.at ? 0 : at - plan.cards.at,
        ruleAfter: ahead(plan.rule.at),
        ruleEnd: ahead(plan.rule.end),
        rest: ahead(plan.rest),
        dings: revealDings(letters, how).map(ahead).filter((ms) => ms > 0)
    };
}
