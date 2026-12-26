// scripts/og-cards.mjs
// Makes the pictures a link to each game's page shows where it is shared:
// static/og/<game>-<language>.png, 1200 by 630, the first screen of the real
// page in that language, with the day's date left out so that the picture
// does not date. Run it again when a page's first screen changes or a game is
// added to the row.
//
// Needs Playwright, which this project does not carry. Give a folder whose
// node_modules holds it, and the site to read:
//     PLAYWRIGHT_FROM=/path/to/a/project BASE=https://oulipo.party node scripts/og-cards.mjs
// (a local worker: BASE=http://127.0.0.1:8788). ONLY=home,customs names the pages to
// read again when only theirs changed: the others are left as they are, and no
// page is read that would ask a model for its day. The site's typeface has to be
// reachable from where this runs, or the script stops rather than keep a
// picture set in another hand.
//
// It reads only: nothing is typed, played or posted.
//
// On staging the site stands behind Cloudflare Access: the two headers of a
// service token are read from OU_ACCESS_ID and OU_ACCESS_SECRET, and are sent
// to staging.oulipo.party alone.
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(process.env.PLAYWRIGHT_FROM ?? here, 'package.json'));
const { chromium } = require('playwright');

const BASE = (process.env.BASE ?? 'http://127.0.0.1:8788').replace(/\/$/, '');
const OUT = join(here, '..', 'static', 'og');
const WIDTH = 1200;
const HEIGHT = 630;
/** [the name as the files have it, its page, whether its name is written by hand and so waited for] */
const GAMES = [
    ['home', '/', false],
    ['smuggle', '/smuggle', true],
    ['sneakle', '/sneakle', false],
    ['vanish', '/vanish', false],
    ['duel', '/duel', false],
    ['siege', '/siege', false],
    ['basta', '/basta', false],
    ['snowball', '/snowball', false],
    ['miroir', '/miroir', false],
    ['ruleta', '/ruleta', false],
    ['customs', '/customs', false]
];
const LANGUAGES = ['en', 'es', 'fr'];
/** The pages to read again, by name, comma apart in `ONLY`; empty reads them all. */
const ONLY = (process.env.ONLY ?? '').split(',').map((one) => one.trim()).filter(Boolean);
const KNOWN = new Set(GAMES.map(([name]) => name));
for (const name of ONLY) if (!KNOWN.has(name)) throw new Error(`ONLY names a page that is not a game's: ${name} (${[...KNOWN].join(', ')})`);
console.log(ONLY.length ? `${ONLY.length} page${ONLY.length === 1 ? '' : 's'} in three languages: ${ONLY.join(', ')}` : `${GAMES.length} pages in three languages`);
/** What a picture leaves out: the day's date everywhere (and, on the page of games, the greeting, which the hour would date too); on Smuggle's page everything under the opening line, which the frame would cut. */
const LEFT_OUT = '.paper-date, .card-news.quiet, .hub-head h1 { display: none; }';
const LEFT_OUT_UNDER_THE_LINE = '.smuggle-bar, .paper-sheet, .paper-foot { display: none; }';
/** On the Aduana's page the day's text, the counter, the result and the table are left out: a picture would give one day's words away for as long as it is shown. */
const LEFT_OUT_OF_THE_BAG = '.customs-text, .customs-counter, .customs-done, .board-card, .guest-nudge { display: none; }';
/** The way through Cloudflare Access, for staging alone: nothing is sent anywhere else. */
const ACCESS = BASE === 'https://staging.oulipo.party' && process.env.OU_ACCESS_ID && process.env.OU_ACCESS_SECRET ? { 'CF-Access-Client-Id': process.env.OU_ACCESS_ID, 'CF-Access-Client-Secret': process.env.OU_ACCESS_SECRET } : {};

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
    for (const language of LANGUAGES) {
        const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, locale: 'en-US', colorScheme: 'light', deviceScaleFactor: 1, extraHTTPHeaders: ACCESS });
        for (const [name, path, written] of GAMES.filter(([name]) => !ONLY.length || ONLY.includes(name))) {
            const page = await ctx.newPage();
            const errors = [];
            page.on('pageerror', (error) => errors.push(String(error)));
            await page.goto(`${BASE}${path}?lang=${language}`, { waitUntil: 'load', timeout: 120000 });
            // The typeface is asked for by name: with `display=swap` a page fetches its fonts only when
            // its text needs them, and `ready` may answer before that.
            await page.evaluate(() => document.fonts.load('700 1rem "Libre Franklin"').then(() => document.fonts.ready).then(() => undefined));
            const face = await page.evaluate(() => document.fonts.check('700 1rem "Libre Franklin"'));
            if (!face) throw new Error(`the site's typeface did not load for ${name} in ${language}: the pictures would be set in another hand`);
            if (written) {
                await page.waitForSelector('.paper-prompt .lt', { timeout: 240000 });
                await page.waitForSelector('.paper-hand.written', { timeout: 60000 });
                await page.waitForFunction(() => [...document.querySelectorAll('.paper-prompt .lt')].every((node) => node.getAnimations().length === 0), null, { timeout: 30000 });
            } else {
                await page.waitForSelector('h1', { timeout: 60000 });
            }
            // Miroir's lines are written by whoever asks first in a language that day: the picture waits for them.
            if (name === 'miroir') await page.waitForSelector('.miroir-lines', { timeout: 240000 });
            // Whatever is still moving (the ink leaving the written name) is brought to its end, so that the picture is of the page at rest.
            await page.evaluate(() => document.getAnimations().forEach((animation) => {
                try {
                    animation.finish();
                } catch {}
            }));
            await page.addStyleTag({ content: LEFT_OUT + (written ? LEFT_OUT_UNDER_THE_LINE : '') + (name === 'customs' ? LEFT_OUT_OF_THE_BAG : '') });
            await page.waitForTimeout(600);
            const file = join(OUT, `${name}-${language}.png`);
            await page.screenshot({ path: file, type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
            console.log(`${name}-${language}.png: ${statSync(file).size} bytes · "${await page.title()}"${errors.length ? ` · page errors: ${errors.join(' ; ')}` : ''}`);
            await page.close();
        }
        await ctx.close();
    }
} finally {
    await browser.close();
}
