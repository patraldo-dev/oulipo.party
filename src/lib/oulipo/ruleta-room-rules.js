// src/lib/oulipo/ruleta-room-rules.js
// Pure, isomorphic rules for Ruleta in a room: the same wheel and the same
// hidden phrase, played in turn. A round is one phrase Gulliver wrote under a
// secret restriction. Whoever is in the room spins the wheel one after another,
// in the order they entered it; the slice the wheel gives says which letter
// may be asked for, and every place that letter has in the phrase comes to
// light, worth the slice's value a place. A letter found keeps the turn; a
// letter asked for in vain passes it — and under double or nothing takes back
// everything the player had earned in the round. Saying the phrase ends the
// round with a bonus for whoever said it, naming the secret restriction with a
// greater one; a wrong naming passes the turn. A turn passes by itself when
// its time is spent. A move by a player's hand that passes the turn — a
// letter in vain, a phrase or a rule that was not it — stands first as a
// verdict the whole table reads: the next turn's time begins only once that
// pause is over, and nothing moves while it stands. The points are counted
// from a round's moves whenever they are read. Checked entirely in code;
// nothing here asks a model.
/** @typedef {import('./types.js').Lang} Lang */
/** @typedef {import('./types.js').Row} Row */

import { lettersOf } from './miroir-rules.js';
import { letterAllowed, masked, phraseWords, saidPhrase, sliceAt, slicePlayable } from './ruleta-rules.js';

export const ROOM = Object.freeze({
    /** The players with the room open that a round needs to open. (The room holds SNEAK.maxPlayers.) */
    minPlayers: 2,
    /** The rounds a room may open in a day: each may ask Gulliver for a phrase. */
    roundsPerDay: 12,
    /** What saying the phrase is worth to whoever says it — or completes it, letter by letter. */
    phraseBonus: 100,
    /** What naming the secret restriction is worth. */
    ruleBonus: 250,
    /** What a place of a letter is worth under each slice. Double or nothing gives the double, and takes back all on a letter that is not there. */
    values: Object.freeze({ vowel: 10, consonant: 10, common: 20, oulipo: 30, noe: 20, free: 10, double: 20, hint: 0 }),
    /** How long a turn may wait before it passes by itself. Two minutes since 2027-01-01, for it was one: on a telephone, typing a guess — a phrase of six to ten words, or a rule chosen in two lists — did not fit in it, and on 2027-01-01 the turn passed under the player's thumbs twice while they typed. */
    turnSeconds: 120,
    /** How long a move by a player's hand that passes the turn — a letter asked for in vain, a phrase or a rule that was not it — stands as read by the whole table before the next turn's minute begins. */
    verdictMs: 5000,
    /** How long the page waits for the room to answer one of its calls before it lets go, says so and asks again (src/lib/api.js: post). A request that hung on the road held the page’s one busy flag for ever: on 2027-01-01 a player’s guess on a telephone never came, the buttons stood dead and no word was said while the turn ran out. Less than goneSeconds, that a page is never counted away for a road that says nothing. */
    callMs: 12000,
    /** How long the page waits for the opening of a round, the one call that may honestly take long: Gulliver has a phrase to write, and another page’s write may be waited for — the server’s own patience (once.js), 45 s. */
    openCallMs: 45000,
    /** How much of a phrase said is kept on the trail, for the table to read what was said. */
    saidChars: 80,
    /** How long a player's page must have been quiet for their turn to pass at once: a page that is open asks at least every half a minute. */
    goneSeconds: 40,
    /** How recently a page must have asked for its player to count as at the table, when a round is to be opened. */
    hereSeconds: 60,
    /** How often a page asks after the room while a round is under way, and otherwise. */
    pollMs: 3000,
    quietPollMs: 8000,
    /** The moves of a round's trail a page shows. */
    trailSize: 14
});

/** How a round ends: the secret named, the phrase said, the phrase completed by its letters, or the round closed by whoever runs the room. */
export const HOW = Object.freeze({ rule: 'rule', phrase: 'phrase', complete: 'complete', closed: 'closed' });

/** What an ending is worth to whoever ended it; nothing when the round was closed. @param {unknown} how */
export const bonusOf = (how) => (how === HOW.rule ? ROOM.ruleBonus : how === HOW.phrase || how === HOW.complete ? ROOM.phraseBonus : 0);

/** What a place of a letter is worth under a slice. @param {string} slice */
export const valueOf = (slice) => ROOM.values[/** @type {keyof typeof ROOM.values} */ (slice)] ?? 0;

/**
 * What asking for a letter is worth under a slice: its places in the phrase
 * at the slice's value, and nothing when the phrase has none.
 * @param {string} phrase
 * @param {string} letter
 * @param {string} slice
 */
export function pointsForLetter(phrase, letter, slice) {
    return [...lettersOf(phrase)].filter((one) => one === letter).length * valueOf(slice);
}

/** Is the phrase whole: every letter of it asked for. @param {string} phrase @param {string[]} asked */
export const isComplete = (phrase, asked) => masked(phrase, asked).every((word) => !word.includes('_'));

