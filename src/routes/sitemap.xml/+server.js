// GET /sitemap.xml — the canonical public pages of oulipo.party for search
// engines (src/lib/server/sitemap.js). Returns 404 on staging hostnames so a
// staging clone is never advertised.

import { renderSitemap } from '#lib/server/sitemap.js';

const STAGING_HOSTS = new Set(['staging.oulipo.party', 'oulipo-party-staging.chef-tech.workers.dev']);

/** @type {import('./$types').RequestHandler} */
export function GET({ url }) {
    if (STAGING_HOSTS.has(url.hostname)) {
        return new Response('Not found', {
            status: 404,
            headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
    }
    return new Response(renderSitemap(), {
        status: 200,
        headers: {
            'content-type': 'application/xml; charset=utf-8',
            'cache-control': 'public, max-age=3600'
        }
    });
}
