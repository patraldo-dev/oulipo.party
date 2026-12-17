// src/routes/api/clock/_clock.js
// What the clock's endpoints are asked: which game, and which round of it.
// Each game says which round it means by its own key, so a clock is never
// another round's, and a page cannot choose it.
import { CLOCK_GAMES } from '#lib/oulipo/clock-rules.js';
import { VANISH } from '#lib/oulipo/vanish-rules.js';
import { getToday } from '#lib/server/day.js';
import { duelClockRound } from '#lib/server/oulipo-duel.js';
import { siegeClockRound } from '#lib/server/siege.js';
import { sneakClockRound } from '#lib/server/sneak.js';
import { smuggleClockKey, smuggleReplayClockRound } from '#lib/server/smuggle.js';
import { snowballClockRound } from '#lib/server/snowball.js';
import { vanishClockKey, vanishReplayClockRound } from '#lib/server/vanish.js';

/**
 * The player's round of a game that a clock is asked for.
 * Null when the game is not one that has a clock, or when there is no round
 * to put under one: a step that is not one of Vanish's, a ball of Snowball
 * that is not one to roll now, a Duel with nothing
 * under way, a room that has no round today, a Sneakle reading before its
 * round is open for it, a page of Smuggle played again that is not open.
 * @template {{ locals: App.Locals }} E
 * @param {E} event
 * @param {string} userId
 * @param {{ game?: unknown, code?: unknown, step?: unknown } | null} input
 * @returns {Promise<{ userId: string, game: string, roundKey: string } | null>}
 */
export async function askedRound(event, userId, input) {
    const game = typeof input?.game === 'string' ? input.game : '';
    if (!CLOCK_GAMES.includes(game)) return null;
    const day = getToday();
    const locale = event.locals.locale;
    /** @type {string | null} */
    let roundKey = null;
    if (game === 'smuggle') {
        // A page played again is told by its number, as Vanish's step is; the day's page by none.
        const replay = Number(input?.step);
        roundKey =
            Number.isInteger(replay) && replay >= 2 ? await smuggleReplayClockRound(event.locals.db, userId, day, locale, replay) : smuggleClockKey(day, locale);
    }
    else if (game === 'vanish') {
        const step = Number(input?.step);
        if (Number.isInteger(step) && step >= 1 && step <= VANISH.steps) roundKey = vanishClockKey(day, locale, step);
        // A pass played again is told by its steps counted past the day's three: the page sends (pass − 1) × 3 + step.
        else if (Number.isInteger(step) && step > VANISH.steps) {
            roundKey = await vanishReplayClockRound(event.locals.db, userId, day, locale, Math.floor((step - 1) / VANISH.steps) + 1, ((step - 1) % VANISH.steps) + 1);
        }
    } else if (game === 'snowball') {
        // A ball is told by its form, in `code`, and by its number in the day: the day's by 1, another by its own.
        roundKey = await snowballClockRound(event.locals.db, userId, day, locale, input?.code, Number(input?.step) || 1);
    } else if (game === 'duel') roundKey = await duelClockRound(event.locals.db, userId, day);
    else if (game === 'siege') roundKey = await siegeClockRound(event.locals.db, userId, input?.code, day);
    else if (game === 'sneak') roundKey = await sneakClockRound(event.locals.db, userId, input?.code, day);
    else roundKey = await sneakClockRound(event.locals.db, userId, input?.code, day, 'read');
    return roundKey ? { userId, game, roundKey } : null;
}
