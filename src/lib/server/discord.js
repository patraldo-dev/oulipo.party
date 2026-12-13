// src/lib/server/discord.js
// The site's one word to Discord: a card posted in a channel by a webhook the
// owner of the site made for it (the channel's settings → Integrations →
// Webhooks). The webhook's address is a secret on the Worker
// (DISCORD_SHARE_WEBHOOK): whoever holds it may post in that channel, so it
// is never printed, never sent to a page, and used only whole.
//
// What goes is a card: either the site's own lines over a player's numbers
// (open to everyone), or — when a signed-in member chooses to post their
// piece — their story cleaned so Discord renders it as plain reading text.

/** What goes to a channel: the site's lines over one player's numbers. @typedef {import('#lib/oulipo/types.js').ShareCard} ShareCard */

export const SHARE = Object.freeze({
    /** Cards one address may give the channel in a day, signed in or not. */
    perAddress: 5,
    /** Cards the channel may be given in a day, from everywhere. */
    perDay: 300,
    /** How long to wait for Discord to answer. */
    timeoutMs: 8000,
    /** How long the Worker keeps off a webhook that Discord says is gone. */
    quietMs: 10 * 60 * 1000
});

/** Who the cards come from. A webhook's name may not hold "discord". */
const SENDER = 'oulipo.party';

/** How long a line of a card may be, by where it stands (Discord's own limits). */
const MOST = Object.freeze({ author: 256, title: 256, description: 4096, name: 256, value: 1024, footer: 2048 });

/**
 * The webhook address a Worker was given, or '' when it has none it can use:
 * Discord's own address for a webhook, or — for whoever runs the site on
 * their own machine — an address on that machine, where a stand-in for Discord
 * may listen.
 * @param {unknown} value
 * @returns {string}
 */
export function webhookAddress(value) {
    if (typeof value !== 'string') return '';
    const address = value.trim();
    const discord = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;
    const here = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/\S*$/;
    return discord.test(address) || here.test(address) ? address : '';
}

/** A line no longer than where it stands takes. @param {string} text @param {'author' | 'title' | 'description' | 'name' | 'value' | 'footer'} where */
const clip = (text, where) => [...text].slice(0, MOST[where]).join('');

/**
 * A player's name as a card may show it: plain, with nothing by which Discord
 * or Markdown could make a name ping, link or style — a display name is
 * checked for nothing but its length.
 * @param {unknown} name
 * @returns {string} '' when nothing is left of it
 */
export function cleanName(name) {
    return String(name ?? '')
        .normalize('NFKC')
        .replace(/[\p{C}<>@#*_~`|[\]()]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 32)
        .trim();
}

/**
 * A member's piece as a Discord embed may show it: readable prose, with
 * nothing by which Discord could make a masked link, a clickable URL, a
 * heading, a spoiler or a mention tag.
 * @param {unknown} text
 * @returns {string}
 */
export function cleanProse(text) {
    return String(text ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 2000)
        .replace(/(https?:)\/\//gi, '$1 //')
        .replace(/([\\`*_~|[\]<>])/g, '\\$1')
        .replace(/^(\s*)(#+)(?=\s)/gm, '$1\\$2')
        .trim();
}

/**
 * The message a card makes: one embed, under the site's name, that can ping
 * nobody whatever it holds.
 * @param {ShareCard} card
 */
export function cardMessage(card) {
    /** @type {Record<string, unknown>} */
    const embed = {
        title: clip(card.title, 'title'),
        url: card.url,
        description: clip(card.description, 'description'),
        color: card.color,
        footer: { text: clip(card.footer, 'footer') }
    };
    if (card.author) embed.author = { name: clip(card.author, 'author') };
    if (card.fields.length > 0) embed.fields = card.fields.map((one) => ({ name: clip(one.name, 'name'), value: clip(one.value, 'value'), inline: true }));
    if (card.image) embed.image = { url: card.image };
    return { username: SENDER, allowed_mentions: { parse: [] }, embeds: [embed] };
}

/**
 * Post a card, and say how it went. `wait` has Discord answer only once the
 * message is saved: without it, a message that is not saved is no error.
 * @param {ShareCard} card
 * @param {{ webhook: string, fetch?: typeof globalThis.fetch, timeoutMs?: number }} options
 * @returns {Promise<{ ok: true } | { ok: false, gone: boolean }>}
 */
export async function postCard(card, { webhook, fetch: post = globalThis.fetch, timeoutMs = SHARE.timeoutMs }) {
    /** @type {Response} */
    let answer;
    try {
        answer = await post(`${webhook}?wait=true`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(cardMessage(card)),
            signal: AbortSignal.timeout(timeoutMs)
        });
    } catch {
        // No answer, or none in time: this card may be sent again.
        return { ok: false, gone: false };
    }
    // 401, 403, 404: the webhook is not there to post with any more. Discord
    // asks not to be asked again — to keep asking brings a restriction — so
    // the caller keeps off this webhook for a while.
    if (answer.status === 401 || answer.status === 403 || answer.status === 404) return { ok: false, gone: true };
    return { ok: answer.status === 200 || answer.status === 204, gone: false };
}
