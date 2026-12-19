// POST /api/report — send a report to the person who runs the site: a message
// of a room's chat or a player of a room (whoever is in the room may), or
// anything else with a note (anyone may). Nothing is kept of it but the day's
// counts, and every refusal is one short answer.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { takeReport } from '#lib/server/report.js';
import { rejectCrossOrigin, resolvePlayer } from '../_player.js';
import { fail, readJson } from '../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;
    const body = await readJson(event.request);
    if (!body || typeof body !== 'object') return json({ error: 'bad_report' }, { status: 400 });
    try {
        return json(await takeReport(event.locals.db, env, { player: resolvePlayer(event), body }));
    } catch (error) {
        return fail(error, 'report');
    }
}
