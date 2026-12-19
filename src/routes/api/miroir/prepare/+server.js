// POST /api/miroir/prepare { mirror } — the day's pool of a mirror in the
// visitor's language: read if it is written (the night's warming writes it),
// or written now, once, by whoever asks first. It comes in the order it is
// shown in and nothing else: Gulliver's poem is the first six lines as they
// were kept, and is not seen before the player's is sent. A letter left out
// takes the model that thinks a minute, so the page waits for this one.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { ensureMiroirPool, miroirDay, poolView } from '#lib/server/miroir.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_mirror' }, { status: 400 });

    const day = miroirDay();
    const ai = gulliver(event.locals, env.AI, env);
    try {
        const row = await ensureMiroirPool(event.locals.db, ai, day, event.locals.locale, String(/** @type {Record<string, unknown>} */ (body).mirror ?? ''), env.ASSETS);
        return json({ pool: poolView(row), day });
    } catch (error) {
        return fail(error, 'miroir prepare', ai);
    }
}
