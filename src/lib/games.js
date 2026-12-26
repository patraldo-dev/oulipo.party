// src/lib/games.js
// The games of oulipo.party as the site names them: one standing order, the
// same on the page of games, in the menu a game's page opens and in the
// sitemap. Pure, so that the pages only lay them out, and so that the list can
// be tried on its own.
//
// Since 2026-12-23 the games are cards on their own page (/) and in a menu,
// and no longer a row of small cards across the top of every page: a card has
// the whole width to stand its name in, so the titles in the three languages
// fit.
//
// Since the afternoon of that day the page greets a return the same day as a
// return: the cookie of the day keeps the day alone (DAY_COOKIE, isBack).

/** @typedef {'smuggle' | 'sneak' | 'vanish' | 'duel' | 'siege' | 'basta' | 'snowball' | 'miroir' | 'ruleta' | 'customs'} Game */

/**
 * The games in one standing order, never changed: Smuggle, the Sneakle it is
 * practice for, Vanish, then the seven that came after — the last the Aduana,
 * the game of memory where a known text stands with five words changed. `title`, `tagline` and
 * `short` are keys of the dictionaries: the game's name, what it is, and the
 * same in a few words for a narrow place.
 * @type {readonly { id: Game, href: string, title: string, tagline: string, short: string }[]}
 */
export const GAMES = Object.freeze([
    { id: 'smuggle', href: '/smuggle', title: 'smuggle.title', tagline: 'smuggle.tagline', short: 'hub.smuggle_short' },
    { id: 'sneak', href: '/sneakle', title: 'hub.sneak_title', tagline: 'sneak.tagline', short: 'hub.sneak_short' },
    { id: 'vanish', href: '/vanish', title: 'hub.vanish_title', tagline: 'vanish.tagline', short: 'hub.vanish_short' },
    { id: 'duel', href: '/duel', title: 'duel.title', tagline: 'duel.tagline', short: 'hub.duel_short' },
    { id: 'siege', href: '/siege', title: 'hub.siege_title', tagline: 'siege.tagline', short: 'hub.siege_short' },
    { id: 'basta', href: '/basta', title: 'hub.basta_title', tagline: 'basta.tagline', short: 'hub.basta_short' },
    { id: 'snowball', href: '/snowball', title: 'hub.snowball_title', tagline: 'snowball.tagline', short: 'hub.snowball_short' },
    { id: 'miroir', href: '/miroir', title: 'hub.miroir_title', tagline: 'miroir.tagline', short: 'hub.miroir_short' },
    { id: 'ruleta', href: '/ruleta', title: 'hub.ruleta_title', tagline: 'ruleta.tagline', short: 'hub.ruleta_short' },
    { id: 'customs', href: '/customs', title: 'hub.customs_title', tagline: 'customs.tagline', short: 'hub.customs_short' }
]);

/** The games still being worked on: marked so, and playable. */
export const BETA = Object.freeze(new Set(/** @type {Game[]} */ (['duel', 'siege', 'basta', 'snowball', 'miroir', 'ruleta', 'customs'])));

/**
 * The cookie by which the page of games knows whoever opens it was already
 * here today. It holds the day alone, nothing else.
 */
export const DAY_COOKIE = 'oulipo_day';

/**
 * Whether the page of games greets a reader as one coming back: they opened
 * it already today, as the cookie of the day says. Another day, or nothing (a
 * first visit, a search engine), is greeted by the hour.
 * @param {string | undefined} seen The day the cookie holds
 * @param {string} today The day of the site, as the site counts its days
 */
export function isBack(seen, today) {
    return Boolean(seen) && seen === today;
}

/**
 * The part of the day a moment falls in, for the greeting of the page of
 * games on a first look at the day: the morning until noon, the afternoon
 * until seven, the evening after.
 * @param {Date} when
 * @param {string} [timeZone] Where the hour is read; the browser's own when not given.
 * @returns {'morning' | 'afternoon' | 'evening'}
 */
export function partOfDay(when, timeZone) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).format(when));
    if (hour < 12) return 'morning';
    if (hour < 19) return 'afternoon';
    return 'evening';
}

/**
 * A day as a card says it when nothing is going on in that game: the weekday,
 * short, then the day and the month, short ("Wed, Dec 23").
 * @param {string} iso The day, as the site counts its days
 * @param {string} locale
 */
export function dayLine(iso, locale) {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    try {
        return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
    } catch {
        return iso;
    }
}
