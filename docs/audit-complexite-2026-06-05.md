# Audit de complexité — Scribe

> Audit multi-agents de la code base (12 sous-systèmes en parallèle, 87 findings,
> chaque recommandation de suppression/fusion re-vérifiée de façon adversariale).
> Branche : `feat/meet-transcript-ingestion` · Date : 2026-06-05
> Verdicts : **confirmé** = sûr à exécuter · **partiel** = correct avec réserve · **réfuté** = abandonner (faux positif).

---

## Statut d'implémentation (2026-06-06)

Implémenté et vérifié à chaque étape (typecheck clean ; lint à **24 baseline inchangé**, 0 régression). **Rien n'est commité** ; les changements `electron/**` nécessitent un redémarrage d'Electron pour prendre effet.

| # | Item | Statut |
|---|------|--------|
| 1 | `claude-code-handoff` retiré du menu providers → export manuel ; coercition au choke point `getLlmProviderConfig` ; config dégatée en sous-section | ✅ |
| 2 | `TemplatePickerButton` extrait (summary-view + notes-view) | ✅ |
| 3 | Code mort `kb_company_repo_url` | ✅ (inclus dans #8) |
| 4 | 18 clés i18n mortes × 4 dicts (72 l.) + `topbar.ai.label` + `companyKb.sync` | ✅ |
| 5 | `handoffMeetingId` → `{open, meetingId}` | ⏭️ écarté — ajoutait un booléen dérivable, pas une simplification |
| 6 | `deleteSharedCalendarGhosts` hors hot-path | ⏭️ écarté — purge délibérément défensive (commentaire explicite) |
| 7 | Top-bar dégonflé (2 sélecteurs retirés) ; `transcriptionMode` → Settings ; bouton Start ne lit plus le mode | ✅ |
| 8 | **Sync git KB abandonnée** (décision produit) — 9 fichiers recâblés, `kb-git.ts` 535→296 l. | ✅ |
| 9 | Interception handoff dans le store (2 branches mortes) supprimée | ✅ |
| 10 | Arbre KB | ✅ drag-drop déjà partagé (`lib/kb-dnd.ts`) — renderer à slots écarté (partial, 2 arbres trop divergents) |
| 11 | Helpers partagés meet-import (`alreadyImported`, `createMeetMeetingRow`, `linkAndSetTitle`, `maybeGenerateNotes`) | ✅ |
| 12 | `meeting-header.tsx` **954→454 l.** scindé en `-badges` (231) + `-dialogs` (289) | ✅ |
| 13 | `ApiKeyField` extrait (OpenAI+Anthropic) | ✅ — carte complète 22-props écartée (troc douteux) |
| 14 | Helper `patchTaskOptimistic` (4 mutations de tâches) | ✅ |

**Réfutés (non faits — faux positifs vérifiés par l'audit)** : `scribe-global.d.ts` désync, fusion orchestrateur anthropic/claude-code, `useListEditor`, split `AiProviderSection` en 5, `hasHfToken` mort.

**Reportés (L-effort, coverage gaps)** : décomposition complète de `settings-view.tsx` (3971 l.) et `db.ts` (2163 l.), audit du sidecar Python, couverture de tests, perf du store.

## Résumé exécutif

**État global.** Le code de Scribe est globalement sain et bien structuré (séparation main/renderer/sidecar nette, conventions claires, invariants documentés). Le problème n'est pas la qualité de base, mais l'**accumulation de complexité accidentelle sur la branche `feat/meet-transcript-ingestion`** : plusieurs fonctionnalités (import Meet, sélecteur de mode de transcription, sélecteur de provider AI dans le top-bar, handoff Claude Code, drag-and-drop KB, verrou git) ont été ajoutées en même temps et se sont « mélangées ». Le ressenti de l'utilisateur — « on a mélangé énormément de trucs et rendu des trucs plus complexes qu'ils ne devraient l'être » — est **objectivement justifié**, surtout côté UX du top-bar et côté provider Claude Code.

Sur les 12 audits, l'agrégation après vérification donne une image nette : **3 findings « confirmés » prêts à exécuter**, plusieurs **« partiels » à exécuter avec précaution**, et **plusieurs « réfutés » à abandonner** (notamment le faux positif sur `scribe-global.d.ts` qui serait « 100% désynchronisé » — c'est **faux**, `tsc --strict` passe).

**Les 5 plus gros thèmes de complexité accidentelle :**

1. **`claude-code-handoff` = un hack côté renderer déguisé en provider LLM.** C'est le thème le plus toxique : un « provider » qui ne génère rien (stub qui `throw`), une logique d'interception éparpillée dans le store, un dialogue copier-coller, et — pire — il apparaît dans le menu déroulant des providers AI **comme s'il générait des notes**. L'utilisateur qui le sélectionne est trompé.

2. **Top-bar surchargé / mode `online` vs `local` non découvrable.** Deux nouveaux sélecteurs (mode de transcription + provider AI) dupliquent des réglages déjà dans Settings, et le mode `online` détourne silencieusement le bouton « Start » en « Import from Meet ». Le sélecteur s'appelle « Transcription » mais ne contrôle pas la transcription — il ne fait que router.

3. **Fichiers monstres.** `settings-view.tsx` (3943 l.), `store.ts` (2220 l.), `db.ts` (2163 l.), `meeting-header.tsx` (954 l.). Avec, à l'intérieur, de la vraie duplication (boutons « Generate » identiques au octet près, cartes provider triplées).

4. **KB : double arbre + ~215 lignes de git mort.** Le flag `GIT_WRITE_DISABLED = true` neutralise tout le chemin d'écriture git (8 gardes), rendant `kb_company_repo_url` et la moitié de `kb-git.ts` mort-vivant. En parallèle, l'arbre KB est rendu deux fois (sidebar + git-dashboard) avec une logique drag-drop dupliquée.

5. **Duplication d'import Meet + i18n drift.** Les deux chemins d'import (`importMeetConference` / `importFromGeminiDoc`) partagent une structure quasi identique mais pas le code commun ; et ~16-19 clés i18n sont mortes dans les 4 dictionnaires.

---

## Thème 1 — `claude-code-handoff` : un hack côté renderer déguisé en provider (impact : **haut**)

**Ce qui ne va pas.** Le « provider » `claude-code-handoff` n'est pas un provider : `electron/services/llm-providers/claude-code-handoff.ts:31-35` retourne un `generate()` qui `throw` systématiquement (`ClaudeCodeHandoffNotGeneratableError`). Le vrai flux est **entièrement côté renderer** : `lib/store.ts:981-982` et `lib/store.ts:1050-1053` interceptent `generate()`/`processMeeting()` quand `aiProvider === "claude-code-handoff"` et appellent `openHandoff(meetingId)`, ce qui ouvre `components/scribe/claude-code-handoff-dialog.tsx` (un constructeur de commande à copier-coller).

**Pourquoi c'est complexe.** Le flux traverse 5 endroits pour *éviter* d'exécuter un chemin : stub provider → 2 branches d'interception dans le store → IPC `buildClaudeCommand` → dialogue. L'abstraction « provider » est utilisée comme un drapeau/sentinelle. **Et surtout (vérifié, verdict « confirmé »)** : il apparaît dans le menu déroulant des providers AI à côté de `anthropic`/`openai`/`claude-code` (`components/scribe/top-bar.tsx:31`, `components/scribe/settings-view.tsx:1051-1052`). L'utilisateur croit choisir un moteur de génération ; il obtient en réalité un workflow manuel copier-coller hors de l'app. C'est un produit différent, pas une variante de provider.

**Simplification concrète.**
- **(UX, S, haut)** Sortir `claude-code-handoff` de la liste des providers AI (`top-bar.tsx:31`, `settings-view.tsx:1051-1052`). Le remplacer par une action explicite « Export to Claude Code » dans le header de la réunion — un point d'entrée existe déjà : `components/scribe/meeting-header.tsx:456-460` (`DropdownMenuItem` « Generate via Claude Code… » qui appelle `openHandoff()`). Cela clarifie que c'est un export manuel, pas un moteur.
- **(Archi, M, moyen)** Une fois sorti de la liste : déplacer le check `aiProvider === "claude-code-handoff"` en un seul point d'entrée *avant* tout dispatch provider, au lieu des deux branches `store.ts:981` et `store.ts:1050`. Garder le stub provider **uniquement** comme garde défensive (il fait `throw` bruyamment si jamais on l'atteint) — ne pas le supprimer du `LlmProvider` union sans toucher `types.ts`, `settings.ts`, `scribe-global.d.ts` et plusieurs vues (vérification « partial » : suppression totale non sûre).

