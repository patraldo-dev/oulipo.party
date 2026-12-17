// GET /api/snowball/board?form=words — today's board of one form of Snowball
// for the visitor's language; without a form, the three of them. The day's
// balls alone are on it, farthest first, ties kept as ties.
import { json } from '@sveltejs/kit';
import { getSnowballBoard, getSnowballBoards, snowballDay } from '#lib/server/snowball.js';
import { fail } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals, url }) {
    const form = url.searchParams.get('form') ?? '';
    try {
        const who = { userId: locals.user?.id ?? null };
        if (form) return json({ board: await getSnowballBoard(locals.db, locals.locale, snowballDay(), { form, ...who }) });
        return json({ boards: await getSnowballBoards(locals.db, locals.locale, snowballDay(), who) });
    } catch (error) {
        return fail(error, 'snowball board');
    }
}
