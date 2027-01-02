// Secrets are not listed in wrangler.jsonc, so the types `wrangler types`
// generates from it do not know them. They are set on each Worker with
// `wrangler secret put NAME [--env staging]`.
declare global {
	namespace Cloudflare {
		interface Env {
			/** Signs sessions and tokens. Required. */
			BETTER_AUTH_SECRET: string;
			/** A social provider is offered only when its id and secret are both set. */
			GOOGLE_CLIENT_SECRET?: string;
			GITHUB_CLIENT_SECRET?: string;
			DISCORD_CLIENT_SECRET?: string;
			/** The webhook of the site's Discord channel. "Share to Discord" is offered only where it is set. */
			DISCORD_SHARE_WEBHOOK?: string;
			/** The mail address reports are sent to: the person's own, written nowhere else. "Report" is offered only where it is set. */
			REPORT_TO?: string;
			/** A second lock on the night's warming, optional: when it is set, only the Worker's own clock may call it, carrying this. Without it the clock's call is still told from the world's. */
			WARM_SECRET?: string;
			/** For the walks of Ruleta only, and nowhere in production: ‘no-lose’ keeps the slice that loses the turn out of the wheel, and the name of a slice gives that slice alone while it may come (‘lose’ always may). */
			RULETA_WHEEL?: string;
			/** The voice of the rooms, carried by Cloudflare's Realtime SFU: offered only where its app and its secret are both set. */
			REALTIME_SFU_APP_ID?: string;
			REALTIME_SFU_BEARER_TOKEN?: string;
			/** The TURN key of the SFU: how a page reaches the voice from behind a strict network. Without it, STUN alone. */
			TURN_KEY_ID?: string;
			TURN_KEY_API_TOKEN?: string;
			/** Another SFU than Cloudflare's: for the walks' stand-in alone, never set on the site. */
			REALTIME_SFU_ORIGIN?: string;
		}
	}
}

export {};
