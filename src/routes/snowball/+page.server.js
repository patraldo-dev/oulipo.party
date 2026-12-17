// /snowball — pure-D1 load for Snowball (zero AI calls): the optional spark
// of each form, the player's balls of the day (member or anonymous guest),
// and today's three boards for the current language.
import { FORMS, snowballSpark } from '#lib/oulipo/snowball-rules.js';
import { readGuestId } from '#lib/server/guest.js';
import { getSnowballBoards, readSnowballEntries, snowballDay } from '#lib/server/snowball.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, cookies, url }) {
    const day = snowballDay();
    const locale = locals.locale;
    /** The spark of each form, by the form's id. @type {Record<string, string>} */
    const sparks = {};
    for (const one of FORMS) sparks[one.id] = snowballSpark(day, locale, one.id);
    // A link may name the form to open on; without one, the page opens on the first, or on the one the browser remembers.
    const asked = url.searchParams.get('form') ?? '';
    const open = FORMS.some((one) => one.id === asked) ? asked : '';

    /** @type {import('#lib/oulipo/types.js').SnowballEntryView[]} */
    let entries = [];
    /** @type {Record<string, import('#lib/oulipo/types.js').SnowballBoardRow[]>} */
    let boards = {};
    try {
        const activeId = locals.user ? locals.user.id : readGuestId(cookies);
        if (activeId) {
            entries = await readSnowballEntries(locals.db, activeId, day, locale);
        }
        boards = await getSnowballBoards(locals.db, locale, day, { userId: locals.user?.id ?? null });
    } catch (error) {
        console.error('[snowball] load failed:', error instanceof Error ? error.message : error);
    }

    return {
        locale,
        today: day,
        signedIn: Boolean(locals.user),
        open,
        sparks,
        entries,
        boards
    };
}
