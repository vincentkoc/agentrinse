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

<table>
  <thead>
    <tr>
      <th scope="col">Client</th>
      <th scope="col">Prüfung</th>
      <th scope="col">Bereinigung</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> <a href="https://docs.openclaw.ai/">OpenClaw</a></td>
      <td>Sitzungen, Speicher, Worktrees</td>
      <td>Alte Shell-Snapshots entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> <a href="https://code.claude.com/docs/en/overview">Claude Code</a></td>
      <td>Sitzungen, Protokolle, Caches</td>
      <td>Debug-Protokolle und Changelog-Cache entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> <a href="https://github.com/cline/cline">Cline CLI</a></td>
      <td>Sitzungen, Datenbanken, Protokolle</td>
      <td>Veraltetes CLI-Protokoll entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> <a href="https://github.com/continuedev/continue">Continue CLI</a></td>
      <td>CLI-Protokolle</td>
      <td>Nummerierte CLI-Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> <a href="https://github.com/charmbracelet/crush">Crush</a></td>
      <td>Projektprotokolle und Datenbank</td>
      <td>Rotierte Projektprotokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> <a href="https://cursor.com/docs">Cursor</a></td>
      <td>Arbeitsbereiche, Datenbank, Protokolle</td>
      <td>Alte Protokolle der Desktop-App entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> <a href="https://github.com/langchain-ai/deepagents">Deep Agents Code</a></td>
      <td>Protokolle des Update-Programms</td>
      <td>Alte Update-Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a></td>
      <td>Startdiagnose</td>
      <td>Alte Fehlerberichte entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> <a href="https://github.com/google-gemini/gemini-cli">Gemini CLI</a></td>
      <td>Projektverlauf, Protokolle</td>
      <td>Alte Protokolle von Hintergrundprozessen entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> <a href="https://github.com/github/copilot-cli">GitHub Copilot CLI</a></td>
      <td>Sitzungen, Prozessprotokolle</td>
      <td>Alte Prozessprotokolle der CLI entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> <a href="https://github.com/aaif-goose/goose">Goose</a></td>
      <td>CLI- und Serverprotokolle</td>
      <td>CLI-Protokolle mit Datum entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> <a href="https://docs.x.ai/build/overview">Grok Build</a></td>
      <td>Sitzungen, Speicher, Protokolle</td>
      <td>Bei unterstützten Builds Instrumentierungsprotokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a></td>
      <td>Sitzungen, Datenbank, Protokolle</td>
      <td>Nummerierte Sicherungskopien der Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> <a href="https://github.com/Kilo-Org/kilocode">Kilo Code</a></td>
      <td>CLI-Protokolle mit Datum</td>
      <td>Die neuesten zehn behalten und ältere Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> <a href="https://github.com/MoonshotAI/kimi-code">Kimi Code</a></td>
      <td>Globale Protokolle und Sitzungen</td>
      <td>Rotierte globale Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> <a href="https://github.com/mistralai/mistral-vibe">Mistral Vibe</a></td>
      <td>Anwendungsprotokolle</td>
      <td>Rotiertes Protokoll entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> <a href="https://github.com/HKUDS/nanobot">nanobot</a></td>
      <td>Gateway-Protokolle</td>
      <td>Rotierte Gateway-Protokolle entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a></td>
      <td>Prozessprotokolle</td>
      <td>Protokolle beendeter Prozesse entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> <a href="https://github.com/openai/codex">OpenAI Codex</a></td>
      <td>Sitzungen, Worktrees, Datenbanken</td>
      <td><a href="https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database">SQLite-Datenbank offline komprimieren</a></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> <a href="https://opencode.ai/">OpenCode</a></td>
      <td>Snapshots, Protokolle</td>
      <td>Von den CLI-Protokollen mit Datum nur die neuesten zehn behalten</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> <a href="https://github.com/earendil-works/pi">Pi</a></td>
      <td>Sitzungen, Tools</td>
      <td>Übrig gebliebene Downloads von <code>fd</code> und <code>ripgrep</code> entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> <a href="https://github.com/QwenLM/qwen-code">Qwen Code</a></td>
      <td>Projektverlauf, Debug-Protokolle</td>
      <td>Alte Debug-Protokolle entfernen und <code>latest</code> behalten</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> <a href="https://github.com/pingdotgg/t3code">T3 Code</a></td>
      <td>Serverdaten, Traces</td>
      <td>Rotierte Server-Traces entfernen</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> <a href="https://zed.dev/docs/ai/overview">Zed</a></td>
      <td>Agentenstatus, Protokolle</td>
      <td><code>Zed.log.old</code> entfernen</td>
    </tr>
  </tbody>
</table>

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
