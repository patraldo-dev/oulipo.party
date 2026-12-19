// What every page knows: the member's language, whether they are signed in,
// which ways of signing in this Worker is set up for, whether it may post
// to the site's Discord channel, and whether it may be told of something wrong.
import { env } from 'cloudflare:workers';
import { signInOptions } from '#lib/auth.js';
import { webhookAddress } from '#lib/server/discord.js';
import { reportAddress } from '#lib/server/report.js';

/** @type {import('./$types').LayoutServerLoad} */
export function load({ locals }) {
    return {
        locale: locals.locale,
        signedIn: Boolean(locals.user),
        member: locals.user ? { username: locals.user.username, name: locals.user.name } : null,
        providers: signInOptions(env),
        // "Share to Discord" is shown only on a Worker that holds the channel's webhook.
        discordShare: Boolean(webhookAddress(env.DISCORD_SHARE_WEBHOOK)),
        // "Report" is shown only on a Worker that holds the address reports go to.
        reportable: Boolean(reportAddress(env))
    };
}
