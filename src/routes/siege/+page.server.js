// /siege — the Siege's door: lists any rooms the member is already in (so
// codes are never lost and rooms can be re-entered or left), lets them start
// a new room, or join one by code or pasted link.
import { listMemberRooms } from '#lib/server/siege.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    if (!locals.user) return { ...base, rooms: [] };
    try {
        const rooms = await listMemberRooms(locals.db, locals.user.id);
        return { ...base, rooms };
    } catch (error) {
        console.error('[siege] list rooms failed:', error instanceof Error ? error.message : error);
        return { ...base, rooms: [] };
    }
}
