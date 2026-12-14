// src/routes/api/clock
// GET  /api/clock?game=smuggle            — the clock open for the player's
//                                          round of that game, if any.
// POST /api/clock { game, minutes, … }    — put the round under the clock.
// A round keeps the clock it has: asked of it again — a page that came back,
// a second tab — the answer is the clock that is open, wherever it stands,
// with the server's own now for the page to count to.
// For members and guests alike.
import { json } from '@sveltejs/kit';
import { clockView, openClock, readClock } from '#lib/server/clock.js';
import { rejectCrossOrigin, resolvePlayer } from '../_player.js';
import { fail, readJson } from '../_respond.js';
import { askedRound } from './_clock.js';

/** @type {import('./$types').RequestHandler} */
export async function GET(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const player = resolvePlayer(event);
    try {
        const query = event.url.searchParams;
        const round = await askedRound(event, player.userId, {
            game: query.get('game'),
            code: query.get('code') ?? undefined,
            step: query.get('step') ?? undefined
        });
        const clock = round ? await readClock(event.locals.db, round) : null;
        return json(clockView(clock, Date.now()));
    } catch (error) {
        return fail(error, 'clock');
    }
}

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_game' }, { status: 400 });
    const player = resolvePlayer(event);
    try {
        const input = /** @type {Record<string, unknown>} */ (body);
        const round = await askedRound(event, player.userId, input);
        if (!round) return json({ error: 'no_round' }, { status: 404 });
        const clock = await openClock(event.locals.db, { ...round, minutes: input.minutes });
        return json(clockView(clock, Date.now()));
    } catch (error) {
        return fail(error, 'clock');
    }
}
