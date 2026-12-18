<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse: омара ополаскивают из ручного душа"/>

# agentrinse 🫧

Как по волшебству убирайте мусор, который оставляют ваши ИИ-агенты для разработки.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![Лицензия MIT](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · **Русский**

Узнайте, сколько места на диске занимают агенты для разработки. Запустите предварительный просмотр очистки из рабочего дерева, которое хотите сохранить. AgentRinse защищает текущую работу, ветки, изменения в Git stash и историю чатов.

Выберите каталоги сборки для очистки и укажите срок их хранения. Чтобы добавить поддержку нового инструмента или кеша, [измените существующее правило](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). Настройте запуск AgentRinse по расписанию через cron, чтобы [выполнять очистку в фоне](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile), пока старые сборки не заполнили диск.

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (только аудит)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## Интеграции с агентами

<table>
  <thead>
    <tr>
      <th scope="col">Клиент</th>
      <th scope="col">Что проверяется</th>
      <th scope="col">Что очищается</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> <a href="https://docs.openclaw.ai/">OpenClaw</a></td>
      <td>Сеансы, память, рабочие деревья</td>
      <td>Старые снимки состояния оболочки</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> <a href="https://code.claude.com/docs/en/overview">Claude Code</a></td>
      <td>Сеансы, журналы, кеши</td>
      <td>Отладочные журналы и кеш истории изменений</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> <a href="https://github.com/cline/cline">Cline CLI</a></td>
      <td>Сеансы, базы данных, журналы</td>
      <td>Устаревший журнал CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> <a href="https://github.com/continuedev/continue">Continue CLI</a></td>
      <td>Журналы CLI</td>
      <td>Пронумерованные журналы CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> <a href="https://github.com/charmbracelet/crush">Crush</a></td>
      <td>Журналы и база данных проекта</td>
      <td>Журналы проекта после ротации</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> <a href="https://cursor.com/docs">Cursor</a></td>
      <td>Рабочие пространства, база данных, журналы</td>
      <td>Старые журналы настольного приложения</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> <a href="https://github.com/langchain-ai/deepagents">Deep Agents Code</a></td>
      <td>Журналы программы обновления</td>
      <td>Старые журналы обновлений</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a></td>
      <td>Диагностика запуска</td>
      <td>Старые отчёты о сбоях</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> <a href="https://github.com/google-gemini/gemini-cli">Gemini CLI</a></td>
      <td>История проектов, журналы</td>
      <td>Старые журналы фоновых процессов</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> <a href="https://github.com/github/copilot-cli">GitHub Copilot CLI</a></td>
      <td>Сеансы, журналы процессов</td>
      <td>Старые журналы процессов CLI</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> <a href="https://github.com/aaif-goose/goose">Goose</a></td>
      <td>Журналы CLI и сервера</td>
      <td>Журналы CLI с датой</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> <a href="https://docs.x.ai/build/overview">Grok Build</a></td>
      <td>Сеансы, память, журналы</td>
      <td>Журналы инструментирования в поддерживаемых сборках</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a></td>
      <td>Сеансы, база данных, журналы</td>
      <td>Пронумерованные резервные копии журналов</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> <a href="https://github.com/Kilo-Org/kilocode">Kilo Code</a></td>
      <td>Журналы CLI с датой</td>
      <td>Все журналы, кроме десяти самых новых</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> <a href="https://github.com/MoonshotAI/kimi-code">Kimi Code</a></td>
      <td>Глобальные журналы и сеансы</td>
      <td>Глобальные журналы после ротации</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> <a href="https://github.com/mistralai/mistral-vibe">Mistral Vibe</a></td>
      <td>Журналы приложения</td>
      <td>Журнал после ротации</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> <a href="https://github.com/HKUDS/nanobot">nanobot</a></td>
      <td>Журналы шлюза</td>
      <td>Журналы шлюза после ротации</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a></td>
      <td>Журналы процессов</td>
      <td>Журналы завершённых процессов</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> <a href="https://github.com/openai/codex">OpenAI Codex</a></td>
      <td>Сеансы, рабочие деревья, базы данных</td>
      <td><a href="https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database">Уплотнение базы SQLite в автономном режиме</a></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> <a href="https://opencode.ai/">OpenCode</a></td>
      <td>Снимки, журналы</td>
      <td>Журналы CLI с датой, кроме десяти самых новых</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> <a href="https://github.com/earendil-works/pi">Pi</a></td>
      <td>Сеансы, инструменты</td>
      <td>Файлы, оставшиеся после загрузки <code>fd</code> и <code>ripgrep</code></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> <a href="https://github.com/QwenLM/qwen-code">Qwen Code</a></td>
      <td>История проектов, отладочные журналы</td>
      <td>Старые отладочные журналы, кроме <code>latest</code></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> <a href="https://github.com/pingdotgg/t3code">T3 Code</a></td>
      <td>Данные сервера, трассировки</td>
      <td>Файлы трассировки сервера после ротации</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> <a href="https://zed.dev/docs/ai/overview">Zed</a></td>
      <td>Состояние агента, журналы</td>
      <td>Файл <code>Zed.log.old</code></td>
    </tr>
  </tbody>
</table>

Команда `agentrinse clean --remove-provider-files zed` покажет, какие файлы одного клиента можно удалить. См. [идентификаторы провайдеров и список подходящих файлов](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider). Чтобы подтвердить безвозвратное удаление, добавьте `--apply`.

## Очистка и восстановление

| Действие                                                                                                                   | Риск           | Что происходит                                                  | Восстановление                          |
| -------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------- | --------------------------------------- |
| 🌿 Карантин рабочего дерева                                                                                                | `recoverable`  | Перемещает рабочее дерево, сохраняя ветку                       | `undo`                                  |
| 🧾 Карантин журнала или кеша                                                                                               | `recoverable`  | Перемещает файл из таблицы выше, если он соответствует условиям | `undo`                                  |
| 🧹 [Очистка сборки](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)            | `safe`         | Удаляет каталог сборки, указанный в настройках                  | Повторная сборка                        |
| 🗜️ Уплотнение базы Codex                                                                                                   | `experimental` | Сохраняет резервную копию базы данных                           | `undo` до следующего использования базы |
| 🧽 [Удаление файлов](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | Сразу освобождает место, занятое файлами одного клиента         | Невозможно                              |
| 🗑️ [Очистка карантина](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)               | `destructive`  | Безвозвратно удаляет выбранные резервные копии                  | Невозможно                              |

**Перемещение в карантин не освобождает место на диске. Для этого нужно окончательно удалить файлы.** План уровня `recoverable` может включать и очистку сборки с уровнем `safe`. Отменить такую очистку нельзя.

<details>
<summary><strong>Применение проверенного плана или восстановление рабочего дерева</strong></summary>

При предварительном просмотре AgentRinse сохраняет план и защищает текущее рабочее дерево. По умолчанию другие рабочие деревья должны быть неактивны не менее 14 дней и не содержать незакоммиченных изменений. Все коммиты должны быть отправлены в удалённый репозиторий. Если вы видите `Eligible actions: 0`, причины указаны в сохранённом отчёте `Audit`.

Скопируйте пути `Plan` и `Config` из одного и того же предварительного просмотра. Проверьте поля `type` и `target.path` для каждого действия.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

Применяйте план, только если вы согласны со всеми действиями. AgentRinse повторно проверит каждый объект. По умолчанию срок действия плана составляет 30 минут.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

Найдите идентификатор запуска с помощью `agentrinse history`. Чтобы восстановить файлы из карантина, выполните `agentrinse undo RUN_ID`. Чтобы заранее увидеть, какие файлы будут удалены безвозвратно, выполните `agentrinse purge --run RUN_ID`.

</details>

<details>
<summary><strong>Краткий справочник команд</strong></summary>

| Задача                                                                                                                                      | Команда                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Проверить системные требования                                                                                                              | `agentrinse doctor`                                        |
| Просканировать указанный [каталог рабочих деревьев](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md)                   | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| Проверить, сколько места занимает Git, из основного рабочего дерева                                                                         | `agentrinse git-inventory --repo "$PWD"`                   |
| Измерить размер стандартного [кеша npm](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md)                                 | `agentrinse storage --rule npm.content --measure`          |
| Проверить два клиента без сохранения отчёта                                                                                                 | `agentrinse audit --quick --providers codex,claude --json` |
| Вывести список [поддерживаемых инструментов](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)                           | `agentrinse adapters`                                      |
| Проверить [настройки Docker и среды выполнения](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) | `agentrinse config show`                                   |
| Показать историю запусков очистки                                                                                                           | `agentrinse history`                                       |
| Просмотреть резервные копии с истёкшим сроком хранения                                                                                      | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>Другие способы установки</strong></summary>

| Способ                                        | Команда                                  |
| --------------------------------------------- | ---------------------------------------- |
| Разовое сканирование без глобальной установки | `npx agentrinse worktrees --measure`     |
| Homebrew                                      | `brew install vincentkoc/tap/agentrinse` |
| pnpm                                          | `pnpm add -g agentrinse`                 |

</details>

[Автоматизация](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Навык для агента](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Как внести вклад](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
