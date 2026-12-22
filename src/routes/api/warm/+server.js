// POST /api/warm — the night's warming of the day, asked for by the Worker's
// clock alone (scripts/with-scheduled.mjs; src/lib/server/warm.js): a few
// minutes after midnight in Mexico City Gulliver writes the new day's pages,
// and then the cleaning runs. A request that came in from the world is
// answered as if there were no road here. There is nothing to ask for by
// hand: a day not yet written is written by whoever asks for its page.
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { gulliver } from '#lib/server/budget.js';
import { answerTheNight } from '#lib/server/warm.js';

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const answer = await answerTheNight({ request: event.request, db: event.locals.db, ai: gulliver(event.locals, env.AI, env), assets: env.ASSETS, env });
    if (answer.status !== 200) console.warn('[warm] a call came in from the world: not answered');
    return json(answer.body, { status: answer.status });
}
