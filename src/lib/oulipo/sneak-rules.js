// src/lib/oulipo/sneak-rules.js
// The rules of Sneakle: how many may play, how a room is named, how the words
// are dealt, and how a round is scored. Pure, like the engine. The server's
// flow (src/lib/server/sneak.js) and the tests both draw on it.
//
// Each player is dealt five words of their own and writes a piece hiding them,
// as in Smuggle. Then each reads the others' pieces and picks five words in
// each. For a writer, every reader a word gets past is a point. For a reader,
// every dealt word picked is a point and every word picked that was not dealt
// costs one: reading is a wager, and a vivid word of the writer's own is bait.
import { SMUGGLE, dealingPool, matchSmuggleWords, scoreGuesses } from './smuggle-rules.js';

/** @typedef {import('./types.js').Lang} Lang */

export { isCode, newCode, normalizeCode } from './siege-rules.js';

export const SNEAK = Object.freeze({
    /** Fewer than this locked, and there is no round. */
    minPlayers: 2,
    maxPlayers: 8,
    /** How often a room is asked about while it waits for the others. */
    pollMs: 3000,
    /** Rooms a player may be in, and may start in a day. */
    roomsPerMember: 20,
    startsPerDay: 5,
    /** Wrong codes a player may try in a day. */
    joinMissesPerDay: 30,
    /**
     * How long a player the room waits for may stay away before it goes on
     * without them. Asking after the room counts as being there.
     */
    staleWaitMinutes: 120,
    /**
     * Rounds a room may play in a day. The first is on the day's Smuggle page;
     * each one after it has a page written for it, which is why the day has an
     * end.
     */
    roundsPerDay: 12,
    /**
     * How long a player's page may stay quiet before the room counts them
     * gone: no longer at the table to open another round, and no longer
     * holding the room if they held it.
     */
    awayMinutes: 5,
    /** How often a page asks after the room once its round is over, to learn of the next. */
    idlePollMs: 10000,
    /** Words dealt to each player. */
    wordsPerPlayer: SMUGGLE.wordCount,
    /** Points to a writer for every reader one of their words gets past. */
    smuggledEach: 1,
    /** Points to a reader for every dealt word they pick. */
    caughtEach: 1,
    /** Points to a reader for every word picked that was not dealt. */
    missedEach: -1,
    /** Points to whoever stops the clock of the room with a whole piece: the five words in it. */
    stopBonus: 3,
    /** Points to a reader whose challenge Gulliver upholds, and what one he does not takes from them. */
    challengeWon: 2,
    challengeLost: -1
});

