// /sneakle/[code] — a room. Open to signed-in members and anonymous guests.
// Anyone not in the room yet learns only enough to decide to join, and that
// look counts as a try against their account or daily address hash.
import { clientIp, dailyIpHash, readGuestId } from '#lib/server/guest.js';
import { DuelError, duelDay } from '#lib/server/oulipo-duel.js';
import { readSneak } from '#lib/server/sneak.js';
import { normalizeCode } from '#lib/oulipo/sneak-rules.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, params, request }) {
    const base = { locale: locals.locale, signedIn: Boolean(locals.user), code: normalizeCode(params.code) };
    const nothing = { ...base, view: /** @type {import('#lib/oulipo/types.js').SneakView | null} */ (null), preview: null, error: '' };
    const activeId = locals.user ? locals.user.id : readGuestId(cookies);
    try {
        const missKey = locals.user ? null : await dailyIpHash(clientIp(request), duelDay(), 'sneak-miss');
        const seen = await readSneak(locals.db, activeId, params.code, duelDay(), { missKey });
        if (!seen) return nothing;
        return { ...base, view: seen.view, preview: seen.preview, error: '' };
    } catch (error) {
        if (error instanceof DuelError && error.code === 'too_many_attempts') return { ...nothing, error: 'siege.too_many_attempts' };
        console.error('[sneak] page failed:', error instanceof Error ? error.message : error);
        return { ...nothing, error: 'duel.error' };
    }
}