**Caveat (verdict « partial » sur la suppression du provider).** Ne pas supprimer entièrement le provider du système : l'exhaustivité de `getActiveProvider()` (`index.ts:20`) et l'union `LlmProvider` dépendent du cas. La bonne cible : **le retirer de l'UI** (sûr) et **centraliser l'interception** ; **garder le stub** comme filet de sécurité.

---

## Thème 2 — Top-bar surchargé : mode `online` vs `local` non découvrable (impact : **haut**)

**Ce qui ne va pas.**
- Le sélecteur « Transcription » du top-bar (`components/scribe/top-bar.tsx:73-83`) ne contrôle **pas** la transcription : en mode `online`, il se contente de transformer le bouton « Start » en « Import from Meet » et de router vers le calendrier (`components/scribe/start-scribe-button.tsx:73-81`). Le nom est trompeur ; il devrait s'appeler « Source » ou « Input ».
- Le bouton « Start » change d'identité sans avertissement : en `online`, plus de menu d'enregistrement, juste un CTA qui navigue ailleurs. Un utilisateur voulant enregistrer en local pendant que `online` est actif est perdu.
- Le sélecteur de provider AI du top-bar **duplique** celui de Settings (`settings-view.tsx:1030` ↔ `top-bar.tsx:106-107`), tous deux écrivant la même valeur via `setAiProvider`/`changeProvider`. `settings.tsx:880` appelle `syncAiProvider()` uniquement pour garder le doublon synchronisé.

