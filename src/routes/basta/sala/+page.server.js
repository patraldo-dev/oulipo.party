// /basta/sala — the door of Basta's rooms. Open to signed-in members and
// anonymous guests alike. Lists any rooms of this game the player already
// belongs to; from there they start one, or join one by code. A room's
// rounds are not the round of the day: nothing here reads or writes it.
import { readGuestId } from '#lib/server/guest.js';
import { bastaDay } from '#lib/server/basta.js';
import { listRooms } from '#lib/server/basta-room.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    /** @type {import('#lib/oulipo/types.js').BastaRoomRow[]} */
    let rooms = [];
    try {
        if (activeId) rooms = await listRooms(locals.db, activeId, bastaDay());
    } catch (error) {
        console.error('[basta room] list rooms failed:', error instanceof Error ? error.message : error);
    }
    return { ...base, rooms };
}
