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

<table>
  <thead>
    <tr>
      <th scope="col">Client</th>
      <th scope="col">Éléments vérifiés</th>
      <th scope="col">Nettoyage</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> <a href="https://docs.openclaw.ai/">OpenClaw</a></td>
      <td>Sessions, mémoire, arbres de travail</td>
      <td>Supprime les anciens instantanés du shell</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> <a href="https://code.claude.com/docs/en/overview">Claude Code</a></td>
      <td>Sessions, journaux, caches</td>
      <td>Supprime les journaux de débogage et le cache de l’historique des modifications</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> <a href="https://github.com/cline/cline">Cline CLI</a></td>
      <td>Sessions, bases de données, journaux</td>
      <td>Supprime le journal obsolète de la CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> <a href="https://github.com/continuedev/continue">Continue CLI</a></td>
      <td>Journaux de la CLI</td>
      <td>Supprime les journaux numérotés de la CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> <a href="https://github.com/charmbracelet/crush">Crush</a></td>
      <td>Journaux et base de données du projet</td>
      <td>Supprime les journaux du projet archivés par rotation</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> <a href="https://cursor.com/docs">Cursor</a></td>
      <td>Espaces de travail, base de données, journaux</td>
      <td>Supprime les anciens journaux de l’application de bureau</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> <a href="https://github.com/langchain-ai/deepagents">Deep Agents Code</a></td>
      <td>Journaux du programme de mise à jour</td>
      <td>Supprime les anciens journaux de mise à jour</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a></td>
      <td>Diagnostics de démarrage</td>
      <td>Supprime les anciens rapports d’erreur</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> <a href="https://github.com/google-gemini/gemini-cli">Gemini CLI</a></td>
      <td>Historique des projets, journaux</td>
      <td>Supprime les anciens journaux des processus en arrière-plan</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> <a href="https://github.com/github/copilot-cli">GitHub Copilot CLI</a></td>
      <td>Sessions, journaux des processus</td>
      <td>Supprime les anciens journaux des processus de la CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> <a href="https://github.com/aaif-goose/goose">Goose</a></td>
      <td>Journaux de la CLI et du serveur</td>
      <td>Supprime les journaux datés de la CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> <a href="https://docs.x.ai/build/overview">Grok Build</a></td>
      <td>Sessions, mémoire, journaux</td>
      <td>Supprime les journaux d’instrumentation dans les versions compatibles</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a></td>
      <td>Sessions, base de données, journaux</td>
      <td>Supprime les sauvegardes numérotées des journaux</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> <a href="https://github.com/Kilo-Org/kilocode">Kilo Code</a></td>
      <td>Journaux datés de la CLI</td>
      <td>Conserve les dix plus récents et supprime les autres</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> <a href="https://github.com/MoonshotAI/kimi-code">Kimi Code</a></td>
      <td>Journaux globaux et sessions</td>
      <td>Supprime les journaux globaux archivés par rotation</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> <a href="https://github.com/mistralai/mistral-vibe">Mistral Vibe</a></td>
      <td>Journaux de l’application</td>
      <td>Supprime le journal archivé par rotation</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> <a href="https://github.com/HKUDS/nanobot">nanobot</a></td>
      <td>Journaux de la passerelle</td>
      <td>Supprime les journaux de la passerelle archivés par rotation</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a></td>
      <td>Journaux des processus</td>
      <td>Supprime les journaux des processus terminés</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> <a href="https://github.com/openai/codex">OpenAI Codex</a></td>
      <td>Sessions, arbres de travail, bases de données</td>
      <td><a href="https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database">Compactage hors ligne d’une base SQLite</a></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> <a href="https://opencode.ai/">OpenCode</a></td>
      <td>Instantanés, journaux</td>
      <td>Supprime les journaux datés de la CLI, sauf les dix plus récents</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> <a href="https://github.com/earendil-works/pi">Pi</a></td>
      <td>Sessions, outils</td>
      <td>Supprime les fichiers résiduels des téléchargements de <code>fd</code> et de <code>ripgrep</code></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> <a href="https://github.com/QwenLM/qwen-code">Qwen Code</a></td>
      <td>Historique des projets, journaux de débogage</td>
      <td>Supprime les anciens journaux de débogage et conserve <code>latest</code></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> <a href="https://github.com/pingdotgg/t3code">T3 Code</a></td>
      <td>Données du serveur, traces</td>
      <td>Supprime les traces du serveur archivées par rotation</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> <a href="https://zed.dev/docs/ai/overview">Zed</a></td>
      <td>État de l’agent, journaux</td>
      <td>Supprime <code>Zed.log.old</code></td>
    </tr>
  </tbody>
</table>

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