**Pourquoi c'est complexe.** Le top-bar — qui devrait porter des actions immédiates — porte maintenant deux toggles de mode globaux aux effets de bord massifs (label du bouton Start, ce que fait « Process », vues accessibles). C'est de la complexité visuelle + cognitive.

**Simplification concrète.**
- **(UX, M, haut)** Déplacer `transcriptionMode` dans **Settings > Transcription** (radio group ; la section existe déjà : `settings-view.tsx:91,270,586`). Vérifié « confirmed » : `transcriptionMode` est purement UI, zéro dépendance backend, la plomberie IPC/persistance existe (`store.ts:1320-1376`). Sur la page Meetings en mode `online`, afficher une note inline « Mode online → importez depuis le Calendrier ».
- **(UX, M, haut)** Ne plus détourner le bouton Start : le laisser comme « Start » (désactivé avec tooltip en mode online) et ajouter un bouton dédié « Import from Google Meet » en tête de vue. Préserve le modèle mental « Start = enregistrer ».
- **(UX, M, moyen — caveat)** Retirer le sélecteur de provider AI du top-bar et le garder dans Settings (+ palette `Cmd+K`). **Caveat (verdict « partial ») :** ce sélecteur est aujourd'hui le **seul** point d'entrée pratique du handoff (cf. Thème 1). Ne le retirer **qu'après** avoir implémenté l'action « Export to Claude Code » du Thème 1, sinon le handoff devient inatteignable sans passer par Settings.

---

## Thème 3 — Fichiers monstres à découper + duplication interne (impact : **moyen à haut**)

**Ce qui ne va pas.** `settings-view.tsx` (3943 l.), `store.ts` (2220 l.), `db.ts` (2163 l.), `meeting-header.tsx` (954 l.). Au-delà de la taille, il y a de la vraie duplication vérifiée :

