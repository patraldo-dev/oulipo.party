// GET /api/ruleta/board — today's board of Ruleta for the visitor's language:
// the day's rounds alone, the medal first and then the turns to spare, ties
// kept as ties.
import { json } from '@sveltejs/kit';
import { getRuletaBoard, ruletaDay } from '#lib/server/ruleta.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals }) {
    try {
        return json({ board: await getRuletaBoard(locals.db, locals.locale, ruletaDay(), { userId: locals.user?.id ?? null }) });
    } catch (error) {
        return fail(error, 'ruleta board');
    }
}
