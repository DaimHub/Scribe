// One-off: merge two diverged Scribe databases (+ their audio) into the KB vault
// `<kb>/.scribe/`. Run with BOTH apps CLOSED, BEFORE launching the rebuilt app
// (so the in-app auto-relocate sees the vault already exists and stays out of the
// way). Needs Node 22+ for `node:sqlite`; the system `node` may be older, so run
// it through Electron's bundled Node:
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/merge-into-vault.mjs [<kb-folder>]
//
// Seeds the vault from the packaged DB (the richer audio set), then unions the
// dev DB into it: tags merged by name, voice "me" de-duplicated, autoincrement
// tasks rekeyed, positions renumbered, FTS rebuilt. Non-destructive: source DBs
// + audio are copied (left in place); any pre-existing vault DB is backed up.
//
// Tables have identical columns across both DBs, but columns are introspected
// (intersection) so the script stays correct if a schema drifts.

import { DatabaseSync } from "node:sqlite";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { homedir } from "node:os";

const KB = process.argv[2];
if (!KB) {
  console.error(
    "Usage: node scripts/merge-into-vault.mjs <path-to-kb-folder>",
  );
  process.exit(1);
}
const SUPPORT = path.join(homedir(), "Library", "Application Support");
// If the in-app auto-relocate already ran for an instance, its live DB was
// renamed to scribe.pre-vault.bak — fall back to that so no data is missed.
const pick = (p) =>
  existsSync(p)
    ? p
    : existsSync(`${p}.pre-vault.bak`)
      ? `${p}.pre-vault.bak`
      : p;
// Source paths default to the real per-instance stores; env overrides let this
// be dry-run against throwaway copies.
const PACKAGED_DB =
  process.env.MERGE_PACKAGED_DB ||
  pick(path.join(SUPPORT, "Scribe", "data", "scribe.db"));
const PACKAGED_MEDIA =
  process.env.MERGE_PACKAGED_MEDIA || path.join(SUPPORT, "Scribe", "meetings");
const DEV_DB =
  process.env.MERGE_DEV_DB ||
  pick(path.join(SUPPORT, "Electron", "data", "scribe.db"));
const DEV_MEDIA =
  process.env.MERGE_DEV_MEDIA || path.join(SUPPORT, "Electron", "meetings");

const SCRIBE_DIR = path.join(KB, ".scribe");
const VAULT_DB = path.join(SCRIBE_DIR, "scribe.db");
const VAULT_MEDIA = path.join(SCRIBE_DIR, "media");

const log = (...a) => console.log("[merge]", ...a);
const ts = new Date().toISOString().replace(/[:.]/g, "-");

if (!existsSync(KB)) throw new Error(`KB folder not found: ${KB}`);
if (!existsSync(PACKAGED_DB))
  throw new Error(`packaged DB not found: ${PACKAGED_DB}`);
mkdirSync(SCRIBE_DIR, { recursive: true });
mkdirSync(VAULT_MEDIA, { recursive: true });

// Checkpoint WAL on the sources so file copies are consistent.
for (const d of [PACKAGED_DB, DEV_DB]) {
  if (!existsSync(d)) continue;
  try {
    const s = new DatabaseSync(d);
    s.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    s.close();
  } catch {
    /* best effort */
  }
}

// Back up an existing vault DB, then (re)seed from packaged. Re-seeding makes the
// script idempotent: each run = packaged + dev-once (prior merges are replaced;
// the backup preserves them).
if (existsSync(VAULT_DB)) {
  const bak = `${VAULT_DB}.bak-${ts}`;
  copyFileSync(VAULT_DB, bak);
  log("backed up existing vault DB →", bak);
}
copyFileSync(PACKAGED_DB, VAULT_DB);
// Drop any stale WAL/SHM (e.g. from an earlier in-app auto-relocate) so the
// freshly-seeded DB isn't paired with a mismatched write-ahead log.
for (const suf of ["-wal", "-shm"]) {
  try {
    rmSync(VAULT_DB + suf, { force: true });
  } catch {
    /* none present */
  }
}
log("seeded vault from packaged DB");

const copyMedia = (srcRoot) => {
  if (!existsSync(srcRoot)) return 0;
  let n = 0;
  for (const id of readdirSync(srcRoot)) {
    const to = path.join(VAULT_MEDIA, id);
    if (existsSync(to)) continue;
    cpSync(path.join(srcRoot, id), to, { recursive: true });
    n++;
  }
  return n;
};
log("copied packaged audio dirs:", copyMedia(PACKAGED_MEDIA));
log("copied dev audio dirs:", copyMedia(DEV_MEDIA));

const db = new DatabaseSync(VAULT_DB);
db.exec("PRAGMA foreign_keys=OFF;");

const rewriteWav = (oldRoot, newRoot) => {
  db.prepare(
    "UPDATE meetings SET mic_wav_path=replace(mic_wav_path,?,?) WHERE mic_wav_path LIKE ?",
  ).run(oldRoot, newRoot, `${oldRoot}%`);
  db.prepare(
    "UPDATE meetings SET sys_wav_path=replace(sys_wav_path,?,?) WHERE sys_wav_path LIKE ?",
  ).run(oldRoot, newRoot, `${oldRoot}%`);
};
rewriteWav(PACKAGED_MEDIA, VAULT_MEDIA);

