// /ruleta/sala — the door of Ruleta's rooms. Open to signed-in members and
// anonymous guests alike. Lists any rooms of this game the player already
// belongs to; from there they start one, or join one by code. A room's
// phrases are the rooms' own: nothing here reads or writes the day's.
import { readGuestId } from '#lib/server/guest.js';
import { ruletaDay } from '#lib/server/ruleta.js';
import { listRooms } from '#lib/server/ruleta-room.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    /** @type {import('#lib/oulipo/types.js').RuletaRoomRow[]} */
    let rooms = [];
    try {
        if (activeId) rooms = await listRooms(locals.db, activeId, ruletaDay());
    } catch (error) {
        console.error('[ruleta room] list rooms failed:', error instanceof Error ? error.message : error);
    }
    return { ...base, rooms };
}
