<!-- src/lib/components/RoomMembers.svelte
     Everyone in a room, in the order they entered it: a pip, the name they
     go by, and what they are doing in the round. Whoever runs the room may
     act on any other from their row: hand the room to them, or take them out.
     Anybody may report any other from their row, whoever runs the room among
     them. The rooms of Sneakle and of Basta show the same list. -->
<script>
    import { fill, t } from '#lib/i18n/index.js';
    import { reportPlayer, reportable } from '#lib/report.svelte.js';

    /** One member of the room as the list shows them: `state` is said in words, and empty where nothing is to say. */
    /** @typedef {{ userId: string, name: string, host: boolean, mine: boolean, here: boolean, state: string, locked?: boolean, done?: boolean }} RoomMember */
    /** @typedef {{ userId: string, name: string }} Who */

    /**
     * `members` come as the room's view gives them. `runs` says whether the
     * one looking runs the room, and so may act on the others.
     * @type {{ members: RoomMember[], runs: boolean, busy?: string, label?: string, onhand?: (who: Who) => void, onkick?: (who: Who) => void }}
     */
    let { members, runs, busy = '', label = 'sneak.players', onhand, onkick } = $props();

    /** Whether a player may be reported: only on a Worker that holds the address reports go to. */
    const tell = $derived(reportable());
</script>

{#if members.length}
    <ul class="players" aria-label={$t(label)}>
        {#each members as member (member.userId)}
            <li class:locked={member.locked} class:done={member.done} class:mine={member.mine} class:gone={!member.here}>
                <span class="pip" aria-hidden="true"></span>
                <span class="name">
                    {member.name}
                    {#if member.mine}<small> · {$t('duel.you')}</small>{/if}
                    {#if member.host}<small class="runs"> · {$t('sneak.runs')}</small>{/if}
                    {#if tell && !member.mine}
                        <button class="text-link report-touch" type="button" onclick={() => reportPlayer(member)} aria-label={fill($t('report.player_named'), { name: member.name })}> · {$t('report.touch')}</button>
                    {/if}
                </span>
                <span class="state">{member.state}</span>
                {#if runs && !member.mine}
                    <span class="hold">
                        <button class="btn-secondary small" type="button" onclick={() => onhand?.(member)} disabled={busy !== ''} aria-label={fill($t('sneak.hand_named'), { name: member.name })}>
                            <span class="said">{$t('sneak.hand')}</span><span class="brief" aria-hidden="true">{$t('sneak.hand_short')}</span>
                        </button>
                        <button class="btn-secondary small" type="button" onclick={() => onkick?.(member)} disabled={busy !== ''} aria-label={fill($t('sneak.kick_named'), { name: member.name })}>
                            <span class="said">{$t('sneak.kick')}</span><span class="brief" aria-hidden="true">{$t('sneak.kick_short')}</span>
                        </button>
                    </span>
                {/if}
            </li>
        {/each}
    </ul>
{/if}

<style>
    .players {
        list-style: none;
        margin: 1.1rem 0 0;
        padding: 0;
        display: grid;
        gap: 0.3rem;
    }
    .players li {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 0.35rem 0.65rem;
        padding: 0.45rem 0.7rem;
        border-radius: 10px;
        color: var(--text);
        font-size: 0.97rem;
    }
    /* On a wide page, what whoever runs the room may do stands at the end of the row; on a narrow one, under it. */
    @media (min-width: 700px) {
        .players li {
            grid-template-columns: auto minmax(0, 1fr) auto auto;
        }
    }
    .hold {
        grid-column: 2 / -1;
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
    }
    @media (min-width: 700px) {
        .hold {
            grid-column: auto;
            justify-self: end;
        }
    }
    /* On a phone the two say it in a word, so that both fit under a name on one line; their full names stay for whoever hears them. */
    .brief {
        display: none;
    }
    @media (max-width: 479px) {
        .said {
            display: none;
        }
        .brief {
            display: inline;
        }
    }
    .players li.mine {
        background: var(--accent-bg);
        font-weight: 700;
    }
    /* Whose page has not asked after the room for a while. */
    .players li.gone:not(.mine) .name {
        color: var(--text-muted);
    }
    .players .runs {
        color: var(--accent);
        font-weight: 700;
    }
    /* The touch that reports a player: a small word after their name, in the ink of what is quiet. */
    .players .report-touch {
        padding: 0 0.1rem;
        font-size: 0.8rem;
        font-weight: 600;
    }
    .pip {
        width: 0.7rem;
        height: 0.7rem;
        border-radius: 50%;
        background: var(--text-muted);
    }
    .players li.locked .pip {
        background: var(--hit);
    }
    .players li.done .pip {
        background: var(--bee);
    }
    .state {
        color: var(--text-dim);
        font-size: 0.86rem;
        font-weight: 600;
    }
    .players li.locked .state {
        color: var(--hit);
    }
</style>
