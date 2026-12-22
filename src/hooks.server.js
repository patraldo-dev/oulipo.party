// src/hooks.server.js
// Every request: the database, the member's language, and who is signed in.
// The sign-in library's own endpoints under /api/auth are handed to it first.
import { building } from '$app/env';
import { redirect } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { createAuth } from '#lib/auth.js';
import { clearGuestCookie, readGuestId } from '#lib/server/guest.js';
import { claimAnonymousWork } from '#lib/server/guest-claim.js';

/** @type {readonly ('en' | 'es' | 'fr')[]} */
const LANGUAGES = ['en', 'es', 'fr'];

/** The hosts the staging environment answers on: for the people who test the
 *  site, never for a search index. */
const STAGING_HOSTS = new Set(['staging.oulipo.party', 'oulipo-party-staging.chef-tech.workers.dev']);

/** @type {import('@sveltejs/kit/hooks').Handle} */
export async function handle({ event, resolve }) {
    if (building) return resolve(event);

    if (!env.DB) throw new Error('The DB binding is missing: the Worker has no database.');

    event.locals.db = env.DB;

    // A link may name the language to arrive in (patrouch.ca sends people on
    // in the language they were reading). It becomes the remembered choice,
    // and the address loses it: left there, a reload would keep overriding
    // the chips.
    const named = event.url.searchParams.get('lang');
    if (named && LANGUAGES.includes(/** @type {'en' | 'es' | 'fr'} */ (named)) && !event.url.pathname.startsWith('/api/')) {
        // Not HttpOnly: the chips on every page change this cookie from script,
        // and a browser refuses to let script overwrite an HttpOnly one.
        event.cookies.set('preferredLanguage', named, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: false });
        const clean = new URL(event.url);
        clean.searchParams.delete('lang');
        redirect(302, `${clean.pathname}${clean.search}${clean.hash}`);
    }

    // The cookie first, then what the browser asks for, then English.
    const cookie = event.cookies.get('preferredLanguage');
    const accepted = event.request.headers.get('accept-language')?.toLowerCase().match(/^[a-z]{2}/)?.[0];
    event.locals.locale = /** @type {'en' | 'es' | 'fr'} */ (
        LANGUAGES.includes(/** @type {'en' | 'es' | 'fr'} */ (cookie))
            ? cookie
            : LANGUAGES.includes(/** @type {'en' | 'es' | 'fr'} */ (accepted))
              ? accepted
              : 'en'
    );

    const auth = createAuth(env);
    if (event.url.pathname === '/api/auth' || event.url.pathname.startsWith('/api/auth/')) {
        return svelteKitHandler({ event, resolve, auth, building });
    }

    try {
        const session = await auth.api.getSession({ headers: event.request.headers });
        event.locals.session = session?.session ?? null;
        event.locals.user = session
            ? {
                  id: session.user.id,
                  // A member who arrived before usernames were required may have none.

                  username: session.user.username || session.user.email.split('@')[0],
                  name: session.user.name,
                  email: session.user.email,
                  emailVerified: session.user.emailVerified,
                  showInScoreboard: session.user.showInScoreboard
              }
            : null;
    } catch (error) {
        console.error('[session] could not be read:', error instanceof Error ? error.message : error);
        event.locals.session = null;
        event.locals.user = null;
    }

    // When a visitor who played anonymously signs in or creates an account on
    // the same browser, carry their Smuggle, Duel, and Siege records onto the
    // account once, no matter which page they land back on.
    if (event.locals.user) {
        const guestId = readGuestId(event.cookies);
        if (guestId) {
            try {
                await claimAnonymousWork(event.locals.db, guestId, event.locals.user.id);
                clearGuestCookie(event.cookies);
            } catch (error) {
                console.error('[guest] claim failed:', error instanceof Error ? error.message : error);
            }
        }
    }

    // The page's language is the member's, from the first byte.
    const response = await resolve(event, {
        transformPageChunk: ({ html }) => html.replace('<html lang="en">', `<html lang="${event.locals.locale}">`)
    });
    // What every answer carries: a browser takes a file for what it says it is, tells no other
    // site more than the site's name of where a member came from, and lets nobody set the site
    // in a frame of their own. Static files carry the same from the `_headers` of the root.
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('X-Frame-Options', 'DENY');
    // A staging clone of the sign-in pages, crawlable under another name, is
    // exactly the shape a phishing classifier flags: staging is for the
    // people who test the site, never for a search index. (Static assets
    // bypass the Worker; this marks what the Worker serves — the pages.)
    if (STAGING_HOSTS.has(event.url.hostname)) {
        response.headers.set('X-Robots-Tag', 'noindex, nofollow');
        // Cloudflare's Web Analytics counter — the zone puts it into every HTML page it
        // may transform — is for production's figures alone: a page marked no-transform
        // is left as it is (2026-12-17).
        if ((response.headers.get('content-type') ?? '').startsWith('text/html')) {
            response.headers.set('Cache-Control', 'no-store, no-transform');
        }
    }
    return response;
}