- **(Confirmé, S, haut)** **Boutons « Generate » identiques au octet près** : `SummaryGenerateButton` (`components/scribe/summary-view.tsx:340-389`) et `GenerateButton` (`components/scribe/notes-view.tsx:463-514`) sont identiques (signature, logique de template-picker, dropdown), à 2 lignes de commentaire près. → Extraire un seul `TemplatePickerButton`.
- **(Partial, M, moyen)** **Cartes provider triplées** dans `AiProviderSection` (`settings-view.tsx:796-1470`, ~675 l., 14 `useState`). **Caveat important :** la duplication n'est pas symétrique — Ollama n'a pas de clé API, Anthropic a un champ KB path en plus, et la logique de détection diffère (`res.running`/`m.name` vs `res.ok`/`m.id`). Seuls **OpenAI + Anthropic** se factorisent à ~80% ; Ollama nécessite des branches conditionnelles. Viser un `<ProviderConfigCard>` paramétré reste utile mais c'est un effort **M**, pas S, et le surface de props sera large.
- **(Réfuté — NE PAS faire)** Le finding « splitter `AiProviderSection` en 5 cartes car elle mélange KB company + usage costs » est **factuellement faux** : `CompanyKbSection` est un composant séparé (`settings-view.tsx:1681-1778`), les lignes 1150-1330 sont la config Anthropic (pas le KB company). À abandonner.
- **(Partial, S, moyen)** **`DevDebugCard`** (`settings-view.tsx:3637-3943`, ~300 l.) gagnerait à sortir dans un fichier dédié, **mais** dépend de `SettingCard` (non exporté) → import circulaire si extrait tel quel ; et le pattern `IS_DEV && import(...)` ne marche pas en `"use client"`. Bénéfice bundle = nul (tree-shaking déjà actif). Effort réel : extraire aussi `SettingCard` dans un module partagé.
- **(Non-removable, L, moyen)** `meeting-header.tsx` (954 l.) mélange 9+ concerns (breadcrumb, badges pipeline, prompt speaker, templates, menus). Découpage en 4 fichiers (`meeting-header`, `-menu`, `-dialogs`, `pipeline-badges`) — réorganisation sans changement de logique.

**Caveat « partial » sur les hooks/badges :** le finding « unifier 4 sections list-load-edit-save avec `useListEditor` » est **réfuté** (architectures incompatibles : `CalendarSection` lit le store Zustand, pas un `useState` ; `VoiceLibrary` décentralise l'édition vers l'enfant, `NotesTemplates` la centralise). Et l'unification des 8 status-badges est **partielle** : `TestStatusBadge`+`ClaudeCodeStatusBadge`+`SkillStatusBadge` se factorisent (S), mais `KbCheckBadge` (multi-ligne) et `StatusDot`/`StatusLabel` (split layout intentionnel) **non**.

---

## Thème 4 — KB : double arbre + ~215 lignes de git mort (impact : **moyen à haut**)

