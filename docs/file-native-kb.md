# Scribe — KB file-native (design)

> Statut : spec proposée, à valider avant implémentation.
> Décidé : notes = fichiers Markdown versionnés par git = **source de vérité** ;
> SQLite = index reconstructible + données purement locales ; collaboration
> **bidirectionnelle** (pull → ré-index → UI live) ; interaction **principalement
> via le MCP Claude**.

## 1. Principe

Les **notes** (réunions + docs de référence) sont des fichiers **Markdown +
front-matter YAML**, versionnés par **git**. Ce sont eux la vérité. SQLite
devient un **index reconstructible** par-dessus ces fichiers (pour l'arbre, la
liste, la recherche) + le **foyer des données purement locales**.

Deux dépôts git :

```
kb/
├── company/   git + remote        → partagé, poussé, versionné
│   ├── reference/*.md             docs curés (glossaire Symphonics…)
│   └── meetings/<date>-<slug>-<id8>.md
└── private/   git local (no remote) → versionné localement, jamais poussé
    ├── reference/*.md
    └── meetings/*.md
```

L'agent de notes lit **les deux** (contexte). Git ne contient **que** les notes
+ docs. Compatible Obsidian (vault) — aligné avec le vault Symphonics existant.

## 2. Placement de la donnée (par nature)

| Donnée | Emplacement |
|---|---|
| Notes de réunion (résumé, points clés, décisions, actions, métadonnées) | **Fichiers git** (vérité) |
| Docs de référence | **Fichiers git** (vérité) |
| Audio WAV, embeddings/centroïdes voix, index FTS, tokens OAuth, arbre de dossiers, réglages | **Local uniquement, jamais git** |
| Transcription | **Local par défaut** (sensible/longue) — pas dans le fichier partagé |
| Index des notes (titre, date, tags, corps) pour requêtes/recherche | **SQLite, reconstructible depuis les fichiers** |

## 3. Format de fichier d'une réunion (le contrat)

Chemin : `meetings/YYYY-MM-DD-<slug>-<id8>.md`. La clé stable est `id`
(front-matter), pas le nom de fichier.

```markdown
---
id: 3f9a…                         # uuid Scribe (clé stable)
title: Daily stand up
date: 2026-05-28T10:04:00+02:00
duration_ms: 1458000
visibility: company               # company | personal (= quel dépôt)
participants: [Julien L, Ken, Julien C]
tags: [MARI, Daily]
calendar_event:                   # optionnel
  id: …
  title: Daily stand up
  start: 2026-05-28T10:00:00+02:00
  end: 2026-05-28T10:30:00+02:00
action_items:
  - text: Finaliser le test RTE
    done: false
    assignee: Julien
    priority: 2
    due: 2026-05-29
source:
  transcript_shared: false        # transcription non partagée par défaut
  generated_by: "Claude · MCP"
  generated_at: 2026-05-28T10:31:00+02:00
---

## Résumé exécutif
- **Facturation, nouvelle mission de David** — Ken confie à David la
  facturation de la fourniture (et MA)…

## Résumé
Prose…

## Décisions
- …

## Points clés
- …
```

- **Action items** en front-matter structuré (assignee/priority/due/done) →
  diff-friendly, éditable humain + machine. *(Option à trancher : aussi
  refléter en `- [ ]` dans une section pour l'édition Obsidian.)*
- **Transcription** exclue du fichier partagé par défaut ; reste locale (DB).
- **Scratchpad** perso → `private/` ou local, jamais dans `company/`.

## 4. Couches

- **`kb-store.ts`** — parse/sérialise/lit/écrit/scanne les `.md` (front-matter
  via `gray-matter` ou `js-yaml`), résolution de chemin, slug.
- **Index SQLite** — reconstruit depuis les fichiers au démarrage + à chaque
  changement ; FTS sur le corps. L'arbre/liste/recherche lisent l'index.
- **Watcher** — `fs.watch`/chokidar sur les deux dépôts → fichier changé (y
  compris via `git pull`) → re-parse → upsert index → broadcast renderer.
  **C'est le mécanisme de collab bidirectionnelle.**
- **`kb-git.ts`** (étendu) — commit-on-edit (débouncé), pull/push, historique
  par fichier (`git log -- <file>`), conflits.
- **MCP** — les outils « notes » (résumé, points clés, actions, tags, titre)
  → opérations fichier + commit ; les outils « local » (gens/voix, calendrier)
  → restent DB.
- **Renderer** — lit via IPC adossé à l'index/file-store ; peu de changement UI
  si l'index renvoie la même forme `MeetingDetail` qu'aujourd'hui.

## 5. Flux d'enregistrement

Capture audio inchangée (locale). Après traitement (transcription + génération),
la note est **écrite en fichier** dans `company/` ou `private/` selon le choix
fait **au démarrage de la réunion**. La ligne meeting en DB garde les champs
locaux (audio, statut, speakers/voix) + un pointeur vers le fichier note.

## 6. Boîte vs perso

- Choisi **au démarrage** (UI : Équipe / Perso, défaut intelligent depuis les
  participants de l'événement calendrier), modifiable ensuite.
- **Rappel** : l'historique git conserve les versions déjà partagées —
  `company → personal` arrête le partage futur, n'efface pas le passé.
- `private/` = dépôt git local sans remote.

## 7. Versioning (UX dans l'app)

- Auto-commit à chaque changement de note (« Daily 28/05 : notes mises à jour »).
- Vue **historique par note** (git log du fichier → diff / restaurer).
- Sync : pull auto (ff-only) + sync manuel (commit/merge/push) + conflits
  remontés et résolus dans l'app.

## 8. Migration

One-shot : export des réunions SQLite existantes → `.md` (**perso par défaut**,
car antérieures au choix boîte/perso). Backup DB d'abord. Réversible.

## 9. Phases de construction (cible = fichiers-vérité dès le départ)

- **P1** — `kb-store` + format + index + watcher (l'index reflète la forme DB
  actuelle ; pas encore de changement UI).
- **P2** — bascule des lectures vers l'index/fichiers + chemin d'écriture
  (édition note → écrit le fichier = vérité + met à jour l'index) + migration.
- **P3** — versioning UX (auto-commit, vue historique).
- **P4** — boîte/perso + UI au démarrage de réunion + 2 dépôts.
- **P5** — collab bidir (pull → ré-index → UI live, résolution de conflits).
- **P6** — refonte MCP file-native pour les outils notes.

## 10. Spécifiques ouverts (défauts proposés)

1. Action items : front-matter structuré **canonique** (proposé), miroir
   `- [ ]` optionnel.
2. Transcription : **exclue** du partagé, locale (proposé).
3. Visibilité par défaut à la migration : **perso** (proposé).
