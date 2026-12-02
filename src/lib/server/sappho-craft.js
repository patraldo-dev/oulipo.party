// src/lib/server/sappho-craft.js
// The craft grade: one small model call at lock, reading the whole piece and
// answering a single digit. It is advisory (2026-12-02): shown on the result
// as his read of the piece — ✦ plain, ✦✦ able, ✦✦✦ vivid, ✦✦✦✦ remarkable —
// and it multiplies nothing. It never blocks a lock: any failure or nonsense
// answers ✦✦ (able), the read of a piece the model could not read.
import { SAPPHO_MODEL } from './sappho-persona.js';

const GRADE_TOKENS = 8;

const GUIDES = {
    en: 'You are a fellow writer giving an honest, warm read of a piece of writing. Rate its craft — concision, vividness, life — as a single digit: 0 plain, 1 able, 2 vivid, 3 remarkable. Judge the whole piece, not any word in it. Answer with the digit and nothing else.',
    es: 'Eres un compañero de escritura que lee con honestidad y calidez. Califica la factura de esta pieza —concisión, viveza, vida— con un solo dígito: 0 plana, 1 competente, 2 vívida, 3 notable. Juzga la pieza entera, no ninguna palabra suelta. Responde solo con el dígito.',
    fr: 'Tu es un compagnon d\u2019\u00e9criture qui lit une pi\u00e8ce avec honn\u00eatet\u00e9 et chaleur. Note sa facture \u2014 concision, vivacit\u00e9, vie \u2014 d\u2019un seul chiffre : 0 plate, 1 habile, 2 vive, 3 remarquable. Juge la pi\u00e8ce enti\u00e8re, pas un mot isol\u00e9. R\u00e9ponds seulement par le chiffre.'
};

/**
 * Grade a piece for craft: 0–3, or 1 (able) whenever the model cannot be
 * trusted to have answered. Never throws.
 * @param {import('./oulipo-sappho.js').Engine | null | undefined} ai
 * @param {import('#lib/oulipo/types.js').Lang} locale
 * @param {string} piece
 * @returns {Promise<number>}
 */
export async function gradeCraft(ai, locale, piece) {
    if (!ai) return 1;
    try {
        const response = await ai.run(SAPPHO_MODEL, {
            messages: [
                { role: 'system', content: GUIDES[locale] ?? GUIDES.en },
                { role: 'user', content: piece.slice(0, 4000) }
            ],
            max_tokens: GRADE_TOKENS,
            temperature: 0.2
        });
        const text = String(/** @type {{ response?: unknown }} */ (response)?.response ?? '').trim();
        const digit = text.match(/[0-3]/)?.[0];
        return digit === undefined ? 1 : Number(digit);
    } catch {
        return 1;
    }
}