**Ce qui ne va pas.**
- **(Confirmé, M, haut)** `GIT_WRITE_DISABLED = true` (`electron/services/kb-git.ts:110`) neutralise **8 fonctions d'écriture** via early-return (`kb-git.ts:204,235,270,283,344,422,459,475`). Tout le chemin write (`ensureCompanyKbCloned`, `pullCompanyKb`, `pushCompanyKb`, `schedulePush`, `syncCompanyKb`, `startCompanyKbAutoSync`, `bootstrapCompanyKb`, `commitKbNote`) est mort-vivant (~215 l.), plus la sérialisation du lock et les timers. Les fonctions read-only (`getCompanyKbStatus`, `recentKbActivity`, `noteHistory`) sont indépendantes et à conserver.
- **(Confirmé, M, haut)** `kb_company_repo_url` est **mort** : `getKbCompanyRepoUrl()` n'est appelé qu'aux lignes `kb-git.ts:205,236,345,460` — toutes à l'intérieur de fonctions gardées par `GIT_WRITE_DISABLED` (gardes à 204,235,344,459). Le MCP ne connaît que `kb_company_path`. Vérifié directement.
- **(Partial, M, moyen)** **Double arbre KB** : `KbTreeNodeView` (`git-dashboard.tsx:309-422`) et `SidebarTreeNode` (`meeting-sections.tsx:205+`) partagent ~60-70% de logique drag-drop (`KB_DRAG_MIME`, `encodeKbDrag`, `useKbMove`, `listKbTree`). **Caveat :** `SidebarTreeNode` a des features en plus (`onMoveMeeting`, nesting des réunions, `activeDocPath`, boutons d'action) ; `git-dashboard.tsx` garde une valeur unique (historique commits + statut sync). Donc **pas une suppression** : extraire un hook `useKbTreeState` + un `KbTreeRenderer` avec slots, ou au minimum factoriser le drag-drop.

**Simplification concrète.**
- **(S, haut)** Supprimer `kb_company_repo_url`, `getKbCompanyRepoUrl()`, `setKbCompanyRepoUrl()` (`settings.ts:122,456-485`) et leurs appels gardés. **Décision préalable requise (caveat « partial ») :** le flag protège d'un incident de perte de données passé ; tant que le versioning git n'est pas redessiné, **garder le flag** mais on peut supprimer le code mort *autour* (repo-url) sans risque. Ne pas réactiver les écritures.
- **(M, moyen)** Si le flag reste, retirer le bouton « Sync » des UIs (`git-dashboard.tsx`, `settings-view.tsx`) et afficher « read-only (app-managed sync disabled) » au lieu d'un no-op cliquable.
- **(M, moyen)** Factoriser l'arbre KB en un composant partagé (garder `git-dashboard` pour l'historique commits uniquement).

---

## Thème 5 — Import Meet dupliqué + détails (impact : **moyen**)

**Ce qui ne va pas (partial).** `importMeetConference` et `importFromGeminiDoc` (`electron/services/meet-import.ts:58-232` et `306-438`) partagent une structure quasi identique : `createImportedMeeting` → `ensureSpeaker` → `insertTranscriptSegment` → `autoLinkMeeting` → `generateNotes`. **Caveat (vérifié « partial ») :** le code *vraiment* commun n'est pas ~120 l. comme estimé mais **~30 l.** (steps « create meeting » + « try-catch notes » byte-identiques). Les boucles de segments diffèrent structurellement (entrées Meet API `participant/startTime` vs entrées Doc `speaker/startMs`), la génération de `speakerId` diffère **intentionnellement** (`lastSegment` vs `s${index}`), et le step de titre a une priorité différente. → Extraire un helper `createAndIngestMeeting(meetingId, entries, title?, autoGenerateNotes?)` pour les steps 2 et 6 seulement (S/M), pas une fusion totale.

**Autres points utiles.**
- **(Partial/Confirmé, S, moyen)** **i18n drift** : ~16-19 clés mortes dans les 4 dictionnaires (`en/fr/es/de.ts`) — `common.connect/connected/error`, `header.review*` (4 clés), `kb.back/newNote`, `meeting.tab.git` (aucun onglet git rendu — vérifié : `MeetingTab` ne contient que summary/transcript/tasks/bullets/scratchpad), `notes.actionItems/markDone/markNotDone`, `git.section.company/personal`, `settings.ai.saved`, `settings.templates.useGlobal`, `tasks.assignee.set`. **À NE PAS supprimer** (faux positifs vérifiés) : `palette.lang.*` (clé dynamique `t(`palette.lang.${lang}`)` à `command-palette.tsx:540`), `palette.matchedIn.*`, `settings.appearance.accent.*` (clés dynamiques).
- **(Confirmé partiel, S, bas)** **Action items vs tâches priorité/échéance** : la sortie LLM (`electron/services/llm.ts:48,77`) ne produit que `{assignee, text}` ; `insertTask` (`db.ts:880,1500`) n'écrit ni priorité ni échéance. Mais ces colonnes **ne sont pas mortes** (édition possible dans `notes-view.tsx` ; `insertTaskFull` utilisé par `duplicateTask` à `db.ts:1528`). Incohérence UX réelle : `tasks-view.tsx` n'a pas de contrôles d'édition priorité/échéance, contrairement à `notes-view`. Décider : enrichir le prompt LLM **ou** harmoniser l'UI — pas supprimer.

