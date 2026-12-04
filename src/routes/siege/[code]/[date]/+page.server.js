// /siege/[code]/[date] — an earlier day of a room, read only, for its players
// (members or returning anonymous guests).
import { readGuestId } from '#lib/server/guest.js';
import { readEarlier } from '#lib/server/siege.js';
import { DuelError } from '#lib/server/oulipo-duel.js';
import { normalizeCode } from '#lib/oulipo/siege-rules.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, params }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user), code: normalizeCode(params.code), date: String(params.date ?? '') };
    const nothing = { ...base, view: /** @type {import('#lib/oulipo/types.js').SiegeView | null} */ (null) };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    if (!activeId) return nothing;
    try {
        return { ...base, view: await readEarlier(locals.db, activeId, params.code, params.date) };
    } catch (error) {
        if (error instanceof DuelError) return nothing;
        console.error('[siege] earlier page failed:', error instanceof Error ? error.message : error);
        return nothing;
    }
}
