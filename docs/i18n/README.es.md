<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse: una langosta bajo una ducha de mano"/>

# agentrinse 🫧

Limpia como por arte de magia la basura que dejan tus agentes de programación.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![Licencia MIT](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · **Español** · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

Consulta cuánto espacio en disco usan tus agentes de programación. Previsualiza la limpieza desde el árbol de trabajo que quieres conservar. AgentRinse protege el trabajo en curso, las ramas, los cambios guardados con Git stash y el historial de chat.

Elige qué directorios de compilación quieres limpiar y cuánto tiempo quieres conservarlos. Para añadir una herramienta o una caché, [adapta una regla existente](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). Programa AgentRinse con cron para [ejecutar la limpieza en segundo plano](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile) antes de que las compilaciones antiguas llenen el disco.

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (solo auditoría)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## Integraciones con agentes

| Cliente                                                                                                                                                                                | Qué se comprueba                                 | Limpieza                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | Sesiones, árboles de trabajo y bases de datos    | [Compactación de bases de datos SQLite sin conexión](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Sesiones, registros y cachés                     | Elimina los registros de depuración y la caché del historial de cambios                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Espacios de trabajo, base de datos y registros   | Elimina los registros antiguos de la aplicación de escritorio                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Sesiones y registros de procesos                 | Elimina los registros antiguos de los procesos de la CLI                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | Estado del agente y registros                    | Elimina `Zed.log.old`                                                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Instantáneas y registros                         | Elimina los registros de la CLI con fecha, salvo los diez más recientes                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Sesiones, memoria y árboles de trabajo           | Elimina las instantáneas antiguas del shell                                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Sesiones, base de datos y registros              | Elimina las copias de seguridad numeradas de los registros                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Sesiones y herramientas                          | Elimina los archivos que quedan tras descargar `fd` y `ripgrep`                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | Historial de proyectos y registros               | Elimina los registros antiguos de procesos en segundo plano                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Datos del servidor y trazas                      | Elimina las trazas del servidor archivadas por rotación                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Sesiones, bases de datos y registros             | Elimina el registro obsoleto de la CLI                                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | Historial de proyectos y registros de depuración | Elimina los registros de depuración antiguos y conserva `latest`                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | Registros de la CLI y del servidor               | Elimina los registros de la CLI con fecha                                                                                                                     |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Registros y base de datos del proyecto           | Elimina los registros del proyecto archivados por rotación                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Registros globales y sesiones                    | Elimina los registros globales archivados por rotación                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Registros de procesos                            | Elimina los registros de procesos que ya terminaron                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Diagnósticos de inicio                           | Elimina los informes de fallos antiguos                                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Registros de la puerta de enlace                 | Elimina los registros de la puerta de enlace archivados por rotación                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | Registros de la CLI                              | Elimina los registros numerados de la CLI                                                                                                                     |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | Registros de la CLI con fecha                    | Conserva los diez más recientes y elimina los anteriores                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Registros de la aplicación                       | Elimina el registro archivado por rotación                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Registros del actualizador                       | Elimina los registros antiguos de actualizaciones                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Sesiones, memoria y registros                    | Elimina los registros de instrumentación en las versiones compatibles                                                                                         |

Usa `agentrinse clean --remove-provider-files zed` para ver qué archivos se eliminarían de un solo cliente. Consulta los [identificadores de proveedor y los archivos que se pueden eliminar](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider). Añade `--apply` para confirmar la eliminación permanente.

## Limpieza y recuperación

| Acción                                                                                                                             | Riesgo         | Qué ocurre                                                        | Recuperación                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------- | ------------------------------- |
| 🌿 Poner un árbol de trabajo en cuarentena                                                                                         | `recoverable`  | Mueve el árbol de trabajo y conserva la rama                      | `undo`                          |
| 🧾 Poner un registro o una caché en cuarentena                                                                                     | `recoverable`  | Mueve un archivo de la tabla anterior que cumpla los requisitos   | `undo`                          |
| 🧹 [Limpieza de compilaciones](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)         | `safe`         | Elimina un directorio de compilación configurado                  | Volver a compilar               |
| 🗜️ Compactación de Codex                                                                                                           | `experimental` | Conserva una copia de seguridad de la base de datos               | `undo` antes de volver a usarla |
| 🧽 [Eliminación de archivos](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | Libera de inmediato el espacio que ocupa un cliente               | No es posible                   |
| 🗑️ [Purga](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                                   | `destructive`  | Elimina de forma permanente las copias de seguridad seleccionadas | No es posible                   |

**La cuarentena no libera espacio hasta que purgas los archivos.** Un plan `recoverable` también puede incluir la limpieza de compilaciones de tipo `safe`. Esta operación no se puede deshacer.

<details>
<summary><strong>Aplicar un plan revisado o restaurar un árbol de trabajo</strong></summary>

La vista previa guarda un plan y protege el árbol de trabajo actual. Por defecto, los demás árboles deben llevar al menos 14 días sin actividad, sin cambios pendientes y con todos los commits enviados al remoto. Si ves `Eligible actions: 0`, consulta el informe `Audit` guardado para averiguar por qué.

Copia las rutas de `Plan` y `Config` de la misma vista previa. Comprueba los campos `type` y `target.path` de cada acción.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

Aplica el plan solo si apruebas todas las acciones. AgentRinse vuelve a comprobar cada destino. Por defecto, los planes caducan a los 30 minutos.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

Busca el identificador de ejecución con `agentrinse history`. Usa `agentrinse undo RUN_ID` para restaurar los archivos en cuarentena o `agentrinse purge --run RUN_ID` para ver qué se eliminaría de forma permanente.

</details>

<details>
<summary><strong>Guía rápida de comandos</strong></summary>

| Tarea                                                                                                                                                         | Comando                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Comprobar los requisitos previos                                                                                                                              | `agentrinse doctor`                                        |
| Analizar un [directorio de árboles de trabajo](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md) personalizado                            | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| Inspeccionar el almacenamiento de Git desde el árbol de trabajo principal                                                                                     | `agentrinse git-inventory --repo "$PWD"`                   |
| Medir el tamaño de la [caché de npm](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md) predeterminada                                       | `agentrinse storage --rule npm.content --measure`          |
| Comprobar dos clientes sin guardar un informe                                                                                                                 | `agentrinse audit --quick --providers codex,claude --json` |
| Ver las [herramientas compatibles](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)                                                       | `agentrinse adapters`                                      |
| Comprobar la [configuración de Docker y del entorno de ejecución](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) | `agentrinse config show`                                   |
| Ver el historial de limpiezas                                                                                                                                 | `agentrinse history`                                       |
| Ver las copias de seguridad caducadas antes de purgarlas                                                                                                      | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>Otras formas de instalación</strong></summary>

| Método                             | Comando                                  |
| ---------------------------------- | ---------------------------------------- |
| Un análisis sin instalación global | `npx agentrinse worktrees --measure`     |
| Homebrew                           | `brew install vincentkoc/tap/agentrinse` |
| pnpm                               | `pnpm add -g agentrinse`                 |

</details>

[Automatización](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Habilidad para agentes](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Cómo contribuir](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
