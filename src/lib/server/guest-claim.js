// src/lib/server/guest-claim.js
// Move everything an anonymous visitor played under their guest cookie onto
// their real member account when they sign in or sign up on the same browser.
// Covers all nine games (Smuggle, Sneakle, Vanish, Duel, Siege, Basta, Snowball, Miroir, Ruleta) without
// duplicating free purse seeds or breaking already-scored rooms.
/** @typedef {import('#lib/oulipo/types.js').Db} Db */

import { SIDE_BET } from '#lib/oulipo/duel-rules.js';
import { isAnonymousId } from './guest.js';
import { voidWagers } from './purse.js';
import { claimAnonymousBasta, claimAnonymousBastaReplays } from './basta.js';
import { claimAnonymousCustoms } from './customs.js';
import { claimAnonymousReplays, claimAnonymousSmuggle } from './smuggle.js';
import { claimAnonymousMiroir } from './miroir.js';
import { claimAnonymousRuleta } from './ruleta.js';
import { claimAnonymousSnowball } from './snowball.js';
import { claimAnonymousVanish, claimAnonymousVanishReplays } from './vanish.js';

/**
 * Move any Duel rounds, ledger rows, wagers, and net purse changes from
 * `guestId` onto `memberId`.
 * @param {Db} db
 * @param {string} guestId
 * @param {string} memberId
 */