/** A 32-bit hash of a string. @param {string} text */
function hashString(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * The words a piece has to deal, richest first and widening to plainer ones
 * until every hand can be filled from a different word. An ordered list, so
 * the same piece always offers the same words in the same places.
 * @param {string} piece
 * @param {string} promptText
 * @param {Lang} lang
 * @param {number} players
 */
export function sneakPool(piece, promptText, lang, players) {
    const wanted = SNEAK.wordsPerPlayer * Math.max(SNEAK.minPlayers, players);
    return dealingPool(piece, promptText, lang, wanted).map((one) => one.display);
}

/**
 * Deal the hands for a round: `players` hands of five, as unlike one another
 * as the piece allows, in an order fixed by `seedKey` so that a hand never
 * changes once dealt. When the piece has fewer words than the hands need, a
 * word is dealt twice, never twice in one hand.
 * @param {string[]} pool
 * @param {number} players
 * @param {string} seedKey
 * @returns {string[][]}
 */
export function dealWords(pool, players, seedKey) {
    const order = pool.map((_, i) => i);
    let h = hashString(seedKey);
    for (let i = order.length - 1; i > 0; i--) {
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
        // The upper half of the state: its low bits turn in short cycles, and kept the first words of the pool to the first hands.
        const j = (h >>> 16) % (i + 1);
        [order[i], order[j]] = [order[j], order[i]];
    }
    /** @type {string[][]} */
    const hands = [];
    for (let p = 0; p < players; p++) {
        /** @type {string[]} */
        const hand = [];
        for (let k = 0; k < order.length && hand.length < SNEAK.wordsPerPlayer; k++) {
            const word = pool[order[(p * SNEAK.wordsPerPlayer + k) % order.length]];
            if (!hand.includes(word)) hand.push(word);
        }
        hands.push(hand);
    }
    return hands;
}

/**
 * A player's numbers in a round. `bonus` is what they earned besides the
 * words: for stopping the clock of the room, or for a challenge.
 * @typedef {{
 *   userId: string,
 *   words: string[],
 *   story: string,
 *   smuggled: number,
 *   caught: number,
 *   bonus: number,
 *   score: number
 * }} SneakPlayer
 */
/**
 * A piece after a round. `voided` says it was taken from the round on a
 * challenge Gulliver upheld: its words earned nobody anything.
 * @typedef {{
 *   userId: string,
 *   words: { word: string, absent: boolean, caughtBy: string[] }[],
 *   reads: { readerId: string, hits: string[], decoys: string[], points: number }[],
 *   voided: boolean
 * }} SneakPiece
 */

/**
 * Score a round. A word is caught when a reader picks it or any form of it.
 * A writer earns from the readers who read their piece and missed the word; a
 * reader earns and loses by what they picked. A dealt word the piece does not
 * hold earns nobody anything. A piece taken from the round on a challenge
 * (`voided`) earns its writer and its readers nothing, whatever was picked in
 * it. A player's `bonus` — for stopping the clock of the room, or for a
 * challenge — is added to what their words earned.
 * @param {{ entries: { userId: string, words: string[], story: string, bonus?: number, voided?: boolean }[], guesses: { entryUserId: string, readerId: string, words: string[] }[], lang: Lang }} input
 * @returns {{ players: SneakPlayer[], pieces: SneakPiece[] }}
 */
export function scoreSneak({ entries, guesses, lang }) {
    const tally = new Map(entries.map((entry) => [entry.userId, { userId: entry.userId, words: entry.words, story: entry.story, smuggled: 0, caught: 0, bonus: entry.bonus ?? 0, score: 0 }]));
    /** @type {SneakPiece[]} */
    const pieces = entries.map((entry) => {
        const reads = guesses
            .filter((guess) => guess.entryUserId === entry.userId)
            .map((guess) => {
                const scored = scoreGuesses(entry.story, entry.words, guess.words, lang);
                const points = entry.voided ? 0 : scored.spotted.length * SNEAK.caughtEach + scored.decoys.length * SNEAK.missedEach;
                const reader = tally.get(guess.readerId);
                if (reader && !entry.voided) reader.caught += points;
                return { readerId: guess.readerId, hits: scored.spotted, decoys: scored.decoys, points };
            });
        // A dealt word the piece does not hold is nobody's: a round under the clock need not use all five.
        const holds = matchSmuggleWords(entry.story, entry.words, lang);
        const words = entry.words.map((word, i) => ({
            word,
            absent: !holds[i].found,
            caughtBy: reads.filter((read) => read.hits.includes(word)).map((read) => read.readerId)
        }));
        const writer = tally.get(entry.userId);
        if (writer) writer.smuggled = entry.voided ? 0 : words.reduce((sum, one) => sum + (one.absent ? 0 : (reads.length - one.caughtBy.length) * SNEAK.smuggledEach), 0);
        return { userId: entry.userId, words, reads, voided: Boolean(entry.voided) };
    });
    for (const player of tally.values()) player.score = player.smuggled + player.caught + player.bonus;
    return { players: [...tally.values()], pieces };
}

/**
 * The room's table: by score, then by what was smuggled, then by name.
 * Players with the same score share a place.
 * @param {{ players: SneakPlayer[] }} score
 * @param {{ userId: string, name: string }[]} names
 * @param {string | null} [me]
 */
export function sneakTable(score, names, me = null) {
    const byPlayer = new Map(names.map((name) => [name.userId, name.name]));
    const sorted = [...score.players].sort(
        (a, b) => b.score - a.score || b.smuggled - a.smuggled || b.caught - a.caught || (byPlayer.get(a.userId) ?? '').localeCompare(byPlayer.get(b.userId) ?? '')
    );
    /** @type {import('./types.js').SneakRow[]} */
    const rows = [];
    sorted.forEach((player, i) => {
        const above = rows[i - 1];
        rows.push({
            userId: player.userId,
            name: byPlayer.get(player.userId) ?? '·',
            mine: player.userId === me,
            // A tie shares the place of the player it ties with.
            rank: above && above.score === player.score ? above.rank : i + 1,
            smuggled: player.smuggled,
            caught: player.caught,
            bonus: player.bonus,
            score: player.score
        });
    });
    return rows;
}
