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

| Клиент                                                                                                                                                                                 | Что проверяется                            | Что очищается                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | Сеансы, рабочие деревья, базы данных       | [Уплотнение базы SQLite в автономном режиме](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Сеансы, журналы, кеши                      | Отладочные журналы и кеш истории изменений                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Рабочие пространства, база данных, журналы | Старые журналы настольного приложения                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Сеансы, журналы процессов                  | Старые журналы процессов CLI                                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | Состояние агента, журналы                  | Файл `Zed.log.old`                                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Снимки, журналы                            | Журналы CLI с датой, кроме десяти самых новых                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Сеансы, память, рабочие деревья            | Старые снимки состояния оболочки                                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Сеансы, база данных, журналы               | Пронумерованные резервные копии журналов                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Сеансы, инструменты                        | Файлы, оставшиеся после загрузки `fd` и `ripgrep`                                                                                                     |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | История проектов, журналы                  | Старые журналы фоновых процессов                                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Данные сервера, трассировки                | Файлы трассировки сервера после ротации                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Сеансы, базы данных, журналы               | Устаревший журнал CLI                                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | История проектов, отладочные журналы       | Старые отладочные журналы, кроме `latest`                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | Журналы CLI и сервера                      | Журналы CLI с датой                                                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Журналы и база данных проекта              | Журналы проекта после ротации                                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Глобальные журналы и сеансы                | Глобальные журналы после ротации                                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Журналы процессов                          | Журналы завершённых процессов                                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Диагностика запуска                        | Старые отчёты о сбоях                                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Журналы шлюза                              | Журналы шлюза после ротации                                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | Журналы CLI                                | Пронумерованные журналы CLI                                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | Журналы CLI с датой                        | Все журналы, кроме десяти самых новых                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Журналы приложения                         | Журнал после ротации                                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Журналы программы обновления               | Старые журналы обновлений                                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Сеансы, память, журналы                    | Журналы инструментирования в поддерживаемых сборках                                                                                                   |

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
