// GET /api/vanish/board — today's Vanish standings for the visitor's language.
import { json } from '@sveltejs/kit';
import { getVanishBoard, vanishDay } from '#lib/server/vanish.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals }) {
    try {
        const board = await getVanishBoard(locals.db, locals.locale, vanishDay(), {
            userId: locals.user?.id ?? null
        });
        return json({ board });
    } catch (error) {
        return fail(error, 'vanish board');
    }
}
