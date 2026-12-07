// /sneakle — Sneakle's door: open to signed-in members and anonymous guests
// alike. Lists any rooms this player already belongs to, lets them start a new
// room, join one by code or pasted link, and shows today's board.
import { readGuestId } from '#lib/server/guest.js';
import { duelDay } from '#lib/server/oulipo-duel.js';
import { getSneakBoard, listRooms } from '#lib/server/sneak.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    /** @type {import('#lib/oulipo/types.js').SneakRoomRow[]} */
    let rooms = [];
    try {
        if (activeId) rooms = await listRooms(locals.db, activeId);
    } catch (error) {
        console.error('[sneak] list rooms failed:', error instanceof Error ? error.message : error);
    }
    const board = await getSneakBoard(locals.db, locals.locale, duelDay(), { userId: locals.user?.id ?? null });
    return { ...base, rooms, board };
}
