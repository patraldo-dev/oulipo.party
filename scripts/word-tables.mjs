// scripts/word-tables.mjs
// Makes the tables of words: static/dictionaries/<lang>.words.bin, every form
// the language's spelling dictionary knows, folded to a hash and sorted
// (src/lib/words.js). The page and the server read a table; neither can hold
// the dictionary itself, which the library takes seconds and hundreds of
// megabytes to unfold. Run it again when a dictionary changes:
//     node scripts/word-tables.mjs
//
// It reads the dictionaries and writes the tables beside them: nothing else.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeWordTable, foldWord, hashWord, tableHas, wordKnown } from '../src/lib/words.js';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', 'package.json'));
const nspell = require('nspell');
const WHERE = join(here, '..', 'static', 'dictionaries');
const LANGS = ['en', 'es', 'fr'];
/** How many forms of each table are read back and asked of the dictionary. */
const SAMPLE = 20000;

for (const lang of LANGS) {
    const started = Date.now();
    const checker = nspell(readFileSync(join(WHERE, `${lang}.aff`), 'utf8'), readFileSync(join(WHERE, `${lang}.dic`), 'utf8'));
    const onlyInCompound = checker.flags.ONLYINCOMPOUND;
    const forbidden = checker.flags.FORBIDDENWORD;
    const hashes = new Set();
    let skipped = 0;
    let names = 0;
    for (const [form, codes] of Object.entries(checker.data)) {
        // A word that only stands in a compound, or one the dictionary forbids, is not a word on its own.
        if (codes.length && (codes.includes(onlyInCompound) || codes.includes(forbidden))) {
            skipped++;
            continue;
        }
        if (!/\p{L}/u.test(form) || /\s/u.test(form)) {
            skipped++;
            continue;
        }
        const folded = foldWord(form);
        if (folded !== form) names++;
        hashes.add(hashWord(folded));
    }
    const sorted = Uint32Array.from(hashes).sort();
    const table = encodeWordTable(sorted);
    writeFileSync(join(WHERE, `${lang}.words.bin`), table);

    // Ask the dictionary about a sample of what it holds: every form sampled
    // must be in the table written, by the library's own folding.
    const forms = Object.keys(checker.data);
    const stride = Math.max(1, Math.floor(forms.length / SAMPLE));
    let misses = 0;
    let small = 0;
    for (let i = 0; i < forms.length; i += stride) {
        const folded = foldWord(forms[i]);
        if (!tableHas(sorted, hashWord(folded))) misses++;
        if (!checker.correct(forms[i])) small++;
    }
    console.log(
        `${lang}: ${sorted.length} words (${hashes.size} distinct hashes), ${skipped} left out, ${names} folded, ` +
            `${(table.length / 1048576).toFixed(2)} MB on the wire, built in ${((Date.now() - started) / 1000).toFixed(1)} s; ` +
            `read back: ${misses} of the sample missing, ${small} of the sample the library itself does not count`
    );
    if (!wordKnown(sorted, lang === 'fr' ? 'aujourd’hui' : lang === 'es' ? 'casa' : 'running')) throw new Error(`${lang}: a word of the language is not in its table`);
}
