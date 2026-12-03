// src/lib/server/guest.js
// Anonymous guest identity for Smuggle: one HttpOnly random UUID cookie
// (7 days, Lax) so a visitor can play a full round without signing in, keep
// their reveal on reload, and carry it straight into an account if they sign
// up afterwards. Also hashes the client IP with the day for daily rate limits
// so raw IP addresses are never stored for guest plays.

export const GUEST_COOKIE = 'oulipo_guest';
export const ANON_PREFIX = 'anon:';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

/** @param {string} userId */
export const isAnonymousId = (userId) => userId.startsWith(ANON_PREFIX);

/**
 * Read a valid anonymous guest id from cookies, or null if absent/malformed.
 * @param {import('@sveltejs/kit').Cookies} cookies
 * @returns {string | null}
 */
export function readGuestId(cookies) {
    const raw = cookies.get(GUEST_COOKIE)?.trim();
    if (!raw || !UUID_RE.test(raw)) return null;
    return `${ANON_PREFIX}${raw.toLowerCase()}`;
}

/**
 * Return the visitor's anonymous guest id, minting and setting the HttpOnly
 * cookie if none exists yet.
 * @param {import('@sveltejs/kit').Cookies} cookies
 * @param {boolean} secure
 * @returns {string}
 */
export function ensureGuestId(cookies, secure) {
    const existing = readGuestId(cookies);
    if (existing) return existing;
    const id = crypto.randomUUID();
    cookies.set(GUEST_COOKIE, id, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure,
        maxAge: GUEST_MAX_AGE
    });
    return `${ANON_PREFIX}${id}`;
}

/** @param {import('@sveltejs/kit').Cookies} cookies */
export function clearGuestCookie(cookies) {
    cookies.delete(GUEST_COOKIE, { path: '/' });
}

/** Extract the best client IP header Cloudflare sets. @param {Request} request */
export function clientIp(request) {
    const cf = request.headers.get('cf-connecting-ip')?.trim();
    if (cf) return cf;
    const fwd = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    return fwd || 'local';
}

/** One-way daily salted SHA-256 hex digest of an IP address. @param {string} ip @param {string} day */
export async function dailyIpHash(ip, day) {
    const data = new TextEncoder().encode(`smuggle:${day}:${ip}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
