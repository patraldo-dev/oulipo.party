// src/routes/api/_player.js
// Shared identity & origin guard for game API endpoints that accept both
// signed-in members and anonymous visitors (keyed by the HttpOnly oulipo_guest
// cookie, bounded by a daily salted hash of their address).
import { json } from '@sveltejs/kit';
import { clientIp, dailyIpHash, ensureGuestId } from '#lib/server/guest.js';

/**
 * Reject cross-site POSTs so third-party pages cannot spend AI calls through
 * an anonymous visitor's browser. Returns a 403 Response when refused, or null.
 * @param {Request} request
 * @param {URL} url
 */
export function rejectCrossOrigin(request, url) {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) {
        return json({ error: 'forbidden' }, { status: 403 });
    }
    return null;
}

/**
 * Resolve who is playing on a mutating game endpoint: the signed-in member,
 * or an anonymous guest (minting the HttpOnly cookie if absent).
 * @param {{ locals: App.Locals, cookies: import('@sveltejs/kit').Cookies, request: Request, url: URL }} event
 */
export function resolvePlayer({ locals, cookies, request, url }) {
    if (locals.user) {
        return {
            userId: locals.user.id,
            anonymous: false,
            /** @param {string} _day @param {string} _scope @returns {Promise<string | null>} */
            addressKey: async (_day, _scope) => null
        };
    }
    const userId = ensureGuestId(cookies, url.protocol === 'https:');
    const ip = clientIp(request);
    return {
        userId,
        anonymous: true,
        /** @param {string} day @param {string} scope @returns {Promise<string | null>} */
        addressKey: (day, scope) => dailyIpHash(ip, day, scope)
    };
}
