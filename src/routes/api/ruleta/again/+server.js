// POST /api/ruleta/again — open another round of Ruleta for a player whose
// day's round is over. It is told by its number in the day; its phrase is
// another of the day's, written when first asked for, and it is never one of
// the kinds the model that thinks writes, so that nobody waits minutes by
// day. Kept, and scoring nothing. Works for signed-in members and anonymous
// guests alike.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { ensureRuletaDay, openRuletaRound, prepareRuletaReplay, ruletaDay } from '#lib/server/ruleta.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const day = ruletaDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const next = await prepareRuletaReplay(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            anonymousIpHash: await player.addressKey(day, 'ruleta-again')
        });
        const dayRow = await ensureRuletaDay(event.locals.db, ai, day, event.locals.locale, next.replay, env.ASSETS);
        const round = await openRuletaRound(event.locals.db, {
            userId: player.userId,
            locale: event.locals.locale,
            day,
            replay: next.replay,
            dayRow
        });
        return json({ round, day });
    } catch (error) {
        return fail(error, 'ruleta again', ai);
    }
}
