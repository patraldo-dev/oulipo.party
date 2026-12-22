// scripts/with-scheduled.mjs
// Gives the Worker SvelteKit builds a schedule. Cloudflare calls a Worker's
// `scheduled` handler by the clock (wrangler.jsonc, triggers.crons); the
// worker SvelteKit builds answers requests only. This writes that handler in:
// it asks the site itself, in-process, to write the new day's pages.
//
// Runs after every build (package.json, and wrangler.jsonc's build command).
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../.svelte-kit/cloudflare/_worker.js', import.meta.url);
let text = readFileSync(file, 'utf8');

if (text.includes('async scheduled(')) {
    console.log('the worker already has its schedule');
    process.exit(0);
}

// The shape of the worker SvelteKit builds: one object holding its handlers.
const anchor = 'export default {\n';
if (text.split(anchor).length !== 2) {
    console.error('with-scheduled: the worker SvelteKit built has changed shape, and no schedule was written in.');
    process.exit(1);
}

const handler = `export default {
\t// Written in by scripts/with-scheduled.mjs. Cloudflare calls this by the
\t// clock, a few minutes after midnight in Mexico City, where the site's day
\t// turns (src/lib/server/day.js): the new day's pages are written before
\t// anyone asks for them.
\tasync scheduled(controller, env, ctx) {
\t\tawait initialized;
\t\tif (!env.BETTER_AUTH_URL) return;
\t\torigin = new URL(env.BETTER_AUTH_URL).origin;
\t\tconst request = new Request(\`\${origin}/api/warm\`, {
\t\t\tmethod: 'POST',
\t\t\t// The road answers the clock alone (src/lib/server/warm.js); a second lock set
\t\t\t// on the Worker is carried here.
\t\t\theaders: env.WARM_SECRET
\t\t\t\t? { origin, 'content-type': 'application/json', 'x-warm-secret': env.WARM_SECRET }
\t\t\t\t: { origin, 'content-type': 'application/json' }
\t\t});
\t\tconst response = await server.respond(request, { getClientAddress: () => '127.0.0.1' });
\t\tif (!response.ok) console.error(\`the day was not warmed: \${response.status} \${response.statusText}\`);
\t},
`;

text = text.replace(anchor, () => handler);
writeFileSync(file, text);
console.log('with-scheduled: the worker now warms the day by the clock');
