// src/lib/server/sitemap.js
// The canonical public pages of oulipo.party, for search engines. Read by
// /sitemap.xml, which answers only on the production host.
//
// Deliberately left out: the account and sign-in routes (/sign-in, /sign-up,
// /account, /reset-password), private room codes, and ?lang= addresses — every
// page follows the language cookie, so one address is enough.
import { LIVE_VARIANTS } from '#lib/oulipo/basta-rules.js';


const ORIGIN = 'https://oulipo.party';

/** Canonical public pages, in the order the games stand in: the page of games first, then the games. */
export const SITEMAP_PAGES = Object.freeze([
    { path: '/', changefreq: 'daily', priority: '1.0' },
    { path: '/smuggle', changefreq: 'daily', priority: '0.9' },
    { path: '/sneakle', changefreq: 'daily', priority: '0.9' },
    { path: '/vanish', changefreq: 'daily', priority: '0.9' },
    { path: '/duel', changefreq: 'daily', priority: '0.7' },
    { path: '/siege', changefreq: 'daily', priority: '0.7' },
    { path: '/basta', changefreq: 'daily', priority: '0.7' },
    { path: '/snowball', changefreq: 'daily', priority: '0.7' },
    { path: '/miroir', changefreq: 'daily', priority: '0.7' },
    { path: '/ruleta', changefreq: 'daily', priority: '0.7' },
    { path: '/customs', changefreq: 'daily', priority: '0.7' },
    // The doors of Basta's, Miroir's and Ruleta's rooms; a room itself is entered with its code, and is not listed.
    { path: '/basta/sala', changefreq: 'monthly', priority: '0.5' },
    { path: '/miroir/sala', changefreq: 'monthly', priority: '0.5' },
    { path: '/ruleta/sala', changefreq: 'monthly', priority: '0.5' },
    // The variants of Basta’s second wall, in the order they stand on it.
    ...LIVE_VARIANTS.filter((one) => one.path && one.path !== '/basta').map(({ path }) => ({
        path: /** @type {string} */ (path),
        changefreq: 'daily',
        priority: '0.6'
    })),
    { path: '/privacy', changefreq: 'monthly', priority: '0.3' },
    { path: '/terms', changefreq: 'monthly', priority: '0.3' }
]);

/** The XML document a search engine reads. */
export function renderSitemap() {
    const entries = SITEMAP_PAGES.map(
        ({ path, changefreq, priority }) =>
            `  <url>\n    <loc>${ORIGIN}${path}</loc>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`
    ).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