/**
 * The slice the wheel gives for a byte, when it can be played: never one
 * whose every letter was asked for already, nor the hint to one who took it,
 * nor one with no letter of the phrase left to find — none of them could be
 * played for anything, and the turn would stand still. Empty when the byte's
 * slice is spent, and the wheel is asked again.
 * @param {number} byte
 * @param {string[]} asked
 * @param {string} locale
 * @param {string} phrase
 * @param {boolean} [hinted]
 * @returns {string}
 */
export function sliceFor(byte, asked, locale, phrase, hinted = false) {
    const drawn = sliceAt(byte).id;
    return slicePlayable(drawn, asked, locale, phrase, hinted) ? drawn : '';
}

/** May this letter be asked for now: one the slice allows and nobody has asked for. @param {string} slice @param {string} letter @param {string} locale @param {string[]} asked */
export const letterOpen = (slice, letter, locale, asked) => letterAllowed(slice, letter, locale) && !asked.includes(letter);

/** Is what was said the phrase, as the daily reads it: accents and case gone. @param {unknown} said @param {string} phrase */
export const saidRight = (said, phrase) => typeof said === 'string' && phraseWords(said).length > 0 && saidPhrase(said) === saidPhrase(phrase);

/**
 * The points of a round, counted from its moves whenever they are read: a
 * letter's places at its slice's value; nothing at all left to whoever asked
 * for a letter in vain under double or nothing; and the bonus of an ending to
 * whoever ended it.
 * @param {Row[]} moves
 * @returns {Map<string, number>}
 */
export function scoresOf(moves) {
    /** @type {Map<string, number>} */
    const points = new Map();
    for (const move of moves) {
        const who = String(move.user_id);
        if (move.type === 'letter') {
            if (String(move.slice) === 'double' && !move.found) points.set(who, 0);
            else points.set(who, (points.get(who) ?? 0) + Number(move.points || 0));
        } else if (move.type === 'end') {
            const bonus = bonusOf(move.why);
            if (bonus) points.set(who, (points.get(who) ?? 0) + bonus);
        }
    }
    return points;
}

/** The first to play a round: the room's own order, a seat on for each round, so that nobody always begins. @param {number} roundNo @param {number} seats */
export const starterOf = (roundNo, seats) => (seats > 0 ? (Math.max(1, Math.floor(roundNo)) - 1) % seats : 0);

/** The player after one in a list, around to the first; the first when the one is in no list, and the same one when they are alone. @param {string[]} order @param {string} userId */
export const after = (order, userId) => (order.length ? order[(order.indexOf(userId) + 1) % order.length] : userId);

/**
 * A moment as the database keeps it (`datetime('now')`) or as a page does, in
 * milliseconds; null when there was none.
 * @param {unknown} when
 * @returns {number | null}
 */
export function momentOf(when) {
    if (when === null || when === undefined || when === '') return null;
    const text = String(when).trim();
    const at = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
    return Number.isFinite(at) ? at : null;
}

/** How many seconds ago a moment was; a very long time when there was none. @param {unknown} when @param {number} now */
export const secondsSince = (when, now) => {
    const at = momentOf(when);
    return at === null ? Number.MAX_SAFE_INTEGER : Math.max(0, (now - at) / 1000);
};

/** Has a turn waited past its time? @param {unknown} turnAt @param {number} now */
export const turnIsLate = (turnAt, now) => secondsSince(turnAt, now) >= ROOM.turnSeconds;

/** Has a player's page been quiet long enough for their turn to pass at once? @param {unknown} seenAt @param {number} now */
export const isGone = (seenAt, now) => secondsSince(seenAt, now) >= ROOM.goneSeconds;

/** The seconds a turn has left, for a page to count down. @param {unknown} turnAt @param {number} now */
export const secondsLeft = (turnAt, now) => Math.max(0, Math.ceil(ROOM.turnSeconds - secondsSince(turnAt, now)));

/** The moment the next turn begins after a move passed it: the verdict's pause from now. @param {number} now */
export const heldUntil = (now) => new Date(now + ROOM.verdictMs).toISOString();

/** Is a verdict standing: the turn it passed to has not begun, and nothing moves. @param {unknown} turnAt @param {number} now */
export const verdictStands = (turnAt, now) => (momentOf(turnAt) ?? 0) > now;

/** The seconds before a turn begins while a verdict stands; 0 once it has begun, and for every turn under way. @param {unknown} turnAt @param {number} now */
export const heldSeconds = (turnAt, now) => Math.max(0, Math.ceil(((momentOf(turnAt) ?? 0) - now) / 1000));

/** What of a phrase said is kept on the trail: its words as one line, and never more than the table need read. @param {unknown} said */
export function saidKept(said) {
    return typeof said === 'string' ? said.trim().replace(/\s+/g, ' ').slice(0, ROOM.saidChars) : '';
}

/**
 * Whether a turn must pass now: its time is spent, or its player's page has
 * been quiet long enough; a player no longer in the room loses it at once.
 * @param {{ member: boolean, seenAt: unknown, turnAt: unknown }} turn
 * @param {number} now
 */
export const turnIsSpent =
    ({ member, seenAt, turnAt }, now) =>
    !member || isGone(seenAt, now) || turnIsLate(turnAt, now);