if (existsSync(DEV_DB)) {
  db.exec(`ATTACH '${DEV_DB.replace(/'/g, "''")}' AS dev;`);

  // Columns present in BOTH main and dev (preserves order from main).
  const cols = (t) => {
    const m = db
      .prepare(`SELECT name FROM pragma_table_info('${t}')`)
      .all()
      .map((r) => r.name);
    const d = new Set(
      db
        .prepare(`SELECT name FROM pragma_table_info('${t}','dev')`)
        .all()
        .map((r) => r.name),
    );
    return m.filter((c) => d.has(c));
  };
  const qList = (cs) => cs.map((c) => `"${c}"`).join(",");
  const placeholders = (cs) => cs.map(() => "?").join(",");
  // Insert every dev row of `table`, optionally remapping fields per row.
  const mergeRows = (table, { ignore = true, omitId = false, map } = {}) => {
    let cs = cols(table);
    if (omitId) cs = cs.filter((c) => c !== "id");
    const ins = db.prepare(
      `INSERT ${ignore ? "OR IGNORE " : ""}INTO ${table} (${qList(cs)}) VALUES (${placeholders(cs)})`,
    );
    let n = 0;
    for (const r of db.prepare(`SELECT * FROM dev.${table}`).all()) {
      const row = map ? map({ ...r }) : r;
      ins.run(...cs.map((c) => row[c]));
      n++;
    }
    return n;
  };

  db.exec("BEGIN;");
  try {
    // a. tags — merge by unique name; build dev→vault id map.
    const tagMap = new Map();
    const findTag = db.prepare("SELECT id FROM tags WHERE name=?");
    const tagCols = cols("tags");
    const insTag = db.prepare(
      `INSERT INTO tags (${qList(tagCols)}) VALUES (${placeholders(tagCols)})`,
    );
    for (const t of db.prepare("SELECT * FROM dev.tags").all()) {
      const hit = findTag.get(t.name);
      if (hit) {
        tagMap.set(t.id, hit.id);
      } else {
        insTag.run(...tagCols.map((c) => t[c]));
        tagMap.set(t.id, t.id);
      }
    }

    // b. voice library + centroids (uuid PKs), then keep exactly one is_me.
    mergeRows("voice_library");
    mergeRows("voice_centroids");
    const me = db
      .prepare("SELECT id FROM voice_library WHERE is_me=1 ORDER BY rowid")
      .all();
    for (let i = 1; i < me.length; i++)
      db.prepare("UPDATE voice_library SET is_me=0 WHERE id=?").run(me[i].id);

    // d. folders — remap auto_tag_id via tagMap.
    mergeRows("folders", {
      map: (r) => {
        if (r.auto_tag_id != null)
          r.auto_tag_id = tagMap.get(r.auto_tag_id) ?? null;
        return r;
      },
    });

    // e. meetings (uuid PK), then rewrite dev wav paths → vault.
    mergeRows("meetings");
    rewriteWav(DEV_MEDIA, VAULT_MEDIA);

    // f. transcript segments + speaker rosters (composite PK on meeting_id).
    mergeRows("transcripts");
    mergeRows("speakers");

    // g. meeting↔tag links — remap tag_id.
    mergeRows("meeting_tags", {
      map: (r) => ({ ...r, tag_id: tagMap.get(r.tag_id) ?? r.tag_id }),
    });

    // h. tasks / personal_tasks — rekey by omitting the autoincrement id
    //    (nothing FK-references them, so fresh ids are safe).
    mergeRows("tasks", { ignore: false, omitId: true });
    mergeRows("personal_tasks", { ignore: false, omitId: true });

    // i. calendar accounts + events.
    mergeRows("calendar_accounts");
    mergeRows("calendar_events");

    // (kb_notes intentionally NOT merged — the app rebuilds it from the KB files
    //  on launch; the seed copy's rows already point at the shared KB.)

    // Renumber positions per-parent so the two DBs' independent 0..n don't clash.
    db.exec(`
      WITH ord AS (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY IFNULL(parent_id,'') ORDER BY position, created_at_ms, id
        ) - 1 AS rn FROM folders)
      UPDATE folders SET position = (SELECT rn FROM ord WHERE ord.id = folders.id);`);
    db.exec(`
      WITH ord AS (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY IFNULL(folder_id,'') ORDER BY position, started_at_ms, id
        ) - 1 AS rn FROM meetings)
      UPDATE meetings SET position = (SELECT rn FROM ord WHERE ord.id = meetings.id);`);

    // Rebuild FTS from the merged transcripts (standard, non-external FTS5).
    db.exec("DELETE FROM transcripts_fts;");
    db.exec(
      "INSERT INTO transcripts_fts(meeting_id, segment_idx, text) SELECT meeting_id, segment_idx, text FROM transcripts;",
    );

    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    db.close();
    throw e;
  }
  db.exec("DETACH dev;");
}

db.exec("PRAGMA foreign_keys=ON;");
const fk = db.prepare("PRAGMA foreign_key_check").all();
if (fk.length) console.error("[merge] ⚠️ FK violations:", fk.slice(0, 20));
else log("FK check clean ✅");

for (const t of [
  "meetings",
  "tasks",
  "tags",
  "voice_library",
  "transcripts",
  "calendar_events",
]) {
  log(`${t}:`, db.prepare(`SELECT count(*) c FROM ${t}`).get().c);
}
log(
  "voice rows with is_me=1:",
  db.prepare("SELECT count(*) c FROM voice_library WHERE is_me=1").get().c,
);
db.close();
log("done →", VAULT_DB);
log(
  "Sources left untouched as backups:",
  PACKAGED_DB,
  existsSync(DEV_DB) ? `+ ${DEV_DB}` : "",
);