async function claimAnonymousDuel(db, guestId, memberId) {
    // If both identities have an open 'writing' round on the same day, void
    // and drop the guest's unfinished one so the member never ends up with two.
    const { results: guestOpen } = await db
        .prepare(`SELECT id, duel_date FROM oulipo_duel_rounds WHERE user_id = ? AND status = 'writing'`)
        .bind(guestId)
        .all();
    for (const row of guestOpen ?? []) {
        const memberHas = await db
            .prepare(`SELECT 1 FROM oulipo_duel_rounds WHERE user_id = ? AND duel_date = ? AND status = 'writing' LIMIT 1`)
            .bind(memberId, String(row.duel_date))
            .first();
        if (memberHas) {
            await voidWagers(db, String(row.id), guestId);
            await db.prepare('DELETE FROM oulipo_duel_rounds WHERE id = ?').bind(String(row.id)).run();
        }
    }

    // Duels of a day both played: the guest's follow the member's, each keeping its
    // own place — the member's first stays the day's.
    const { results: shared } = await db
        .prepare(
            `SELECT g.duel_date AS day, MAX(m.duel_no) AS top
               FROM oulipo_duel_rounds g JOIN oulipo_duel_rounds m ON m.user_id = ? AND m.duel_date = g.duel_date
              WHERE g.user_id = ? GROUP BY g.duel_date`
        )
        .bind(memberId, guestId)
        .all();
    for (const row of shared ?? []) {
        await db
            .prepare('UPDATE oulipo_duel_rounds SET duel_no = duel_no + ? WHERE user_id = ? AND duel_date = ?')
            .bind(Number(row.top), guestId, String(row.day))
            .run();
    }
    await db.prepare('UPDATE oulipo_duel_rounds SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();
    await db.prepare('UPDATE duel_ledger SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();
    await db.prepare('UPDATE duel_wagers SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();

    // Purse: a new member inherits the guest purse wholesale; an existing member
    // inherits only the net gain/loss above the free starting seed.
    const guestPurse = await db.prepare('SELECT balance FROM duel_purse WHERE user_id = ?').bind(guestId).first();
    if (guestPurse) {
        const memberPurse = await db.prepare('SELECT balance FROM duel_purse WHERE user_id = ?').bind(memberId).first();
        if (!memberPurse) {
            await db.prepare('UPDATE duel_purse SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();
        } else {
            const delta = Number(guestPurse.balance) - SIDE_BET.startPurse;
            const next = Math.max(0, Number(memberPurse.balance) + delta);
            await db
                .prepare("UPDATE duel_purse SET balance = ?, updated_at = datetime('now') WHERE user_id = ?")
                .bind(next, memberId)
                .run();
            await db.prepare('DELETE FROM duel_purse WHERE user_id = ?').bind(guestId).run();
        }
    }
}

/**
 * Move a guest's Siege rooms and entries onto `memberId`. If the member is
 * already in the same room or round, keep the room's integrity intact.
 * @param {Db} db
 * @param {string} guestId
 * @param {string} memberId
 */
async function claimAnonymousSiege(db, guestId, memberId) {
    await db.prepare('UPDATE siege_rooms SET created_by = ? WHERE created_by = ?').bind(memberId, guestId).run();

    const { results: memberships } = await db
        .prepare('SELECT room_id FROM siege_members WHERE user_id = ?')
        .bind(guestId)
        .all();
    for (const row of memberships ?? []) {
        const roomId = String(row.room_id);
        try {
            await db
                .prepare('UPDATE siege_members SET user_id = ? WHERE room_id = ? AND user_id = ?')
                .bind(memberId, roomId, guestId)
                .run();
        } catch {
            await db.prepare('DELETE FROM siege_members WHERE room_id = ? AND user_id = ?').bind(roomId, guestId).run();
        }
    }

    const { results: entries } = await db
        .prepare('SELECT id, round_id, locked_at FROM siege_entries WHERE user_id = ?')
        .bind(guestId)
        .all();
    for (const row of entries ?? []) {
        const id = String(row.id);
        const roundId = String(row.round_id);
        try {
            await db
                .prepare('UPDATE siege_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberId, id, guestId)
                .run();
        } catch {
            // Both guest and member have an entry in this round.
            if (!row.locked_at) {
                await db.prepare('DELETE FROM siege_entries WHERE id = ? AND user_id = ?').bind(id, guestId).run();
            } else {
                const memberEntry = await db
                    .prepare('SELECT id, locked_at FROM siege_entries WHERE round_id = ? AND user_id = ?')
                    .bind(roundId, memberId)
                    .first();
                if (memberEntry && !memberEntry.locked_at) {
                    await db.prepare('DELETE FROM siege_entries WHERE id = ?').bind(String(memberEntry.id)).run();
                    await db
                        .prepare('UPDATE siege_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                        .bind(memberId, id, guestId)
                        .run();
                }
                // If both already locked, leave the guest row untouched so the scored round stays intact.
            }
        }
    }

    await db.prepare('DELETE FROM siege_join_misses WHERE user_id = ?').bind(guestId).run();
}

/**
 * Move a guest's rooms onto `memberId` — Sneakle's, Basta's and Miroir's,
 * which share the tables — with the Sneakle entries and picks, the Basta
 * sheets, and Miroir's lines, poems and votes. If
 * the member is already in the same room or round, keep the round's integrity
 * intact, as for the Siege.
 * @param {Db} db
 * @param {string} guestId
 * @param {string} memberId
 */
async function claimAnonymousSneak(db, guestId, memberId) {
    await db.prepare('UPDATE sneak_rooms SET created_by = ? WHERE created_by = ?').bind(memberId, guestId).run();
    // The room goes with whoever ran it.
    await db.prepare('UPDATE sneak_rooms SET host_id = ? WHERE host_id = ?').bind(memberId, guestId).run();

    const { results: memberships } = await db
        .prepare('SELECT room_id FROM sneak_members WHERE user_id = ?')
        .bind(guestId)
        .all();
    for (const row of memberships ?? []) {
        const roomId = String(row.room_id);
        try {
            await db
                .prepare('UPDATE sneak_members SET user_id = ? WHERE room_id = ? AND user_id = ?')
                .bind(memberId, roomId, guestId)
                .run();
        } catch {
            await db.prepare('DELETE FROM sneak_members WHERE room_id = ? AND user_id = ?').bind(roomId, guestId).run();
        }
    }

    const { results: entries } = await db
        .prepare('SELECT id, round_id, locked_at FROM sneak_entries WHERE user_id = ?')
        .bind(guestId)
        .all();
    for (const row of entries ?? []) {
        const id = String(row.id);
        const roundId = String(row.round_id);
        try {
            await db
                .prepare('UPDATE sneak_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberId, id, guestId)
                .run();
        } catch {
            // Both guest and member hold an entry in this round.
            if (!row.locked_at) {
                await db.prepare('DELETE FROM sneak_entries WHERE id = ? AND user_id = ?').bind(id, guestId).run();
            } else {
                const memberEntry = await db
                    .prepare('SELECT id, locked_at FROM sneak_entries WHERE round_id = ? AND user_id = ?')
                    .bind(roundId, memberId)
                    .first();
                if (memberEntry && !memberEntry.locked_at) {
                    await db.prepare('DELETE FROM sneak_entries WHERE id = ?').bind(String(memberEntry.id)).run();
                    await db
                        .prepare('UPDATE sneak_entries SET user_id = ? WHERE id = ? AND user_id = ?')
                        .bind(memberId, id, guestId)
                        .run();
                }
                // If both already locked, leave the guest row untouched so the scored round stays intact.
            }
        }
    }

    const { results: guesses } = await db
        .prepare('SELECT id FROM sneak_guesses WHERE user_id = ?')
        .bind(guestId)
        .all();
    for (const row of guesses ?? []) {
        try {
            await db
                .prepare('UPDATE sneak_guesses SET user_id = ? WHERE id = ? AND user_id = ?')
                .bind(memberId, String(row.id), guestId)
                .run();
        } catch {
            // The member already sent picks for the same piece; the round stays as it was scored.
        }
    }

    // The sheets a guest closed in the rooms of Basta, which are rooms of the same tables.
    const { results: sheets } = await db.prepare('SELECT id FROM basta_room_sheets WHERE user_id = ?').bind(guestId).all();
    for (const row of sheets ?? []) {
        try {
            await db.prepare('UPDATE basta_room_sheets SET user_id = ? WHERE id = ? AND user_id = ?').bind(memberId, String(row.id), guestId).run();
        } catch {
            // The member already has a sheet in this round; the table stays as it was made.
        }
    }

    // The lines, poems and votes a guest sent in the rooms of Miroir, which are rooms of the same tables.
    for (const table of ['miroir_room_lines', 'miroir_room_poems', 'miroir_room_votes']) {
        const { results } = await db.prepare(`SELECT id FROM ${table} WHERE user_id = ?`).bind(guestId).all();
        for (const row of results ?? []) {
            try {
                await db.prepare(`UPDATE ${table} SET user_id = ? WHERE id = ? AND user_id = ?`).bind(memberId, String(row.id), guestId).run();
            } catch {
                // The member already sent their own in this round; the round stays as it was played.
            }
        }
    }

    // The moves a guest made in the rooms of Ruleta, and the turns and the rounds that were theirs. Nothing of theirs can be twice the member's.
    await db.prepare('UPDATE ruleta_room_moves SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();
    await db.prepare('UPDATE ruleta_room_rounds SET turn_user = ? WHERE turn_user = ?').bind(memberId, guestId).run();
    await db.prepare('UPDATE ruleta_room_rounds SET winner = ? WHERE winner = ?').bind(memberId, guestId).run();
}

/**
 * Adopt every anonymous play from `guestId` onto `memberId`.
 * @param {Db} db
 * @param {string} guestId
 * @param {string} memberId
 */
export async function claimAnonymousWork(db, guestId, memberId) {
    if (!guestId || !memberId || guestId === memberId || !isAnonymousId(guestId)) return;
    await claimAnonymousSmuggle(db, guestId, memberId);
    await claimAnonymousReplays(db, guestId, memberId);
    await claimAnonymousVanish(db, guestId, memberId);
    await claimAnonymousVanishReplays(db, guestId, memberId);
    await claimAnonymousSnowball(db, guestId, memberId);
    await claimAnonymousMiroir(db, guestId, memberId);
    await claimAnonymousRuleta(db, guestId, memberId);
    await claimAnonymousCustoms(db, guestId, memberId);
    await claimAnonymousDuel(db, guestId, memberId);
    await claimAnonymousSiege(db, guestId, memberId);
    await claimAnonymousSneak(db, guestId, memberId);
    await claimAnonymousBasta(db, guestId, memberId);
    await claimAnonymousBastaReplays(db, guestId, memberId);
    await claimAnonymousClock(db, guestId, memberId);
}

/**
 * A guest's clocks go with their play to the member; where the member has
 * one open for the same round already, the guest's is closed. The guest's
 * page is no longer in the voice of any room: its row goes, as a page that
 * left. Nothing here may keep a member from being signed in.
 * @param {Db} db @param {string} guestId @param {string} memberId
 */
async function claimAnonymousClock(db, guestId, memberId) {
    try {
        await db
            .prepare(
                `UPDATE writing_clocks SET done_at = ? WHERE user_id = ? AND done_at IS NULL
                  AND EXISTS (SELECT 1 FROM writing_clocks AS mine WHERE mine.user_id = ? AND mine.done_at IS NULL AND mine.game = writing_clocks.game AND mine.round_key = writing_clocks.round_key)`
            )
            .bind(Date.now(), guestId, memberId)
            .run();
        await db.prepare('UPDATE writing_clocks SET user_id = ? WHERE user_id = ?').bind(memberId, guestId).run();
        await db.prepare('DELETE FROM room_voice WHERE user_id = ?').bind(guestId).run();
    } catch (error) {
        console.warn('[guest claim] the clocks were not moved:', error instanceof Error ? error.message : error);
    }
}
