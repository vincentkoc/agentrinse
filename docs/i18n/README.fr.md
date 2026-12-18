<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse : un homard rincé à la douchette"/>

# agentrinse 🫧

Faites disparaître comme par magie les fichiers inutiles que vos agents de développement laissent derrière eux.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![Licence MIT](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · **Français** · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

Vérifiez l’espace disque qu’occupent vos agents de développement. Prévisualisez le nettoyage depuis l’arbre de travail que vous souhaitez conserver. AgentRinse protège le travail en cours, les branches, les modifications mises de côté avec Git stash et l’historique des conversations.

Choisissez les répertoires de compilation à nettoyer et leur durée de conservation. Pour prendre en charge un nouvel outil ou un nouveau cache, [adaptez une règle existante](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). Planifiez l’exécution d’AgentRinse avec cron pour [lancer le nettoyage en arrière-plan](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile) avant que les anciennes compilations ne saturent le disque.

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (audit uniquement)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## Intégrations avec les agents

| Client                                                                                                                                                                                 | Éléments vérifiés                             | Nettoyage                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | Sessions, arbres de travail, bases de données | [Compactage hors ligne d’une base SQLite](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Sessions, journaux, caches                    | Supprime les journaux de débogage et le cache de l’historique des modifications                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Espaces de travail, base de données, journaux | Supprime les anciens journaux de l’application de bureau                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Sessions, journaux des processus              | Supprime les anciens journaux des processus de la CLI                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | État de l’agent, journaux                     | Supprime `Zed.log.old`                                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Instantanés, journaux                         | Supprime les journaux datés de la CLI, sauf les dix plus récents                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Sessions, mémoire, arbres de travail          | Supprime les anciens instantanés du shell                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Sessions, base de données, journaux           | Supprime les sauvegardes numérotées des journaux                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Sessions, outils                              | Supprime les fichiers résiduels des téléchargements de `fd` et de `ripgrep`                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | Historique des projets, journaux              | Supprime les anciens journaux des processus en arrière-plan                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Données du serveur, traces                    | Supprime les traces du serveur archivées par rotation                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Sessions, bases de données, journaux          | Supprime le journal obsolète de la CLI                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | Historique des projets, journaux de débogage  | Supprime les anciens journaux de débogage et conserve `latest`                                                                                     |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | Journaux de la CLI et du serveur              | Supprime les journaux datés de la CLI                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Journaux et base de données du projet         | Supprime les journaux du projet archivés par rotation                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Journaux globaux et sessions                  | Supprime les journaux globaux archivés par rotation                                                                                                |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Journaux des processus                        | Supprime les journaux des processus terminés                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Diagnostics de démarrage                      | Supprime les anciens rapports d’erreur                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Journaux de la passerelle                     | Supprime les journaux de la passerelle archivés par rotation                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | Journaux de la CLI                            | Supprime les journaux numérotés de la CLI                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | Journaux datés de la CLI                      | Conserve les dix plus récents et supprime les autres                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Journaux de l’application                     | Supprime le journal archivé par rotation                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Journaux du programme de mise à jour          | Supprime les anciens journaux de mise à jour                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Sessions, mémoire, journaux                   | Supprime les journaux d’instrumentation dans les versions compatibles                                                                              |

Utilisez `agentrinse clean --remove-provider-files zed` pour prévisualiser les fichiers à supprimer pour un seul client. Consultez les [identifiants des fournisseurs et les fichiers concernés](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider). Ajoutez `--apply` pour confirmer la suppression définitive.

## Nettoyage et restauration

| Action                                                                                                                             | Risque         | Effet                                                               | Restauration                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------- | ---------------------------------- |
| 🌿 Mise en quarantaine d’un arbre de travail                                                                                       | `recoverable`  | Déplace l’arbre de travail et conserve la branche                   | `undo`                             |
| 🧾 Mise en quarantaine d’un journal ou d’un cache                                                                                  | `recoverable`  | Déplace un fichier du tableau ci-dessus qui remplit les critères    | `undo`                             |
| 🧹 [Nettoyage des compilations](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)        | `safe`         | Supprime un répertoire de compilation indiqué dans la configuration | Recompiler                         |
| 🗜️ Compactage de la base de Codex                                                                                                  | `experimental` | Conserve une sauvegarde de la base de données                       | `undo` avant de réutiliser la base |
| 🧽 [Suppression de fichiers](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | Libère immédiatement de l’espace pour un seul client                | Impossible                         |
| 🗑️ [Purge](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                                   | `destructive`  | Supprime définitivement les sauvegardes sélectionnées               | Impossible                         |

**La mise en quarantaine ne libère de l’espace qu’après la purge.** Un plan `recoverable` peut aussi inclure un nettoyage des compilations classé `safe`. Cette opération est irréversible.

<details>
<summary><strong>Appliquer un plan vérifié ou restaurer un arbre de travail</strong></summary>

La prévisualisation enregistre un plan et protège l’arbre de travail actuel. Par défaut, les autres arbres doivent être inactifs depuis au moins 14 jours et ne présenter aucune modification en attente. Tous leurs commits doivent avoir été envoyés au dépôt distant. Si vous voyez `Eligible actions: 0`, consultez le rapport `Audit` enregistré pour en connaître la raison.

Copiez les chemins `Plan` et `Config` issus de la même prévisualisation. Vérifiez les champs `type` et `target.path` de chaque action.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

N’appliquez le plan que si vous approuvez toutes les actions. AgentRinse vérifie à nouveau chaque cible. Par défaut, les plans expirent au bout de 30 minutes.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

Trouvez l’identifiant de l’exécution avec `agentrinse history`. Utilisez `agentrinse undo RUN_ID` pour restaurer les fichiers en quarantaine ou `agentrinse purge --run RUN_ID` pour prévisualiser la suppression définitive.

</details>

<details>
<summary><strong>Aide-mémoire des commandes</strong></summary>

| Tâche                                                                                                                                                             | Commande                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Vérifier les prérequis                                                                                                                                            | `agentrinse doctor`                                        |
| Analyser un [répertoire d’arbres de travail](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md) personnalisé                                   | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| Examiner le stockage Git depuis l’arbre de travail principal                                                                                                      | `agentrinse git-inventory --repo "$PWD"`                   |
| Mesurer la taille du [cache npm](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md) par défaut                                                   | `agentrinse storage --rule npm.content --measure`          |
| Vérifier deux clients sans enregistrer de rapport                                                                                                                 | `agentrinse audit --quick --providers codex,claude --json` |
| Afficher les [outils pris en charge](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)                                                         | `agentrinse adapters`                                      |
| Vérifier les [paramètres de Docker et de l’environnement d’exécution](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) | `agentrinse config show`                                   |
| Afficher l’historique des nettoyages                                                                                                                              | `agentrinse history`                                       |
| Prévisualiser les sauvegardes expirées                                                                                                                            | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>Autres méthodes d’installation</strong></summary>

| Méthode                                      | Commande                                 |
| -------------------------------------------- | ---------------------------------------- |
| Analyse ponctuelle sans installation globale | `npx agentrinse worktrees --measure`     |
| Homebrew                                     | `brew install vincentkoc/tap/agentrinse` |
| pnpm                                         | `pnpm add -g agentrinse`                 |

</details>

[Automatisation](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Compétence pour agents](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Contribuer](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