---

## Thème 6 — État miroir & sprawl du store (impact : **bas à moyen**)

**Ce qui ne va pas.** `store.ts` (2220 l., 44 champs, 74 actions) miroite des réglages main-process : `aiProvider`/`transcriptionMode` sont initialisés en défaut SSR puis hydratés via IPC, avec double-write (`store.ts:1322-1333,1354-1376`). `handoffVariant` vit dans Settings mais **pas** dans le store (incohérent avec `aiProvider`/`transcriptionMode`). Et l'état des tâches est dupliqué entre `detail.tasks` et `allMeetingTasks` avec ~5 mutations qui répètent « save prev / update both / rollback ».

**Simplification concrète.**
- **(Confirmé removable, S, bas)** `handoffMeetingId: string | null` encode un état d'ouverture de dialogue dans un champ de données — incohérent avec `speakerPrompt`/`modelPrompt` (`{ open, meetingId }`). → Aligner sur le pattern existant.
- **(M, moyen)** Extraire `updateTaskInBothCaches(taskId, fn)` pour les 5 mutations de tâches (`store.ts:1765-1944`), ou vérifier si `allMeetingTasks` peut être refetché à la demande.
- **(S, bas)** Ajouter `handoffVariant` au store via le refresh `LlmProviderConfig` existant pour éviter le drift.

---

## Tableau de priorisation

### Quick wins (effort S, impact haut/moyen)

| # | Action | Fichiers | Impact | Verdict |
|---|--------|----------|--------|---------|
| 1 | Sortir `claude-code-handoff` du menu providers → action « Export to Claude Code » | `top-bar.tsx:31`, `settings-view.tsx:1051-1052`, point d'entrée `meeting-header.tsx:456-460` | haut | confirmé |
| 2 | Extraire `TemplatePickerButton` (boutons identiques) | `summary-view.tsx:340-389`, `notes-view.tsx:463-514` | moyen | confirmé |
| 3 | Supprimer `kb_company_repo_url` + getters/setters (code mort) | `settings.ts:122,456-485`, `kb-git.ts:205,236,345,460` | haut | confirmé |
| 4 | Supprimer ~16-19 clés i18n mortes (garder `palette.lang.*`, `accent.*`) | `en/fr/es/de.ts`, `meeting.tab.git`, `header.review*`, `notes.*` | moyen | confirmé |
| 5 | `handoffMeetingId` → `{ open, meetingId }` (cohérence store) | `store.ts:149,264-266`, `claude-code-handoff-dialog.tsx:31-32` | bas | confirmé |
| 6 | `deleteSharedCalendarGhosts` hors du hot-path sync → startup/migration | `calendar.ts:416-421` | bas | confirmé |

### Refactors plus lourds (effort M/L)

| # | Action | Fichiers | Impact | Verdict |
|---|--------|----------|--------|---------|
| 7 | Déplacer `transcriptionMode` du top-bar vers Settings ; ne plus détourner « Start » | `top-bar.tsx:73-83`, `start-scribe-button.tsx:73-81` | haut | confirmé/partial |
| 8 | Supprimer le chemin write git mort (~215 l.) ; UIs read-only | `kb-git.ts` (8 gardes), `git-dashboard.tsx`, `settings-view.tsx` | haut | confirmé (garder le flag) |
| 9 | Centraliser l'interception handoff en un seul point ; garder le stub défensif | `store.ts:981,1050`, `claude-code-handoff.ts` | moyen | partial |
| 10 | Factoriser l'arbre KB (hook `useKbTreeState` + `KbTreeRenderer`) | `git-dashboard.tsx:309`, `meeting-sections.tsx:205` | moyen | partial |
| 11 | Extraire helper `createAndIngestMeeting` (steps 2+6 communs uniquement) | `meet-import.ts:58-232,306-438` | moyen | partial (~30 l., pas 120) |
| 12 | Découper `meeting-header.tsx` (954 l.) en 4 fichiers | `meeting-header.tsx` | moyen | non-removable |
| 13 | `<ProviderConfigCard>` pour OpenAI+Anthropic (Ollama à part) | `settings-view.tsx:796-1470` | moyen | partial (asymétrique) |
| 14 | Helper `updateTaskInBothCaches` pour les 5 mutations | `store.ts:1765-1944` | moyen | non-removable |

