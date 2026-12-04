// /siege — the Siege's door: open to signed-in members and anonymous guests
// alike. Lists any rooms this player already belongs to, lets them start a new
// room, or join one by code or pasted link.
import { readGuestId } from '#lib/server/guest.js';
import { listMemberRooms } from '#lib/server/siege.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    if (!activeId) return { ...base, rooms: [] };
    try {
        const rooms = await listMemberRooms(locals.db, activeId);
        return { ...base, rooms };
    } catch (error) {
        console.error('[siege] list rooms failed:', error instanceof Error ? error.message : error);
        return { ...base, rooms: [] };
    }
}
