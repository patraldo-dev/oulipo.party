// src/routes/api/clock/drop
// POST /api/clock/drop { game, … } — take the clock off the player's round
// of that game before it runs out. The round goes on with the rules of the
// game as ever. Asking of a round that has no clock is nothing.
import { json } from '@sveltejs/kit';
import { dropClock } from '#lib/server/clock.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';
import { askedRound } from '../_clock.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_game' }, { status: 400 });
    const player = resolvePlayer(event);
    try {
        const round = await askedRound(event, player.userId, /** @type {Record<string, unknown>} */ (body));
        if (round) await dropClock(event.locals.db, round);
        return json({ clock: null, serverNow: Date.now() });
    } catch (error) {
        return fail(error, 'clock');
    }
}
