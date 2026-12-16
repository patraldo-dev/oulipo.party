// src/lib/oulipo/duel-rules.js
// The limits of one duel. The page shows them and the API enforces them
// from this one place, so the two can never disagree.

export const DUEL = Object.freeze({
    /** The least a piece may be: there have to be words to send. */
    minStoryWords: 30,
    /**
     * A longer piece is not refused. Its first so many words are what go into
     * the duel; the page says so, and picks the words to send from them.
     */
    maxStoryWords: 300,
    /** Hard caps on request size, before anything reaches the model. */
    maxStoryChars: 10000,
    minRopes: 1,
    /** Passes Sappho gets at the rewrite; one pass per request. */
    rewriteAttempts: 4,
    /**
     * Output caps for the model. Her duel pieces run 120–180 words; the
     * caps leave room for a long piece and stop a runaway one, since every
     * token generated is seconds the player waits.
     */
    maxDraftTokens: 480,
    maxRewriteTokens: 640,
    /** The most text ever stored or shown for one of her pieces. */
    maxPieceChars: 8000,
    /** Names listed on the day's board. */
    boardSize: 10,
    /**
     * Rounds a player may lock in one day. A duel is a match: first to two
     * exchanges takes it, three rounds at most (2026-12-02, the user's word —
     * the duel got an ending). Once the day's duel is decided, another may be
     * played (2026-12-16, while few people play): only the first is the
     * day's. This is the day's longest day — far past what anyone writes, and
     * one player's cost ceiling, so nobody can empty the AI ceiling that
     * every game shares. A guest's address has the same.
     */
    roundsPerDay: 30,
    /**
     * How many of his words an exchange takes. The exchange is settled at the
     * lock, by the hits — measured on staging, 2026-12-02, 49 real exchanges:
     * his rewrite almost never fails (2 of 49, one day in twelve won on it;
     * a clean rewrite keeps 90–100% of his own words, the hit words swapped
     * for synonyms), so it cannot be what decides anything. The hits can: a
     * piece written to the stimulus and sent whole lands 4–8, thirty words
     * 3–9, eight words 0–1. Five is a handful a real writer reaches some days
     * and not others. Retune on the ledger (`duel_ledger.hit`) as real play
     * accumulates.
     */
    pinHits: 5
});

/** Scoring in the Siege: a word the draft used earns +1, a word it did not costs 1. */
export const HIT = 1;
export const MISS = -1;

/**
 * Duel's older layer, the points (kept behind the page's Advanced door
 * since 2026-12-02). Hits only — a miss costs nothing but its slot. No limit
 * on how many words may be sent, and the pay falls in inverse proportion: a
 * hit pays the pot divided by the words sent. The pot is the piece itself —
 * one point per fifteen words written. The names below label the regions of
 * the send dial, in `duel.contract.0…5`.
 */
export const CONTRACT = Object.freeze({
    /** Words written per point of pot. */
    wordsPerPoint: 15,
    /** The smallest pot a playable piece (30 words) can have. */
    minPot: 2,
    /** Where each send's name begins. */
    tiers: Object.freeze([
        /** Up to 4 words sent: the moon shot. */
        { upTo: 4, name: 0 },
        /** Up to 8: the bold wager. */
        { upTo: 8, name: 1 },
        /** Up to 14: the steady hand. */
        { upTo: 14, name: 2 },
        /** Up to 20: the full cord. */
        { upTo: 20, name: 3 },
        /** Up to 40: the wide net. */
        { upTo: 40, name: 4 },
        /** Beyond that: the whole rigging. */
        { upTo: Number.POSITIVE_INFINITY, name: 5 }
    ])
});

/**
 * The pot a piece of `pieceWords` words plays for: one point per fifteen
 * words, never less than the thinnest playable piece's two.
 * @param {number} pieceWords
 */
export function potFor(pieceWords) {
    if (!Number.isFinite(pieceWords) || pieceWords <= 0) return CONTRACT.minPot;
    return Math.max(CONTRACT.minPot, Math.round(pieceWords / CONTRACT.wordsPerPoint));
}

/**
 * What one hit pays for a wager of `count` words out of a `pot`: the pot
 * divided by the count. Rounded nowhere — the score is rounded once, at the
 * end. (The sent count alone still names the wager, `contractName`.)
 * @param {number} count @param {number} pot
 */
export function contractPays(count, pot) {
    if (!Number.isFinite(count) || count <= 0) return pot;
    return pot / count;
}

/**
 * Which named wager a count of words sits in — the index into the messages
 * `duel.contract.0…5`.
 * @param {number} count
 */
export function contractName(count) {
    for (const tier of CONTRACT.tiers) if (count <= tier.upTo) return tier.name;
    return CONTRACT.tiers[CONTRACT.tiers.length - 1].name;
}

/**
 * Whether a round's hits take its exchange.
 * @param {number} hits
 */
export function takesExchange(hits) {
    return hits >= DUEL.pinHits;
}

/**
 * The score a round earns, in the older layer: hits only, each paying pot ÷
 * sent, rounded to whole points once. Never below zero — a miss costs
 * nothing but its slot. The craft grade is advisory (2026-12-02, the user's
 * word: no writer is priced by a machine) — it decorates the result, it does
 * not move this.
 * @param {number} hits @param {number} count @param {number} pot
 */
export function wagerScore(hits, count, pot) {
    return Math.round(hits * contractPays(count, pot));
}

/**
 * Side bets, played with the purse — the older layer. A member stakes purse
 * points, before locking, on their own round's hidden piece: that he uses a
 * word (rare — pays big) or that he never does. Settled by the piece itself;
 * every wager is recorded in `duel_wagers` so the odds can be retuned on play.
 */
export const SIDE_BET = Object.freeze({
    /** "He uses it" — a long shot, as measured: about one word in twenty. */
    usesPays: 12,
    /** "He never uses it" — the likely case, pays a little. */
    absentPays: 1.5,
    /** Stakes a member may have open on one round. */
    maxOpen: 3,
    /** The least a stake may be. */
    minStake: 1,
    /** What a new member's purse holds, so betting works on day one. */
    startPurse: 10,
    /** Each hit word of the round still in his rewrite when he is pinned pays its dividend. */
    jailbreakPays: 2,
    /**
     * The echo: a word Gulliver wrote in an earlier round today, revealed at
     * its lock, weaving its way into a later round and hitting — pays this
     * bonus on top of its share. He repeats about a third of his vocabulary
     * on the same prompt; remembering what he showed is the skill.
     */
    echoPays: 2
});
