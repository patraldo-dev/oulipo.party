// POST /api/ruleta/prepare — the day's phrase in the visitor's language: read
// if it is written (the night's warming writes it), or written now, once, by
// whoever asks first — the same check of the code holding Gulliver's phrase,
// and a phrase written by hand when none of his may be the day's. A letter
// left out takes the model that thinks a minute, so the page waits for it.
// And the player's round of the day, opened if it is not. Works for
// signed-in members and anonymous guests alike.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { DAYS_OWN } from '#lib/oulipo/ruleta-rules.js';
import { ensureRuletaDay, openRuletaRound, ruletaDay } from '#lib/server/ruleta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const day = ruletaDay();
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const dayRow = await ensureRuletaDay(event.locals.db, ai, day, event.locals.locale, DAYS_OWN, env.ASSETS);
        const player = resolvePlayer(event);
        const round = await openRuletaRound(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            replay: DAYS_OWN,
            dayRow,
            anonymousIpHash: await player.addressKey(day, 'ruleta')
        });
        return json({ round, day });
    } catch (error) {
        return fail(error, 'ruleta prepare', ai);
    }
}
