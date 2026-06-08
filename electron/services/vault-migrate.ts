import { app } from "electron";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getKbCompanyPathSync } from "./vault-paths.js";

/**
 * One-time relocation of an existing per-instance userData DB + audio into the
 * KB vault (`<kb>/.scribe/`). Idempotent and SYNC so it can run inside `initDb()`
 * before the DB is opened.
 *
 * Bails if no KB is configured, or if the vault DB already exists. The original
 * userData DB is COPIED (not moved), so it stays as a safety net; audio dirs are
 * moved. Crucially it rewrites the stored ABSOLUTE wav paths to the new media
 * location — whisper.ts / audio-mix.ts read those from the DB when
 * re-transcribing / re-diarizing, so a stale path would break re-processing.
 */
export function relocateToVaultOnceSync(): void {
  const kb = getKbCompanyPathSync();
  if (!kb) return; // no vault target yet (no-KB state)
  const scribeDir = path.join(kb, ".scribe");
  const vaultDb = path.join(scribeDir, "scribe.db");
  if (existsSync(vaultDb)) return; // already migrated

  const userData = app.getPath("userData");
  const oldDb = path.join(userData, "data", "scribe.db");
  if (!existsSync(oldDb)) return; // fresh install — nothing to carry over

  const vaultMedia = path.join(scribeDir, "media");
  mkdirSync(vaultMedia, { recursive: true });

  // Checkpoint WAL into the main file so a single copy is consistent.
  try {
    const src = new DatabaseSync(oldDb);
    src.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    src.close();
  } catch {
    /* best effort */
  }
  copyFileSync(oldDb, vaultDb);

  // Move per-meeting audio dirs into the vault (rename; cp+rm across volumes).
  const oldMedia = path.join(userData, "meetings");
  if (existsSync(oldMedia)) {
    for (const id of readdirSync(oldMedia)) {
      const from = path.join(oldMedia, id);
      const to = path.join(vaultMedia, id);
      if (existsSync(to)) continue;
      try {
        renameSync(from, to);
      } catch {
        try {
          cpSync(from, to, { recursive: true });
          rmSync(from, { recursive: true, force: true });
        } catch (err) {
          console.warn("vault relocate: could not move audio", id, err);
        }
      }
    }
  }

  // Rewrite the stored absolute wav paths (old userData media → vault media).
  try {
    const db = new DatabaseSync(vaultDb);
    db.prepare(
      "UPDATE meetings SET mic_wav_path = replace(mic_wav_path, ?, ?) WHERE mic_wav_path LIKE ?",
    ).run(oldMedia, vaultMedia, oldMedia + "%");
    db.prepare(
      "UPDATE meetings SET sys_wav_path = replace(sys_wav_path, ?, ?) WHERE sys_wav_path LIKE ?",
    ).run(oldMedia, vaultMedia, oldMedia + "%");
    db.close();
  } catch (err) {
    console.warn("vault relocate: wav-path rewrite failed", err);
  }

  // Rename the source DB → safety-net backup. This also makes relocation fire
  // ONCE EVER (the `!existsSync(oldDb)` guard above), so later switching to a
  // different KB opens that vault fresh instead of re-copying this stale DB.
  try {
    renameSync(oldDb, oldDb + ".pre-vault.bak");
  } catch {
    /* non-fatal */
  }
}
