// What every page knows: the member's language, whether they are signed in,
// which ways of signing in this Worker is set up for, and whether it may post
// to the site's Discord channel.
import { env } from 'cloudflare:workers';
import { signInOptions } from '#lib/auth.js';
import { webhookAddress } from '#lib/server/discord.js';

/** @type {import('./$types').LayoutServerLoad} */
export function load({ locals }) {
    return {
        locale: locals.locale,
        signedIn: Boolean(locals.user),
        member: locals.user ? { username: locals.user.username, name: locals.user.name } : null,
        providers: signInOptions(env),
        // "Share to Discord" is shown only on a Worker that holds the channel's webhook.
        discordShare: Boolean(webhookAddress(env.DISCORD_SHARE_WEBHOOK))
    };
}
