<script>
    import { t } from '#lib/i18n/index.js';
</script>

<svelte:head>
    <title>{$t('legal.privacy.title')} — oulipo.party</title>
    <meta name="description" content={$t('legal.privacy.title')} />
</svelte:head>

<div class="legal">
    <h1>{$t('legal.privacy.title')}</h1>
    <p class="updated">{$t('legal.privacy.updated')}</p>

    <section>
        <h2>{$t('legal.privacy.h1')}</h2>
        <p>{@html $t('legal.privacy.p1')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h2')}</h2>
        <p>{$t('legal.privacy.p2')}</p>
        <ul>
            <li>{@html $t('legal.privacy.li2a')}</li>
            <li>{@html $t('legal.privacy.li2b')}</li>
            <li>{@html $t('legal.privacy.li2c')}</li>
            <li>{@html $t('legal.privacy.li2d')}</li>
            <li>{@html $t('legal.privacy.li2e')}</li>
            <li>{@html $t('legal.privacy.li2f')}</li>
            <li>{@html $t('legal.privacy.li2g')}</li>
            <li>{@html $t('legal.privacy.li2h')}</li>
        </ul>
    </section>
    <section>
        <h2>{$t('legal.privacy.h3')}</h2>
        <p>{@html $t('legal.privacy.p3')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h4')}</h2>
        <p>{@html $t('legal.privacy.p4')}</p>
        <p>{@html $t('legal.privacy.p4b')}</p>
        <p>{@html $t('legal.privacy.p4c')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h5')}</h2>
        <p>{@html $t('legal.privacy.p5')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h6')}</h2>
        <ul>
            <li>{@html $t('legal.privacy.li6a')}</li>
            <li>{@html $t('legal.privacy.li6b')}</li>
            <li>{@html $t('legal.privacy.li6c')}</li>
            <li>{@html $t('legal.privacy.li6d')}</li>
            <li>{@html $t('legal.privacy.li6e')}</li>
        </ul>
        <p>{@html $t('legal.privacy.p6')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h7')}</h2>
        <p>{@html $t('legal.privacy.p7')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h8')}</h2>
        <p>{@html $t('legal.privacy.p8')}</p>
    </section>
    <section>
        <h2>{$t('legal.privacy.h9')}</h2>
        <p>{@html $t('legal.privacy.p9')}</p>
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
