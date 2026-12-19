// /miroir/sala/[code] — a room of Miroir. Open to signed-in members and
// anonymous guests. Anyone not in the room yet learns only enough to decide
// to join, and that look counts as a try against their account or daily
// address hash. Nothing is asked of a model here: a round is carried on by
// the page's first ask.
import { readGuestId, clientIp, dailyIpHash } from '#lib/server/guest.js';
import { miroirDay } from '#lib/server/miroir.js';
import { DuelError } from '#lib/server/oulipo-duel.js';
import { readRoom } from '#lib/server/miroir-room.js';
import { normalizeCode } from '#lib/oulipo/sneak-rules.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, params, request }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user), code: normalizeCode(params.code) };
    const nothing = {
        ...base,
        view: /** @type {import('#lib/oulipo/types.js').MiroirRoomView | null} */ (null),
        preview: null,
        error: ''
    };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    try {
        const missKey = locals.user ? null : await dailyIpHash(clientIp(request), miroirDay(), 'miroir-room-miss');
        const seen = await readRoom(locals.db, activeId, params.code, miroirDay(), { missKey });
        if (!seen) return nothing;
        return { ...base, view: seen.view, preview: seen.preview, error: '' };
    } catch (error) {
        if (error instanceof DuelError && error.code === 'too_many_attempts') return { ...nothing, error: 'siege.too_many_attempts' };
        console.error('[miroir room] page failed:', error instanceof Error ? error.message : error);
        return { ...nothing, error: 'duel.error' };
    }
}
