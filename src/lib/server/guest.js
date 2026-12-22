// src/lib/server/guest.js
// Anonymous play: one HttpOnly random UUID cookie (7 days, Lax) so a visitor
// can play every game without signing in, keep what they did on reload, and
// carry it straight into an account if they sign up afterwards.
//
// What bounds a guest is their address, not their cookie: clearing the cookie
// would hand them a new identity. So the daily limits hash the client IP with
// the day, and a raw IP address is never stored.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */

import { SIEGE } from '#lib/oulipo/siege-rules.js';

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

/**
 * One-way daily salted SHA-256 hex digest of an IP address. `scope` keeps the
 * games' counters apart, and since each is salted with its own name, no two
 * can be matched up to follow one address from game to game.
 * @param {string} ip
 * @param {string} day
 * @param {string} [scope]
 * @returns {Promise<string>}
 */
export async function dailyIpHash(ip, day, scope = 'smuggle') {
    const data = new TextEncoder().encode(`${scope}:${day}:${ip}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Count one more use by an anonymous player's address for the day, and say
 * whether the day's limit is now passed. Kept in a table whose name dates
 * from when only Smuggle could be played without an account: every game's
 * counters live in it, told apart by the digest's scope.
 * @param {Db} db
 * @param {string} key The day's digest of the address, for this counter
 * @param {string} day
 * @param {number} limit
 * @returns {Promise<boolean>} true once the limit is passed
 */
export async function overAddressLimit(db, key, day, limit) {
    // Read what this ask made of the count, where the count stands: asks that arrive together are
    // each judged by their own, and neither for the other's.
    const { results } = await db
        .prepare(
            `INSERT INTO smuggle_guest_limits (ip_hash, limit_date, hits) VALUES (?, ?, 1)
             ON CONFLICT(ip_hash, limit_date) DO UPDATE SET hits = hits + 1
             RETURNING hits`
        )
        .bind(key, day)
        .all();
    return Number(results?.[0]?.hits ?? 0) > limit;
}

const GUEST_WORD = { en: 'Guest', es: 'Invitado', fr: 'Invité' };
const TAG_LENGTH = 4;

/**
 * What a room calls a player who has no account: a fixed word, and four
 * signs of the room-code alphabet taken from their guest id. So the label is
 * the same every time, and is never anything they typed. null for a member,
 * who goes by the name they chose.
 * @param {string} userId
 * @param {Lang} locale
 * @returns {string | null}
 */
export function guestLabel(userId, locale) {
    if (!isAnonymousId(userId)) return null;
    let n = parseInt(userId.slice(ANON_PREFIX.length).replace(/-/g, '').slice(0, 8), 16);
    let tag = '';
    for (let i = 0; i < TAG_LENGTH; i++) {
        tag += SIEGE.codeAlphabet[n % SIEGE.codeAlphabet.length];
        n = Math.floor(n / SIEGE.codeAlphabet.length);
    }
    return `${GUEST_WORD[locale] ?? GUEST_WORD.en} ${tag}`;
}
