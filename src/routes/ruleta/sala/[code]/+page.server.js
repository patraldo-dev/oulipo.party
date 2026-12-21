// /ruleta/sala/[code] — a room of Ruleta. Open to signed-in members and
// anonymous guests. Anyone not in the room yet learns only enough to decide
// to join, and that look counts as a try against their account or daily
// address hash. Nothing is asked of a model here: a turn spent is passed by
// the page's first ask, and a round's phrase is written when one is opened.
import { readGuestId, clientIp, dailyIpHash } from '#lib/server/guest.js';
import { ruletaDay } from '#lib/server/ruleta.js';
import { DuelError } from '#lib/server/oulipo-duel.js';
import { readRoom } from '#lib/server/ruleta-room.js';
import { normalizeCode } from '#lib/oulipo/sneak-rules.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, params, request }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user), code: normalizeCode(params.code) };
    const nothing = {
        ...base,
        view: /** @type {import('#lib/oulipo/types.js').RuletaRoomView | null} */ (null),
        preview: null,
        error: ''
    };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    try {
        const missKey = locals.user ? null : await dailyIpHash(clientIp(request), ruletaDay(), 'ruleta-room-miss');
        const seen = await readRoom(locals.db, activeId, params.code, ruletaDay(), { missKey });
        if (!seen) return nothing;
        return { ...base, view: seen.view, preview: seen.preview, error: '' };
    } catch (error) {
        if (error instanceof DuelError && error.code === 'too_many_attempts') return { ...nothing, error: 'siege.too_many_attempts' };
        console.error('[ruleta room] page failed:', error instanceof Error ? error.message : error);
        return { ...nothing, error: 'duel.error' };
    }
}
