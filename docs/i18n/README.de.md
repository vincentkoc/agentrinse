<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse: Ein Hummer wird mit einer Handbrause abgespült"/>

# agentrinse 🫧

Räum wie von Zauberhand den Datenmüll weg, den deine Coding-Agenten hinterlassen.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![MIT-Lizenz](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · **Deutsch** · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

Sieh nach, wie viel Speicherplatz deine Coding-Agenten belegen. Starte die Vorschau im Worktree, den du behalten möchtest. AgentRinse schützt laufende Arbeiten, Branches, Git-Stashes und Chatverläufe.

Wähle aus, welche Build-Verzeichnisse du bereinigen möchtest und wie lange du sie aufbewahren willst. Für ein neues Tool oder einen neuen Cache kannst du [eine bestehende Regel anpassen](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). Plane mit cron eine regelmäßige [Bereinigung im Hintergrund](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile), bevor alte Builds die Festplatte füllen.

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (nur Prüfung)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## Agentenintegrationen

| Client                                                                                                                                                                                 | Prüfung                                | Bereinigung                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | Sitzungen, Worktrees, Datenbanken      | [SQLite-Datenbank offline komprimieren](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Sitzungen, Protokolle, Caches          | Debug-Protokolle und Changelog-Cache entfernen                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Arbeitsbereiche, Datenbank, Protokolle | Alte Protokolle der Desktop-App entfernen                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Sitzungen, Prozessprotokolle           | Alte Prozessprotokolle der CLI entfernen                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | Agentenstatus, Protokolle              | `Zed.log.old` entfernen                                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Snapshots, Protokolle                  | Von den CLI-Protokollen mit Datum nur die neuesten zehn behalten                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Sitzungen, Speicher, Worktrees         | Alte Shell-Snapshots entfernen                                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Sitzungen, Datenbank, Protokolle       | Nummerierte Sicherungskopien der Protokolle entfernen                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Sitzungen, Tools                       | Übrig gebliebene Downloads von `fd` und `ripgrep` entfernen                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | Projektverlauf, Protokolle             | Alte Protokolle von Hintergrundprozessen entfernen                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Serverdaten, Traces                    | Rotierte Server-Traces entfernen                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Sitzungen, Datenbanken, Protokolle     | Veraltetes CLI-Protokoll entfernen                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | Projektverlauf, Debug-Protokolle       | Alte Debug-Protokolle entfernen und `latest` behalten                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI- und Serverprotokolle              | CLI-Protokolle mit Datum entfernen                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Projektprotokolle und Datenbank        | Rotierte Projektprotokolle entfernen                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Globale Protokolle und Sitzungen       | Rotierte globale Protokolle entfernen                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Prozessprotokolle                      | Protokolle beendeter Prozesse entfernen                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Startdiagnose                          | Alte Fehlerberichte entfernen                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Gateway-Protokolle                     | Rotierte Gateway-Protokolle entfernen                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | CLI-Protokolle                         | Nummerierte CLI-Protokolle entfernen                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | CLI-Protokolle mit Datum               | Die neuesten zehn behalten und ältere Protokolle entfernen                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Anwendungsprotokolle                   | Rotiertes Protokoll entfernen                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Protokolle des Update-Programms        | Alte Update-Protokolle entfernen                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Sitzungen, Speicher, Protokolle        | Bei unterstützten Builds Instrumentierungsprotokolle entfernen                                                                                   |

Mit `agentrinse clean --remove-provider-files zed` siehst du vorab, welche Dateien eines einzelnen Clients betroffen sind. Hier findest du die [Anbieter-IDs und die Dateien, die du entfernen kannst](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider). Mit `--apply` bestätigst du die endgültige Löschung.

## Bereinigung und Wiederherstellung

| Aktion                                                                                                                       | Risiko         | Auswirkung                                                              | Wiederherstellung               |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------- | ------------------------------- |
| 🌿 Worktree in Quarantäne verschieben                                                                                        | `recoverable`  | Verschiebt das Arbeitsverzeichnis und behält den Branch                 | `undo`                          |
| 🧾 Protokoll oder Cache in Quarantäne verschieben                                                                            | `recoverable`  | Verschiebt eine Datei aus der oberen Tabelle, die die Kriterien erfüllt | `undo`                          |
| 🧹 [Builds bereinigen](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)           | `safe`         | Löscht ein konfiguriertes Build-Verzeichnis                             | Neu bauen                       |
| 🗜️ Codex-Datenbank komprimieren                                                                                              | `experimental` | Behält eine Sicherungskopie der Datenbank                               | `undo` vor der nächsten Nutzung |
| 🧽 [Dateien entfernen](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | Gibt sofort Speicherplatz für einen Client frei                         | Nicht möglich                   |
| 🗑️ [Endgültig löschen](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                 | `destructive`  | Löscht ausgewählte Sicherungskopien dauerhaft                           | Nicht möglich                   |

**Die Quarantäne gibt erst dann Speicherplatz frei, wenn du die Dateien endgültig löschst.** Ein Plan der Stufe `recoverable` kann auch eine Build-Bereinigung der Stufe `safe` enthalten. Diese kannst du nicht rückgängig machen.

<details>
<summary><strong>Geprüften Plan anwenden oder einen Worktree wiederherstellen</strong></summary>

Die Vorschau speichert einen Plan und schützt deinen aktuellen Worktree. Standardmäßig kommen nur andere Worktrees infrage, die seit mindestens 14 Tagen inaktiv sind und keine offenen Änderungen enthalten. Alle Commits müssen ins Remote-Repository übertragen sein. Bei `Eligible actions: 0` findest du die Gründe im gespeicherten Bericht `Audit`.

Kopiere die Pfade für `Plan` und `Config` aus derselben Vorschau. Prüfe für jede Aktion die Felder `type` und `target.path`.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

Wende den Plan nur an, wenn du mit allen Aktionen einverstanden bist. AgentRinse prüft jedes Ziel erneut. Pläne laufen standardmäßig nach 30 Minuten ab.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

Mit `agentrinse history` findest du die ID des Durchlaufs. Mit `agentrinse undo RUN_ID` stellst du Dateien aus der Quarantäne wieder her. Mit `agentrinse purge --run RUN_ID` siehst du vorab, was endgültig gelöscht würde.

</details>

<details>
<summary><strong>Befehle auf einen Blick</strong></summary>

| Aufgabe                                                                                                                                | Befehl                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Voraussetzungen prüfen                                                                                                                 | `agentrinse doctor`                                        |
| Ein eigenes [Worktree-Verzeichnis](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md) durchsuchen                   | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| Git-Speicherbelegung vom Haupt-Worktree aus prüfen                                                                                     | `agentrinse git-inventory --repo "$PWD"`                   |
| Größe des standardmäßigen [npm-Caches](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md) messen                      | `agentrinse storage --rule npm.content --measure`          |
| Zwei Clients prüfen, ohne einen Bericht zu speichern                                                                                   | `agentrinse audit --quick --providers codex,claude --json` |
| [Unterstützte Tools](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md) auflisten                                    | `agentrinse adapters`                                      |
| [Docker- und Laufzeiteinstellungen](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) prüfen | `agentrinse config show`                                   |
| Bisherige Bereinigungen auflisten                                                                                                      | `agentrinse history`                                       |
| Abgelaufene Sicherungskopien vorab anzeigen                                                                                            | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>Weitere Installationsmöglichkeiten</strong></summary>

| Methode                                   | Befehl                                   |
| ----------------------------------------- | ---------------------------------------- |
| Einmaliger Scan ohne globale Installation | `npx agentrinse worktrees --measure`     |
| Homebrew                                  | `brew install vincentkoc/tap/agentrinse` |
| pnpm                                      | `pnpm add -g agentrinse`                 |

</details>

[Automatisierung](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Agenten-Skill](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Mitwirken](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
