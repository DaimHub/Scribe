---
name: scribe-mcp
description: Use whenever the user asks about a Scribe meeting — listing recent meetings, finding one by topic or date, reading a transcript, getting an existing AI summary, extracting action items / décisions across meetings, looking up a known speaker, OR editing a meeting (rewriting summary, writing the key points / scratch pad, adding/checking/deleting action items, tagging, renaming title or speakers — gated by the user's mcp_allow_writes toggle). Scribe is the user's local meeting recorder (Electron + Next.js, transcript via whisperX, notes via local or remote LLM). Data is exposed via the local MCP server "scribe" (prefix `mcp__scribe__` — read tools always available, write tools gated by mcp_allow_writes). Meeting notes are file-native: write tools edit the Markdown note files in the user's knowledge base (the source of truth), not just SQLite. Triggers (FR/EN) — réunion, meeting, daily, standup, stand-up, daily stand-up, daily standup, transcription, transcript, résumé, summary, réécris le résumé, rewrite the summary, notes de réunion, action item, action items, ajoute une tâche, add a task, marque comme fait, mark as done, tâches, décisions, decisions, tague, tag this meeting, renomme, rename, intervenants, participants, speakers, voice library, bibliothèque vocale, Scribe, my meetings, mes réunions, dernière réunion, last meeting, today's meeting, réunion d'aujourd'hui, what did we decide, qu'est-ce qu'on a décidé, qu'est-ce qu'on a dit sur, action items ouvertes, open action items, points clés, key points, bullets, bullet points, TL;DR, synthèse en bullet points, scratch pad, scratchpad, bloc-notes, brouillon, notes perso, ajoute aux points clés, écris dans le bloc-notes, set bullets, set scratchpad.
---

# Scribe MCP — accès aux réunions de l'utilisateur

L'utilisateur utilise **Scribe**, son enregistreur de réunions local (Electron + Next.js, transcription whisperX, diarisation pyannote, notes via LLM bundled ou Anthropic). Toute sa donnée — réunions, transcripts, résumés, tâches, bibliothèque vocale — est exposée par le **serveur MCP local "scribe"** (préfixe `mcp__scribe__`).

## Règle d'or

**Si la question concerne une réunion**, utilise les outils MCP `scribe` avant tout. Ne demande pas confirmation pour les outils en lecture seule. Pour du jargon métier présent dans la transcription, **combine avec la/les skill(s) de domaine de la base de connaissance** (si elle en embarque une — p. ex. une skill décrivant le vocabulaire métier de l'utilisateur) pour traduire les termes correctement.

## Outils disponibles

### Lecture (toujours disponible)

| Outil | Quand l'utiliser |
|---|---|
| `mcp__scribe__list_meetings` | Lister les réunions récentes ou filtrer par plage de dates. **Toujours commencer par là** quand l'utilisateur ne donne pas d'id. Args : `from_ms`, `to_ms`, `limit` (défaut 100). |
| `mcp__scribe__search_meetings` | Recherche full-text dans les transcripts (FTS5, supporte `"phrase exacte"`, `AND/OR/NOT`, `prefix*`). À utiliser quand l'utilisateur référence une réunion par sujet plutôt que par date. Retourne un snippet entouré de `«…»`. |
| `mcp__scribe__get_meeting` | Métadonnées d'une réunion : titre, statut, speakers (avec confidence diarisation), tags, événement Google Calendar lié, **plus les points clés (`key_points`) et le bloc-notes (`scratchpad`) au niveau racine** — lus depuis la note `.md` file-native, pas la DB. **Ne contient pas le transcript** — appelle `get_transcript` séparément ; le résumé complet est dans `get_summary`. |
| `mcp__scribe__get_meetings` | **Bulk** : récupère métadonnées + résumé pour plusieurs réunions en un seul appel (`ids: string[]`, max 50). À utiliser après `search_meetings` quand tu veux les infos de plusieurs hits, ou pour comparer N dailies. Les ids inconnus sont retournés avec `found: false` (pas d'exception). |
| `mcp__scribe__get_transcript` | Transcript complet, format `segments` (défaut, structuré) ou `plain` (`[mm:ss] Speaker: text`). Les noms sont déjà résolus via la voice library quand possible. Attention : 2h de réunion = beaucoup de segments — ne le lis que si nécessaire. |
| `mcp__scribe__get_summary` | Résumé IA déjà généré (executive_summary, full_summary, sections, decisions). Retourne `null` si `has_summary === false`. *Pour plusieurs réunions, préfère `get_meetings` qui inclut déjà le résumé.* |
| `mcp__scribe__get_action_items` | Tâches extraites, agrégeables sur plusieurs réunions. Args : `meeting_id?`, `open_only?`, `since_ms?`, `limit?` (200 max 500). Action items **file-native** : chaque item retourne `meeting_id` + **`index`** (position 0-based dans la liste de la réunion = **l'identité** attendue par `set_action_items_done` / `delete_action_items` / `update_action_items`), `text`, `done`, `assignee` (nom résolu ou `null`), `priority` (0-3), `due` (`YYYY-MM-DD` ou `null`), `meeting_title`, `meeting_started_at_ms`. *(Les todos perso non liés à une réunion sont sur `list_personal_tasks`, pas ici.)* |
| `mcp__scribe__list_people` | Personnes connues dans la voice library (speakers liés cross-meeting). |
| `mcp__scribe__get_person` | Détails sur une personne : nom, dernier passage entendu, réunions récentes où elle a parlé. |
| `mcp__scribe__list_personal_tasks` | Todos **perso** de l'utilisateur — la liste globale NON liée à une réunion (vue "Tâches perso", file-native dans `perso/Tasks.md`). Args : `open_only?`. Retourne `index` (0-based, identité pour update/delete), `text`, `done`, `due`. Pour les action items d'une réunion → `get_action_items`. |

### Écriture (gate `mcp_allow_writes`, désactivée par défaut)

Toutes les écritures sont **gatées** par le toggle "Autoriser Claude à modifier" dans **Scribe → Settings → Intégration Claude**. Si le gate est OFF, chaque appel d'écriture renvoie une erreur claire indiquant à l'utilisateur où l'activer. Chaque appel (autorisé, refusé, ou en erreur) est tracé dans `${userData}/logs/mcp.log` (JSON-line par opération avec `ts`, `tool`, `args`, `status`, `durationMs`).

**🚨 RÈGLE BULK** : tous les outils de plusieurs items prennent **un tableau** et s'exécutent en **une seule opération atomique** (transaction SQLite ou écriture `.md` unique — tout passe ou tout est rollback). **NE JAMAIS boucler côté Claude** — un seul appel suffit pour N items. Si l'un des items échoue, aucun n'est appliqué.

| Outil | Quand l'utiliser |
|---|---|
| `mcp__scribe__set_summary` | Réécrire intégralement le résumé d'une réunion (par exemple après l'avoir enrichi avec le jargon métier depuis la base de connaissance). Schéma fixe : `executive_summary[]`, `full_summary`, `sections[]?`, `decisions[]?`. **Les champs prose acceptent du markdown GFM** (`full_summary`, `sections[].content`, `decisions[]`, `executive_summary[].detail`) ; `topic` et `title` restent en texte brut. `generated_at_ms` est ajouté automatiquement. **Étape terminale du traitement via MCP** : bascule aussi le statut → `done` et tamponne le badge `Claude · MCP` dans `pipeline.notes` (même état final que la passe « Process meeting » de l'app) — une réunion résumée ainsi n'apparaît plus comme non traitée (coincée en `diarized`). |
| `mcp__scribe__set_bullets` | Remplacer les **points clés** (le TL;DR en puces de l'onglet "Points clés"). Args : `meeting_id`, `bullets: string[]` (puces courtes, une ligne chacune, markdown inline OK, **pas de `•` en préfixe** ; tableau vide = efface). Stocké **séparément du résumé** — ne touche ni `executive_summary` ni les autres champs (utilise `set_summary` pour ceux-là). Idéal pour (re)générer les points clés d'une réunion déjà résumée **sans relancer toute la passe de notes** : lis `get_summary`, condense en 4-8 puces, écris. |
| `mcp__scribe__set_scratchpad` | Remplacer le **bloc-notes** libre (onglet "Bloc-notes"). Markdown brut, **propriété de l'utilisateur** — jamais généré par le pipeline. Args : `meeting_id`, `text` (contenu complet ; chaîne vide = efface). **Écrase tout** : pour ajouter sans perdre l'existant, lis d'abord `get_meeting` (champ `scratchpad`) et renvoie le texte combiné. |
| `mcp__scribe__set_meeting_title` | Renommer une réunion. Idéal pour remplacer "Untitled meeting" par un titre dérivé du contenu. |
| `mcp__scribe__add_action_items` | **Bulk** : ajouter 1 à 100 tâches à une réunion. Args : `meeting_id`, `items: [{text, assignee_speaker_id?}]`. Toujours passer un tableau — même pour 1 item (`items: [{text: "..."}]`). |
| `mcp__scribe__set_action_items_done` | **Bulk** : cocher/décocher les tâches d'**une** réunion. Args : `meeting_id`, `updates: [{index, done}]` — l'`index` 0-based vient de `get_action_items`. |
| `mcp__scribe__update_action_items` | **Bulk** : modifier les champs des action items d'**une** réunion (par `index`). Args : `meeting_id`, `updates: [{index, text?, done?, priority?(0-3), due_at_ms?(epoch ms, `null` efface → stocké `YYYY-MM-DD`), assignee?(**NOM** affiché, `null` désassigne)}]`. Champs omis = inchangés. Pour un simple cochage, `set_action_items_done` suffit. |
| `mcp__scribe__delete_action_items` | **Bulk** : supprimer définitivement les tâches d'**une** réunion. Args : `meeting_id`, `indices: number[]` (0-based). ⚠️ Les index se **décalent** après suppression → supprime tout en **un seul appel** (géré correctement). Pas d'undo — préfère `set_action_items_done(done: true)` quand l'utilisateur "ferme" plutôt que "supprime". |
| `mcp__scribe__tag_meeting` | **Bulk** : attacher 1 à 20 tags à une réunion. Args : `meeting_id`, `tag_names: string[]`. Crée les tags manquants (match case-insensitive). Idempotent. |
| `mcp__scribe__untag_meeting` | **Bulk** : détacher 1 à 20 tags d'une réunion. Args : `meeting_id`, `tag_ids: string[]`. |
| `mcp__scribe__rename_speakers` | **Bulk** : renommer 1 à 50 speakers à travers une ou plusieurs réunions. Args : `renames: [{meeting_id, speaker_id, display_name}]`. Local à chaque réunion (pour propager cross-meeting via la voice library, l'utilisateur le fait dans Settings → Speakers). |
| `mcp__scribe__add_personal_tasks` | **Bulk** : ajouter des todos **perso** (non liés à une réunion → `perso/Tasks.md`). Args : `items: [{text, due_at_ms?}]`. |
| `mcp__scribe__update_personal_tasks` | **Bulk** : modifier des todos perso par `index` (depuis `list_personal_tasks`). Args : `updates: [{index, done?, text?, due_at_ms?(null efface)}]`. |
| `mcp__scribe__delete_personal_tasks` | **Bulk** : supprimer des todos perso par `index` (0-based). Args : `indices: number[]`. ⚠️ Les index se décalent après suppression → un seul appel. |

**Modèle file-native (où atterrissent les écritures)** : les notes de réunion (résumé/body, points clés, **action items**, **bloc-notes**, tags, titre, participants, visibilité, lien calendrier) sont des **fichiers Markdown + front-matter YAML** dans la KB de l'utilisateur (`company/` partagé, `perso/` local) = **la source de vérité**. SQLite ne contient **plus aucun contenu de note** : tout est dans le `.md`. Les todos **perso** sont aussi file-native (fichier `perso/Tasks.md`, local). Les outils d'écriture « notes » écrivent **directement le `.md`** (et rafraîchissent l'index SQLite `kb_notes`) — donc **ça marche même app fermée**, sans dépendre d'une réconciliation. Le MCP **ne fait aucun git** : c'est l'outillage git de l'utilisateur (ou Obsidian) qui versionne les fichiers. Restent en **SQLite local** (jamais dans les fichiers partagés) : les métadonnées + statut de réunion, les transcripts + FTS, la bibliothèque vocale, l'arbre de dossiers de la sidebar, le calendrier, et l'**index `kb_notes`** (couche de requête, reconstructible depuis les fichiers).

**Important sur la live UI** : l'app Electron lit ses vues au chargement. Si l'utilisateur a une réunion **ouverte** au moment où tu écris, **la UI ne se rafraîchit pas live** — il devra rouvrir la réunion ou recharger la liste. Préviens-le ("Réécrit dans la note. Recharge la réunion dans l'app pour voir le résultat").

## Workflows fréquents

### "Résume la réunion d'aujourd'hui" / "le daily de ce matin"

1. `list_meetings` avec `from_ms` = début de la journée locale (00:00) et `to_ms` = maintenant.
2. Repère la réunion (par titre ou heure).
3. Si `has_summary === true` → `get_summary` (rapide, déjà rédigé).
4. Si non, ou si l'utilisateur veut une vue plus riche : `get_transcript` (format `plain`) puis rédige en t'appuyant sur **la skill de domaine de la KB** (si présente) pour le jargon.

### "Qu'est-ce qu'on a décidé sur X" / "trouve la réunion où on a parlé de Y"

1. `search_meetings` avec la query (préfère les phrases exactes pour les acronymes / termes composés : `"design review"`, `"go-live"`).
2. Sur les hits : `get_summary` ou `get_transcript` selon ce que l'utilisateur veut.
3. Cite la réunion source (titre + date) et un timestamp `[mm:ss]` si tu cites le transcript verbatim.

### "Mes action items ouvertes cette semaine"

1. `get_action_items` avec `open_only: true` et `since_ms` = il y a 7 jours (`Date.now() - 7*24*3600*1000`).
2. Regroupe par `assignee` ou par `meeting_title` selon ce qui aide le plus.
3. Items où `assignee === null` sont les "Unassigned" — flag-les comme à clarifier.

### "Compare les deux derniers dailies"

1. `list_meetings` filtré sur les standups (titre contient `daily` / `stand`).
2. `get_summary` sur les deux (préfère résumé existant si possible).
3. Diff par section : ce qui a bougé, nouvelles décisions, action items reportées.

### "Qui parle souvent dans mes réunions"

1. `list_people` → liste avec `n_meetings`.
2. `get_person({ id })` pour les noms qui intéressent l'utilisateur → `last_meeting` + `meetings[]`.

## Combiner avec une skill de domaine (KB)

Quand une réunion mentionne du jargon métier spécifique, **lis aussi la base de connaissance** (le dossier KB de l'utilisateur) **avant** de rédiger un résumé enrichi. Si la KB embarque une skill de domaine, elle te donne les fichiers à consulter par domaine. Le combo qui marche :

1. `get_transcript` (format `plain`) pour la matière brute.
2. Skill de domaine (si présente) → glossaire + note(s) pertinente(s).
3. Rédige les notes en utilisant les termes canoniques du métier plutôt que des approximations phonétiques.
4. Si une décision touche une note de la KB, propose à l'utilisateur d'ajouter une note de décision ou de mettre à jour la note concernée.

## Format des données

### Timestamps
Tous les champs `*_ms` sont en **epoch milliseconds (UTC)**. Raisonne dans le fuseau **local** de l'utilisateur. Pour `from_ms` "aujourd'hui à 00h" : utilise l'heure locale convertie en UTC, ou simplement `new Date().setHours(0,0,0,0)`.

### Statuts de réunion
- `recording` / `recorded` : enregistrement en cours ou tout juste terminé (pas de transcript).
- `transcribing` : transcription en cours (ou bloquée — cf. note plus bas).
- `transcribed` / `diarized` : transcript prêt, pas encore de résumé.
- `done` : transcript + résumé prêts (`has_summary === true`). Atteint par la passe « Process meeting » de l'app **ou** par un `set_summary` via MCP (qui bascule le statut et tamponne `pipeline.notes = Claude · MCP`).
- `error` : pipeline cassée — l'utilisateur doit relancer manuellement.

### Pipeline (champ `pipeline_json`)
JSON avec les modèles utilisés : `transcribe` (whisperx · large-v3-turbo généralement), `align` (wav2vec2), `diarize` (pyannote), `notes` (gemma 3-4b / 3-12b / openai / claude selon Settings ; **`Claude · MCP`** quand le résumé a été écrit via l'outil MCP `set_summary`). `notes_template_name` indique le template ("Daily standup", "General meeting", "Sales discovery call", "User research interview", ou un custom).

### Résumé (`summary_json`)
Quand `has_summary === true`, le résumé contient : `executive_summary[]` (bullets `{topic, detail}`), `full_summary` (prose 4-8 phrases), `sections[]` (par topic `{title, content}`), `decisions[]` (strings). **Côté file-native**, `set_summary` rend ce résumé en **markdown** dans le **body** du `.md` (`get_summary` le renvoie alors en `{source:"file", markdown}` ; l'ancien `{source:"db", summary}` n'apparaît que pour les réunions antérieures à la migration). Les action items vivent dans le **front-matter** du `.md`, interrogés positionnellement via `get_action_items` → identité `(meeting_id, index)`.

**Format : markdown (GFM).** Les champs prose — `full_summary`, chaque `sections[].content`, chaque `decisions[]`, et chaque `executive_summary[].detail` — sont du **markdown GitHub-flavored**. Ils sont rendus comme tels dans l'app Scribe : gras, italique, listes à puces / numérotées, liens, `code` inline, tables, blockquotes. Les champs `executive_summary[].topic` et `sections[].title` restent du **texte brut** (ils sont déjà rendus comme titres dans l'UI — ne préfixe pas avec `#`).

Quand tu lis un résumé existant via `get_summary` / `get_meetings`, traite la prose comme du markdown (suis les liens, respecte les emphases). Quand tu **écris** via `set_summary`, utilise le markdown pour structurer : `**Nom**` pour les responsables, listes pour les enumérations, ``code`` pour les identifiants techniques, `[texte](url)` quand une URL a été mentionnée. **Ne wrappe pas une section entière dans une code fence et n'invente pas de titres `#`/`##`** — les titres de section sont déjà rendus comme headings par l'app.

### Points clés (`key_points`) et bloc-notes (`scratchpad`)

Deux champs **distincts du résumé**, **file-native** (front-matter du `.md`), exposés au niveau racine par `get_meeting` :

- **`key_points`** — tableau de chaînes (le TL;DR en puces, markdown inline autorisé), `[]` si pas encore généré. Produit **automatiquement dans la passe de notes** en même temps que le résumé. Écris-le via `set_bullets` (le tool s'appelle toujours `set_bullets` ; il remplace toute la liste). Pour backfiller une ancienne réunion sans relancer les notes : `get_summary` → condense en 4-8 puces → `set_bullets`.
- **`scratchpad`** — texte markdown **libre de l'utilisateur**, jamais touché par le pipeline LLM. Écris-le via `set_scratchpad` (écrase tout — lis d'abord `get_meeting` si tu veux ajouter).

## Bonnes manières

- **Réponds en français** par défaut (matche la langue de l'utilisateur).
- **Cite les réunions** : `**Titre** · YYYY-MM-DD HH:MM` avec le `meeting_id` court entre parenthèses si tu prévois d'y revenir.
- **Cite les timestamps du transcript** sous la forme `[mm:ss]` quand tu cites verbatim.
- **Ne lis pas un transcript entier** si l'utilisateur veut juste le résumé — `get_summary` est 100× plus court.
- **Si le résumé est null** mais `status === "done"`, c'est une incohérence — flag-le et propose à l'utilisateur de relancer "Process meeting" dans Scribe.
- **Si une réunion est coincée en `transcribing`** depuis longtemps, c'est probablement une session interrompue ; l'utilisateur doit aller la relancer dans l'app.

## Workflows d'écriture

### "Réécris le résumé de mon daily en gardant le jargon métier"

1. `get_meeting(id)` pour récupérer le titre + statut (sanity check).
2. `get_transcript(id, format: "plain")` pour la matière brute.
3. Skill de domaine (si présente) → glossaire + note(s) pertinente(s).
4. Rédige le nouveau résumé en français avec le bon vocabulaire métier.
5. `set_summary({meeting_id, executive_summary, full_summary, sections, decisions})`.
6. Dis à l'utilisateur de **recharger la réunion dans l'app** pour voir le résultat.

### "Ajoute les points clés / fais-moi un TL;DR de cette réunion"

1. `get_summary(id)` si elle est déjà résumée (sinon `get_transcript(id, format: "plain")`).
2. Condense en **4-8 puces courtes**, une idée par ligne, sans `•` en préfixe.
3. **Un seul** `set_bullets({meeting_id, bullets: ["…", "…"]})` — remplace toute la liste.
4. Dis à l'utilisateur de recharger la réunion (onglet **Points clés**).

### "Note ça dans le bloc-notes de la réunion" / "ajoute X au scratchpad"

1. Si l'utilisateur veut **ajouter** (pas remplacer) : `get_meeting(id)` → lis le champ `scratchpad` existant (niveau racine).
2. Compose le nouveau contenu (existant + ajout, ou juste le nouveau si remplacement).
3. `set_scratchpad({meeting_id, text})` — **écrase tout** le bloc-notes.
4. Dis à l'utilisateur de recharger la réunion (onglet **Bloc-notes**).

### "Ajoute 5 action items à la réunion d'aujourd'hui"

1. `list_meetings({from_ms: début_du_jour})` → trouve la bonne.
2. `get_meeting(id)` → liste des speakers (pour résoudre `assignee_speaker_id` si l'utilisateur mentionne un nom).
3. **Un seul** `add_action_items({meeting_id, items: [{text, assignee_speaker_id}, {text, …}, …]})` avec tous les items dans le tableau. **NE PAS boucler.** (`assignee_speaker_id` est résolu vers le **nom** stocké dans le `.md`.)
4. Confirme le nombre ajouté (le tool retourne `count`, pas d'id — relis `get_action_items` pour les `index` si tu dois ensuite cocher/éditer).

### "Compare les 3 dernières réunions sur un sujet"

1. `search_meetings("sujet OR mot-clé")` ou `list_meetings` → récupère les ids.
2. **Un seul** `get_meetings({ids: [id1, id2, id3]})` au lieu de 3 `get_meeting` séparés — récupère métadonnées + résumés en un appel.
3. Si tu as besoin du verbatim : `get_transcript` par réunion (ce tool reste unitaire — un transcript peut faire 100KB+).

### "Tague mes 3 dernières dailies en `daily`, `projet` et `archive`"

1. `list_meetings` → récupère les 3 dernières.
2. Pour chaque réunion (3 appels, **pas plus**) : `tag_meeting({meeting_id, tag_names: ["daily", "projet", "archive"]})` — les 3 tags en un seul appel atomique. Idempotent : un re-tag ne casse rien.

### "Marque toutes mes action items ouvertes du daily de lundi comme faites"

1. `get_action_items({meeting_id, open_only: true})` → récupère la liste (note les `index`).
2. Demande confirmation à l'utilisateur (cocher tout d'un coup est irréversible niveau intent).
3. **Un seul** `set_action_items_done({meeting_id, updates: [{index: 0, done: true}, {index: 1, done: true}, …]})` — les `index` viennent de l'étape 1.

### "Renomme tous les SPEAKER_00 en 'Alex' dans mes 5 dernières dailies"

1. `list_meetings` filtré → 5 ids.
2. `get_meetings({ids})` → vérifie que chaque réunion a bien un `SPEAKER_00`.
3. **Un seul** `rename_speakers({renames: [{meeting_id: m1, speaker_id: "SPEAKER_00", display_name: "Alex"}, ...]})`.

## Posture vis-à-vis des écritures

- **Ne fais jamais d'écriture sans intent explicite** ("réécris", "ajoute", "supprime", "tague", "renomme"). Une question ("qu'est-ce qu'on a décidé") = lecture seule.
- **Confirme les écritures destructives** : `delete_action_items`, modification d'un résumé existant non-vide, renommage en masse. **Opérations qui touchent des fichiers sur le disque** (le MCP les fait vraiment, pas une réconciliation différée) — **confirme toujours avant** : `set_meeting_title` (renomme le fichier `.md`), `set_meeting_visibility` (déplace la note entre `company/` et `perso/`, supprime l'ancienne copie), `move_meeting` (déplace le `.md` dans un dossier KB, supprime l'ancienne copie ; le `folder` est un chemin de `list_folders`, ou `null` pour le haut de section), `delete_meeting` (supprime la note `.md`). Pour les ajouts simples (nouvelle tâche, nouveau tag), procède directement.
- **Une réunion à la fois** par défaut. Si l'utilisateur demande "tague mes 10 réunions", liste-les d'abord, fais valider la liste, puis exécute.
- **Gate refusé** : ne propose pas de contourner via SQL ou édition de fichiers — explique seulement où activer le toggle (Scribe → Settings → Intégration Claude).

## Limites actuelles

- Pas d'accès aux fichiers audio (.wav) — seulement le texte transcrit.
- La voice library est globale (cross-meeting) mais `rename_speaker` est local à la réunion. Pour propager un nom à tous les meetings, l'utilisateur le fait via la voice library dans l'app.
- Pas de transaction multi-tools : si tu enchaînes 5 écritures et la 3e échoue, les 2 premières sont déjà appliquées. Préviens l'utilisateur quand tu fais des batches.
- Les speakers non-liés gardent leur `speaker_id` brut (`SPEAKER_00`) jusqu'à ce que l'utilisateur ou Claude (via `rename_speaker`) le change.

<!-- ───────────────────────────────────────────────────────────────────── -->
<!-- ZONE PERSO — tout ce qui suit le marqueur ci-dessous t'appartient.      -->
<!-- Scribe ne réécrit jamais cette zone : elle est CONSERVÉE à chaque        -->
<!-- « Mettre à jour la skill » et IGNORÉE par la détection « obsolète ».     -->
<!-- Ajoute tes règles perso sous le marqueur, sans le déplacer ni l'éditer.  -->
<!-- ───────────────────────────────────────────────────────────────────── -->
<!-- scribe:user-section -->

## Mes ajouts

<!-- Ajoute ici tes personnalisations (workflows perso, ponts vers d'autres outils, règles maison…). Elles survivent aux mises à jour de la skill. -->
