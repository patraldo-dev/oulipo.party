// POST /api/duel/wager — stake purse points on the open round's hidden
// piece: "she uses it" or "she never uses it". Charged now, settled when the
// round locks. Works for signed-in members and anonymous guests with an open round.
import { json } from '@sveltejs/kit';
import { analyze, defaultPolicy, isLang } from '#lib/oulipo/engine.js';
import { SIDE_BET } from '#lib/oulipo/duel-rules.js';
import { readGuestId } from '#lib/server/guest.js';
import { DuelError, duelDay, readOpenRound } from '#lib/server/oulipo-duel.js';
import { placeWager, readOpenWagers, readPurse } from '#lib/server/purse.js';
import { rejectCrossOrigin } from '../../_player.js';
import { fail, readJson } from '../../_respond.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ locals, cookies, request, url }) {
    const blocked = rejectCrossOrigin(request, url);
    if (blocked) return blocked;
    const userId = locals.user?.id ?? readGuestId(cookies);
    if (!userId) return json({ error: 'round_missing' }, { status: 409 });

    const body = (await readJson(request)) ?? null;
    if (!body || typeof body !== 'object') return json({ error: 'bet_missing' }, { status: 400 });
    const { word, side, stake } = /** @type {Record<string, unknown>} */ (body);
    if (typeof word !== 'string' || !word.trim()) return json({ error: 'word_missing' }, { status: 400 });
    if (side !== 'uses' && side !== 'absent') return json({ error: 'side_unknown' }, { status: 400 });
    const amount = Math.floor(Number(stake));
    if (!Number.isFinite(amount) || amount < SIDE_BET.minStake) return json({ error: 'stake_small' }, { status: 400 });

    const db = locals.db;
    const locale = locals.locale;
    try {
        if (!isLang(locale)) throw new DuelError(400, 'bad_language', String(locale));
        const open = await readOpenRound(db, userId, duelDay());
        if (!open) throw new DuelError(409, 'round_missing');
        // A duel played again does not score: nothing is staked on it.
        if (Number(open.duel_no ?? 1) > 1) throw new DuelError(409, 'replay');
        const policy = defaultPolicy(locale);
        const storyText = String(open.story ?? '');
        const source = storyText.trim() ? storyText : String(body.story ?? '');
        const key = analyze(source, locale, policy).types.find((type) => type.key === word || type.display === word)?.key;
        if (!key) throw new DuelError(400, 'word_unknown', String(word));
        const draft = await db.prepare('SELECT prompt_text FROM oulipo_duel_drafts WHERE round_id = ?').bind(String(open.id)).first();
        const hers = new Set(analyze(String(draft?.prompt_text ?? ''), locale, policy).types.map((type) => type.key));
        if (hers.has(key)) throw new DuelError(400, 'prompt_word', String(word));

        const openWagers = await readOpenWagers(db, String(open.id));
        if (openWagers.length >= SIDE_BET.maxOpen) throw new DuelError(429, 'bet_limit');
        const before = await readPurse(db, userId);
        if (amount > before) throw new DuelError(400, 'purse_short', `${before}`);
        const placed = await placeWager(db, {
            roundId: String(open.id),
            userId,
            locale,
            day: duelDay(),
            wordKey: key,
            wordForm: String(word),
            side,
            stake: amount,
            odds: side === 'uses' ? SIDE_BET.usesPays : SIDE_BET.absentPays
        });
        // What could not be taken is said as the checks above would have said it: asks that arrived together may have spent the purse or the round's count first.
        if (!placed.ok) throw new DuelError(placed.error === 'bet_limit' ? 429 : 400, placed.error, placed.error === 'purse_short' ? String(await readPurse(db, userId)) : undefined);
        return json({ purse: placed.purse, wagers: await readOpenWagers(db, String(open.id)) });
    } catch (error) {
        return fail(error, 'duel wager');
    }
}
