// POST /api/duel/prepare — ready a round for a member or anonymous guest:
// reuse the one they are writing, or make a fresh one with its own hidden
// piece. Answers with the prompt, that the piece is ready, and the round's id;
// never with the piece itself.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { duelDay, prepareDuel } from '#lib/server/oulipo-duel.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const day = duelDay();
    const player = resolvePlayer(event);
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const addressKey = await player.addressKey(day, 'duel');
        return json(await prepareDuel(event.locals.db, ai, player.userId, event.locals.locale, day, { addressKey }));
    } catch (error) {
        return fail(error, 'duel prepare', ai);
    }
}
