// /miroir/sala — the door of Miroir's rooms. Open to signed-in members and
// anonymous guests alike. Lists any rooms of this game the player already
// belongs to; from there they start one, or join one by code. A room's
// rounds are not the day's poems: nothing here reads or writes them.
import { readGuestId } from '#lib/server/guest.js';
import { miroirDay } from '#lib/server/miroir.js';
import { listRooms } from '#lib/server/miroir-room.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    /** @type {import('#lib/oulipo/types.js').MiroirRoomRow[]} */
    let rooms = [];
    try {
        if (activeId) rooms = await listRooms(locals.db, activeId, miroirDay());
    } catch (error) {
        console.error('[miroir room] list rooms failed:', error instanceof Error ? error.message : error);
    }
    return { ...base, rooms };
}
