// /miroir — pure-D1 load for Miroir (zero AI calls): the rooms of Miroir the
// player is in (for the door in the header), the day's pools that are
// already written, in the order they are shown; the player's poems of the day
// (member or anonymous guest); and, for each mirror whose poem is sent,
// Gulliver's poem, which is not sent before. A pool that is not written yet is
// asked for from the page (POST /api/miroir/prepare). The rooms of Miroir the
// player is in are read too, for the door in the header.
import { MIRRORS } from '#lib/oulipo/miroir-rules.js';
import { readGuestId } from '#lib/server/guest.js';
import { listRooms } from '#lib/server/miroir-room.js';
import { gulliversPoem, miroirDay, poolView, readMiroirEntries, readMiroirPools } from '#lib/server/miroir.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, url }) {
    const day = miroirDay();
    const locale = locals.locale;
    // A link may name the mirror to open on; without one, the page opens on the first, or on the one the browser remembers.
    const asked = url.searchParams.get('mirror') ?? '';
    const open = MIRRORS.some((one) => one.id === asked) ? asked : '';

    /** @type {Record<string, import('#lib/oulipo/types.js').MiroirPoolView>} */
    let pools = {};
    /** @type {import('#lib/oulipo/types.js').MiroirEntryView[]} */
    let entries = [];
    /** @type {Record<string, import('#lib/oulipo/types.js').MiroirPoemView>} */
    let gulliver = {};
    /** @type {import('#lib/oulipo/types.js').MiroirRoomRow[]} */
    let rooms = [];

    try {
        const rows = await readMiroirPools(locals.db, day, locale);
        for (const one of MIRRORS) {
            if (rows[one.id]) pools[one.id] = poolView(rows[one.id]);
        }
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) {
            entries = await readMiroirEntries(locals.db, activeId, day, locale);
            for (const one of entries) {
                if (rows[one.mirror]) gulliver[one.mirror] = gulliversPoem(rows[one.mirror]);
            }
            // The way back to a room at a touch: the rooms this player is in.
            rooms = await listRooms(locals.db, activeId, day);
        }
    } catch (error) {
        console.error('[miroir] load failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        open,
        pools,
        entries,
        gulliver,
        rooms
    };
}
