// POST /api/smuggle/again — open another page for a player who has handed
// in the day's: written for them alone, with five words of its own, kept and
// scoring nothing. Answers as /api/smuggle/prepare does — the opening line
// and the five words, never the piece — with the page's number. Works for
// signed-in members and anonymous guests; a page left open is returned as it
// stands, so nothing is written twice.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { prepareReplay, smuggleDay } from '#lib/server/smuggle.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const day = smuggleDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const addressKey = await player.addressKey(day, 'smuggle-again');
        return json(await prepareReplay(event.locals.db, ai, { userId: player.userId, locale: event.locals.locale, day, anonymousIpHash: addressKey }));
    } catch (error) {
        return fail(error, 'smuggle again', ai);
    }
}
