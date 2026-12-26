<script>
    import { t } from '#lib/i18n/index.js';
</script>

<svelte:head>
    <title>{$t('legal.terms.title')} — oulipo.party</title>
    <meta name="description" content={$t('legal.terms.title')} />
</svelte:head>

<div class="legal">
    <h1>{$t('legal.terms.title')}</h1>
    <p class="updated">{$t('legal.terms.updated')}</p>

    <section>
        <h2>{$t('legal.terms.h1')}</h2>
        <p>{@html $t('legal.terms.p1')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h2')}</h2>
        <p>{$t('legal.terms.p2')}</p>
        <ul>
            <li>{@html $t('legal.terms.li2s')}</li>
            <li>{@html $t('legal.terms.li2a')}</li>
            <li>{@html $t('legal.terms.li2b')}</li>
            <li>{@html $t('legal.terms.li2k')}</li>
            <li>{@html $t('legal.terms.li2v')}</li>
            <li>{@html $t('legal.terms.li2w')}</li>
            <li>{@html $t('legal.terms.li2x')}</li>
            <li>{@html $t('legal.terms.li2y')}</li>
            <li>{@html $t('legal.terms.li2z')}</li>
            <li>{@html $t('legal.terms.li2t')}</li>
            <li>{@html $t('legal.terms.li2c')}</li>
        </ul>
    </section>
    <section>
        <h2>{$t('legal.terms.h3')}</h2>
        <p>{$t('legal.terms.p3')}</p>
        <ul>
            <li>{@html $t('legal.terms.li3a')}</li>
            <li>{@html $t('legal.terms.li3b')}</li>
            <li>{@html $t('legal.terms.li3c')}</li>
        </ul>
        <p>{@html $t('legal.terms.p3b')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h4')}</h2>
        <p>{@html $t('legal.terms.p4')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h5')}</h2>
        <p>{@html $t('legal.terms.p5')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h6')}</h2>
        <p>{@html $t('legal.terms.p6')}</p>
        <p>{@html $t('legal.terms.p6b')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h7')}</h2>
        <p>{@html $t('legal.terms.p7')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h8')}</h2>
        <p>{@html $t('legal.terms.p8')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h9')}</h2>
        <p>{@html $t('legal.terms.p9')}</p>
    </section>
    <section>
        <h2>{$t('legal.terms.h10')}</h2>
        <p>{@html $t('legal.terms.p10')}</p>
    </section>

    <p class="back"><a href="/">← {$t('error.home')}</a></p>
</div>

<style>
    .legal {
        max-width: 46rem;
        margin: 0 auto;
        padding: 3rem 1.5rem 4rem;
    }
    h1 {
        font-family: var(--font-heading);
        font-size: 1.9rem;
        letter-spacing: -0.02em;
        color: var(--text);
        margin: 0 0 0.3rem;
    }
    .updated {
        font-size: 0.85rem;
        color: var(--text-muted);
        margin: 0 0 2rem;
    }
    section {
        margin-bottom: 1.2rem;
    }
    h2 {
        font-size: 1.05rem;
        font-weight: 700;
        color: var(--text);
        margin: 1.8rem 0 0.5rem;
    }
    p {
        color: var(--text-dim);
        line-height: 1.7;
        margin: 0 0 0.6rem;
    }
    ul {
        padding-left: 1.4rem;
        margin: 0 0 0.6rem;
    }
    li {
        color: var(--text-dim);
        line-height: 1.7;
        margin-bottom: 0.35rem;
    }
    .legal :global(a) {
        color: var(--accent);
    }
    .back {
        margin-top: 2.4rem;
    }
    .back a {
        color: var(--accent);
        text-decoration: none;
        font-weight: 600;
    }
    .back a:hover {
        text-decoration: underline;
    }
</style>
