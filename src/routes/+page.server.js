// / — the page of games (since 2026-12-23): the ten games as cards, each with
// what is going on in it today for whoever reads. Nothing is asked of a model
// here: the day is written by the clock, and the page only reads — save one
// cookie, which keeps the day alone, so that a return the same day is greeted
// as one (DAY_COOKIE and isBack in games.js). Each game's line is
// read apart from the rest, so that the page opens even if a game's table is
// not there yet.
import { LIVE_VARIANTS } from '#lib/oulipo/basta-rules.js';
import { DAY_COOKIE, isBack, partOfDay } from '#lib/games.js';
import { bastaDayStatus } from '#lib/server/basta.js';
import { readGuestId } from '#lib/server/guest.js';
import { miroirStatus } from '#lib/server/miroir.js';
import { ruletaStatus } from '#lib/server/ruleta.js';
import { duelDay, readDayDuel } from '#lib/server/oulipo-duel.js';
import { siegeStatus } from '#lib/server/siege.js';
import { sneakStatus } from '#lib/server/sneak.js';
import { snowballStatus } from '#lib/server/snowball.js';
import { vanishStatus } from '#lib/server/vanish.js';
import { readSmuggleEntry } from '#lib/server/smuggle.js';
import { customsStatus } from '#lib/server/customs.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, url }) {
    const day = duelDay();
    // A first look today is greeted by the hour, a return the same day as a return. The cookie holds the day alone, and is written again at every look.
    const back = isBack(cookies.get(DAY_COOKIE), day);
    cookies.set(DAY_COOKIE, day, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 2 });
    const base = {
        locale: locals.locale,
        today: day,
        back,
        // The greeting is written for the site's own hour; the browser sets it to its own once the page is its.
        part: partOfDay(new Date(), 'America/Mexico_City')
    };

    /** Whether the player handed in today's Smuggle. */
    let smuggleDone = false;
    /** @type {import('#lib/oulipo/types.js').DayDuel | null} */
    let duel = null;
    /** @type {{ open: number, waiting: number } | null} */
    let siege = null;
    /** @type {{ open: number, waiting: number } | null} */
    let sneak = null;
    /** @type {{ cleared: number, total: number } | null} */
    let vanish = null;
    /** How many of Basta’s variants were closed today, of how many are played. @type {{ played: number, total: number } | null} */
    let basta = null;
    /** The medals the player's Snowballs of the day earned, of the nine a day holds. @type {{ medals: number, total: number } | null} */
    let snowball = null;
    /** The mirrors whose day's poem the player sent in Miroir, of the three a day holds. @type {{ played: number, total: number } | null} */
    let miroir = null;
    /** The medal the player's day's round of Ruleta earned. @type {{ medal: 0 | 1 | 2 | 3 } | null} */
    let ruleta = null;
    /** How many of the five the player's inspection of the Aduana found. @type {{ found: number } | null} */
    let customs = null;

    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) {
            smuggleDone = Boolean(await readSmuggleEntry(locals.db, activeId, day, locals.locale));
            const d = await readDayDuel(locals.db, activeId, day);
            duel = d.rounds ? d : null;
            siege = await siegeStatus(locals.db, activeId, day);
            sneak = await sneakStatus(locals.db, activeId, day);
            vanish = await vanishStatus(locals.db, activeId, day, locals.locale);
        }
    } catch (error) {
        console.error('[games] load failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest: the page must open even if a game's table is not there yet.
    try {
        const bastaId = locals.user ? locals.user.id : readGuestId(cookies);
        if (bastaId) {
            const closed = await bastaDayStatus(locals.db, bastaId, day, locals.locale);
            const played = LIVE_VARIANTS.filter((one) => closed[one.id]).length;
            if (played > 0) basta = { played, total: LIVE_VARIANTS.length };
        }
    } catch (error) {
        console.error('[games] Basta status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the page must open even if a game's table is not there yet.
    try {
        const snowId = locals.user ? locals.user.id : readGuestId(cookies);
        if (snowId) snowball = await snowballStatus(locals.db, snowId, day, locals.locale);
    } catch (error) {
        console.error('[games] Snowball status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the page must open even if a game's table is not there yet.
    try {
        const mirrorId = locals.user ? locals.user.id : readGuestId(cookies);
        if (mirrorId) miroir = await miroirStatus(locals.db, mirrorId, day, locals.locale);
    } catch (error) {
        console.error('[games] Miroir status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the page must open even if a game's table is not there yet.
    try {
        const wheelId = locals.user ? locals.user.id : readGuestId(cookies);
        if (wheelId) ruleta = await ruletaStatus(locals.db, wheelId, day, locals.locale);
    } catch (error) {
        console.error('[games] Ruleta status failed:', error instanceof Error ? error.message : error);
    }

    // Apart from the rest too: the page must open even if a game's table is not there yet.
    try {
        const officerId = locals.user ? locals.user.id : readGuestId(cookies);
        if (officerId) customs = await customsStatus(locals.db, officerId, day, locals.locale);
    } catch (error) {
        console.error('[games] Customs status failed:', error instanceof Error ? error.message : error);
    }

    return { ...base, smuggleDone, duel, siege, sneak, vanish, basta, snowball, miroir, ruleta, customs };
}
