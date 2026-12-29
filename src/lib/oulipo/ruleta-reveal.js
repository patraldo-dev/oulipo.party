// src/lib/oulipo/ruleta-reveal.js
// How the end of a round of Ruleta is revealed, in acts, and at the same
// pace on every page: a guess stands first, the cards turn one after another,
// the secret lands, and the outcome and the points rise after it. The acts are
// placed from the moment the round ended by the server's clock, so a page that
// learns of the end late — by a poll, say — begins where the others are, and a
// page that comes to a result long over finds it whole. Pure: nothing here
// knows the page, and nothing is asked of a model.

/** The pauses of the reveal. */
export const REVEAL = Object.freeze({
    /** How long a guess stands, the cards still hidden, before the first turns. */
    holdMs: 1400,
    /** The time between one card turning and the next. */
    stepMs: 70,
    /** The breath between the last card and the secret. */
    secretMs: 500,
    /** The breath between the secret and the rest. */
    restMs: 900,
    /** A ding for every second card, and never more than this many. */
    maxDings: 16,
    /** A page that learns of an end later than this finds the result whole. */
    lateMs: 30_000
});

/**
 * When each act of a reveal is due, in milliseconds from the end of the round.
 * @param {number} letters How many cards the phrase has, apostrophes and hyphens aside
 * @param {boolean} [stand] Whether a guess stands first: a phrase said or a rule named, and not a phrase completed letter by letter nor a round closed
 */
export function revealPlan(letters, stand = true) {
    const hold = stand ? REVEAL.holdMs : 0;
    const secret = hold + Math.max(1, letters) * REVEAL.stepMs + REVEAL.secretMs;
    return { hold, secret, rest: secret + REVEAL.restMs };
}

/**
 * The moments a ding is struck while the cards turn, from the end of the round.
 * @param {number} letters
 * @param {boolean} [stand]
 * @returns {number[]}
 */
export function revealDings(letters, stand = true) {
    const { hold } = revealPlan(letters, stand);
    return Array.from({ length: Math.min(REVEAL.maxDings, Math.ceil(Math.max(1, letters) / 2)) }, (_, at) => hold + (at * 2 + 1) * REVEAL.stepMs);
}

/**
 * Where a reveal stands `since` milliseconds after the round ended.
 * @param {number} letters
 * @param {number} since
 * @param {boolean} [stand]
 * @returns {{ act: 0 | 1 | 2 | 3, hold: number, skip: number, whole: boolean }} `act`: 0 the guess standing, 1 the cards turning, 2 the secret landed, 3 the rest; `hold`: how long the guess stands before the first card; `skip`: how much of the reveal is over already, from where `hold` begins it — a whole result skips all of it
 */
export function revealAt(letters, since, stand = true) {
    const plan = revealPlan(letters, stand);
    const at = Math.max(0, since);
    if (at >= plan.rest || at > REVEAL.lateMs) return { act: 3, hold: plan.hold, skip: REVEAL.lateMs, whole: true };
    return {
        act: at < plan.hold ? 0 : at < plan.secret ? 1 : 2,
        hold: plan.hold,
        skip: at,
        whole: false
    };
}
