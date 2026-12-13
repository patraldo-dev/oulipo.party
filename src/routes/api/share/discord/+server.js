// POST /api/share/discord { game, variant?, code? } — post the player's own
// result of today to the site's Discord channel, once. The page names the game
// and the result; every word of the card is made on the server (share.js).
import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { speaker } from '#lib/i18n/say.js';
import { webhookAddress } from '#lib/server/discord.js';
import { getToday } from '#lib/server/day.js';
import { clientIp, dailyIpHash } from '#lib/server/guest.js';
import { SHARED_GAMES, shareResult } from '#lib/server/share.js';
import { rejectCrossOrigin, resolvePlayer } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** The Worker keeps off a webhook Discord says is gone: one for each Worker, for as long as it lives. */
const quiet = { until: 0 };

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
    const blocked = rejectCrossOrigin(event.request, event.url);
    if (blocked) return blocked;

    const webhook = webhookAddress(env.DISCORD_SHARE_WEBHOOK);
    // This Worker has no webhook: the site has no channel to post in, and its pages show no button.
    if (!webhook) return json({ error: 'discord_off' }, { status: 404 });

    const body = await readJson(event.request);
    const game = SHARED_GAMES.includes(/** @type {string} */ (body?.game)) ? /** @type {string} */ (body?.game) : '';
    if (!game) return json({ error: 'nothing_to_share' }, { status: 400 });

    const player = resolvePlayer(event);
    // The day's count of cards is kept by address for everybody, signed in or not.
    const day = getToday();
    const addressKey = await dailyIpHash(clientIp(event.request), day, 'share');
    try {
        const answer = await shareResult(
            event.locals.db,
            {
                userId: player.userId,
                name: event.locals.user?.name ?? '',
                locale: event.locals.locale,
                game,
                variant: typeof body.variant === 'string' ? body.variant : '',
                code: typeof body.code === 'string' ? body.code : '',
                // The card's links and picture are the site's own, as the page's share buttons name them.
                origin: event.url.origin,
                addressKey,
                say: speaker(event.locals.locale)
            },
            { webhook, quiet, now: Date.now() }
        );
        return answer.ok ? json({ ok: true }) : json({ error: answer.error }, { status: answer.status });
    } catch (error) {
        return fail(error, 'share discord');
    }
}
