<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse: 손에 든 샤워기로 바닷가재를 씻는 모습"/>

# agentrinse 🫧

코딩 에이전트가 남긴 찌꺼기를 마법처럼 알아서 치워 줍니다.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![MIT 라이선스](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · **한국어** · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

코딩 에이전트가 디스크 공간을 얼마나 쓰는지 확인하세요. 남겨 둘 작업 트리에서 정리할 항목을 미리 볼 수 있습니다. AgentRinse는 진행 중인 작업, 브랜치, Git 스태시, 채팅 기록을 보호합니다.

정리할 빌드 디렉터리와 보관 기간을 선택하세요. 새 도구나 캐시를 지원하려면 [기존 규칙을 수정하세요](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). 오래된 빌드가 디스크를 가득 채우기 전에 cron으로 AgentRinse를 예약해 [백그라운드에서 정리를 실행하세요](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile).

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (점검만 가능)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## 에이전트 연동

| 클라이언트                                                                                                                                                                             | 점검 대상                     | 정리 작업                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | 세션, 작업 트리, 데이터베이스 | [오프라인 SQLite 데이터베이스 압축](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | 세션, 로그, 캐시              | 디버그 로그와 변경 이력 캐시 정리                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | 작업 공간, 데이터베이스, 로그 | 오래된 데스크톱 앱 로그 정리                                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | 세션, 프로세스 로그           | 오래된 CLI 프로세스 로그 정리                                                                                                                |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | 에이전트 상태, 로그           | `Zed.log.old` 정리                                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | 스냅샷, 로그                  | 날짜가 붙은 CLI 로그 중 최근 10개만 남기고 정리                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | 세션, 메모리, 작업 트리       | 오래된 셸 스냅샷 정리                                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | 세션, 데이터베이스, 로그      | 번호가 붙은 로그 백업 정리                                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | 세션, 도구                    | 다운로드 후 남은 `fd` 및 `ripgrep` 파일 정리                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | 프로젝트 이력, 로그           | 오래된 백그라운드 프로세스 로그 정리                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | 서버 데이터, 추적 기록        | 순환 보관된 서버 추적 기록 정리                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | 세션, 데이터베이스, 로그      | 더 이상 쓰지 않는 CLI 로그 정리                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | 프로젝트 이력, 디버그 로그    | `latest`를 남기고 오래된 디버그 로그 정리                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI 및 서버 로그              | 날짜가 붙은 CLI 로그 정리                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | 프로젝트 로그 및 데이터베이스 | 순환 보관된 프로젝트 로그 정리                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | 전역 로그 및 세션             | 순환 보관된 전역 로그 정리                                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | 프로세스 로그                 | 종료된 프로세스의 로그 정리                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | 시작 진단 정보                | 오래된 오류 보고서 정리                                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | 게이트웨이 로그               | 순환 보관된 게이트웨이 로그 정리                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | CLI 로그                      | 번호가 붙은 CLI 로그 정리                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | 날짜가 붙은 CLI 로그          | 최근 10개를 남기고 이전 로그 정리                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | 애플리케이션 로그             | 순환 보관된 로그 정리                                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | 업데이트 도구 로그            | 오래된 업데이트 로그 정리                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | 세션, 메모리, 로그            | 지원되는 빌드에서 계측 로그 정리                                                                                                             |

`agentrinse clean --remove-provider-files zed`로 특정 클라이언트의 삭제 대상 파일을 미리 보세요. [제공자 ID와 정리 가능한 파일](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider)을 확인하세요. `--apply`를 추가하면 파일을 영구 삭제합니다.

## 정리 및 복구

| 작업                                                                                                                 | 위험 등급      | 처리 내용                                 | 복구 방법                      |
| -------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------- | ------------------------------ |
| 🌿 작업 트리 격리                                                                                                    | `recoverable`  | 브랜치는 유지하고 작업 트리 이동          | `undo`                         |
| 🧾 로그 또는 캐시 격리                                                                                               | `recoverable`  | 위 표에서 조건에 맞는 파일 이동           | `undo`                         |
| 🧹 [빌드 정리](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)           | `safe`         | 설정에 지정된 빌드 디렉터리 삭제          | 다시 빌드                      |
| 🗜️ Codex 데이터베이스 압축                                                                                           | `experimental` | 데이터베이스 백업 보관                    | 다시 사용하기 전에 `undo` 실행 |
| 🧽 [파일 삭제](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | 특정 클라이언트가 차지한 공간을 즉시 확보 | 복구 불가                      |
| 🗑️ [영구 삭제](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                 | `destructive`  | 선택한 백업을 영구 삭제                   | 복구 불가                      |

**격리만으로는 공간이 확보되지 않습니다. 격리한 항목을 영구 삭제해야 합니다.** `recoverable` 계획에도 `safe` 등급의 빌드 정리가 포함될 수 있습니다. 빌드 정리는 되돌릴 수 없습니다.

<details>
<summary><strong>검토한 계획 적용 또는 작업 트리 복원</strong></summary>

미리 보기를 실행하면 계획을 저장하고 현재 작업 트리를 보호합니다. 기본적으로 다른 작업 트리는 커밋하지 않은 변경 사항이 없고, 모든 커밋을 푸시했으며, 14일 이상 사용하지 않은 경우에만 정리 대상이 됩니다. `Eligible actions: 0`이 표시되면 저장된 `Audit`에서 이유를 확인하세요.

같은 미리 보기 결과에서 `Plan`과 `Config` 경로를 복사하세요. 각 작업의 `type`과 `target.path`를 확인하세요.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

모든 작업에 동의할 때만 계획을 적용하세요. AgentRinse가 각 대상을 다시 확인합니다. 계획은 기본적으로 30분 후에 만료됩니다.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

`agentrinse history`로 실행 ID를 찾으세요. 격리한 파일을 복원하려면 `agentrinse undo RUN_ID`를, 영구 삭제할 항목을 미리 보려면 `agentrinse purge --run RUN_ID`를 실행하세요.

</details>

<details>
<summary><strong>명령어 한눈에 보기</strong></summary>

| 작업                                                                                                                     | 명령어                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 필수 조건 확인                                                                                                           | `agentrinse doctor`                                        |
| 사용자가 지정한 [작업 트리 디렉터리](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md) 스캔          | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| 기본 작업 트리에서 Git 저장 공간 확인                                                                                    | `agentrinse git-inventory --repo "$PWD"`                   |
| 기본 [npm 캐시](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md) 용량 측정                            | `agentrinse storage --rule npm.content --measure`          |
| 보고서를 저장하지 않고 클라이언트 두 개 점검                                                                             | `agentrinse audit --quick --providers codex,claude --json` |
| [지원 도구](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md) 목록 표시                               | `agentrinse adapters`                                      |
| [Docker 및 런타임 설정](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) 확인 | `agentrinse config show`                                   |
| 이전 정리 실행 기록 조회                                                                                                 | `agentrinse history`                                       |
| 만료된 백업 미리 보기                                                                                                    | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>다른 설치 방법</strong></summary>

| 방법                      | 명령어                                   |
| ------------------------- | ---------------------------------------- |
| 전역 설치 없이 한 번 스캔 | `npx agentrinse worktrees --measure`     |
| Homebrew                  | `brew install vincentkoc/tap/agentrinse` |
| pnpm                      | `pnpm add -g agentrinse`                 |

</details>

[자동화](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [에이전트 스킬](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [기여 가이드](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
