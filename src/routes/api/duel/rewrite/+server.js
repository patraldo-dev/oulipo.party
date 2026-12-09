// POST /api/duel/rewrite — produce (or return) Sappho's rewrite of her piece
// without the sent words. May take a minute: up to four passes. Works for
// signed-in members and anonymous guests who own the round.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { readGuestId } from '#lib/server/guest.js';
import { duelDay, rewriteDuel } from '#lib/server/oulipo-duel.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'no_round' }, { status: 404 });
    const body = (await readJson(request)) ?? {};
    const roundId = typeof body.roundId === 'string' && body.roundId ? body.roundId : null;
    const ai = gulliver(locals, env.AI, env);
    try {
        const view = await rewriteDuel(locals.db, ai, { userId, day: duelDay(), roundId });
        return json(view);
    } catch (error) {
        return fail(error, 'duel rewrite', ai);
    }
}