---

## Ce qu'il NE faut PAS toucher (invariants intentionnels)

Ces points sont **délibérés** — tout nettoyage futur doit les préserver :

1. **IPC à 5 couches + deux `ScribeAPI`.** Le finding « `scribe-global.d.ts` est 100% désynchronisé » est **RÉFUTÉ** : `tsc --strict` passe, les 385 signatures concordent. Les deux définitions (`typeof` dans preload + interface manuelle dans le `.d.ts`) sont synchronisées **à dessein**. Ne pas « consolider » en supprimant l'interface.
2. **Dispatch LLM sur `agentMode`** (`"none"` | `"built-in"` | `"via-tool-host"`), jamais sur `provider.kind`. Le finding « unifier `anthropic.ts` et `claude-code.ts` en un orchestrateur partagé » est **RÉFUTÉ** : control-flow fondamentalement différents (boucle procédurale HTTP vs subprocess `claude --max-turns` qui orchestre lui-même). Ne pas fusionner.
3. **Pas d'auto-processing après `stopRecording()`.** L'utilisateur clique « Process meeting » manuellement. Ne pas chaîner `processMeeting()` après stop.
4. **Chips null-speaker non éditables.** Pas d'assignation manuelle par segment ; le chemin de tagging est le panneau « Tag voices ».
5. **Capture audio dans le renderer de la fenêtre principale uniquement.** Frames renderer → main → WavWriter ; pas de capture parallèle dans les fenêtres flottantes.
6. **Broadcast d'invalidation sans payload.** Les renderers refetchent.
7. **Point-virgules.** Le code utilise des `;` malgré `.prettierrc semi:false` — ne **jamais** lancer `npm run format` comme « correctif ».
8. **`GIT_WRITE_DISABLED = true` reste.** C'est un verrou anti-perte-de-données volontaire. On peut supprimer le **code mort autour** (repo-url, sync button), mais pas réactiver les écritures sans redesign + revue d'équipe.
9. **`hasHfToken()` est utilisé** (`voice-tagging-panel.tsx:62`) — finding « dead code » RÉFUTÉ. Ne pas supprimer.

---

## Notes de vérification (findings down-rankés)

Findings **abandonnés** (verdict « refuted ») : (a) `scribe-global.d.ts` désynchronisé ; (b) fusion orchestrateur agentique anthropic/claude-code ; (c) `useListEditor` pour 4 sections ; (d) split `AiProviderSection` en 5 cartes (lignes fausses) ; (e) `hasHfToken()` mort ; (f) `<SettingSectionContent>` wrapper. Tous documentés faux par la vérification — ne pas y consacrer d'effort.

---

## Angles non couverts (à suivre)

- **`db.ts` (2163 l.)** n'a pas eu d'audit dédié de découpage par domaine — une passe ciblée (séparer tasks/meetings/speakers/calendar/voice) mériterait un suivi.
- **Sidecar Python** (`python/whisperx_runner.py`, `python-sidecar.ts`) absent de tous les findings — vérifier la dette côté gestion du process/HF token.
- **Couverture de tests** : aucun audit ne mentionne l'état des tests unitaires ; plusieurs refactors recommandés seraient plus sûrs avec une base de tests.
- **Performance du store** (74 actions, re-renders) : le sprawl est noté mais l'impact runtime réel (sélecteurs non mémoïsés, re-renders en cascade sur invalidation broadcast) n'a pas été mesuré.
- **Cohérence des messages d'erreur Meet** (français hardcodés vs i18n, absence de classes d'erreur typées : `meet.ts:79`, `meet-import.ts:86-343`) — pas reliée à un audit i18n complet du flux d'erreur côté renderer.
