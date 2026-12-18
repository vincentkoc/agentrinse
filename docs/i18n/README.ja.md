<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse：ハンドシャワーでロブスターを洗う様子"/>

# agentrinse 🫧

コーディングエージェントが残したゴミを、魔法のように自動でお掃除。

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![MIT ライセンス](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · **日本語** · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

コーディングエージェントが使っているディスク容量を確認できます。残したい作業ツリーからクリーンアップの内容をプレビューしてください。AgentRinse は進行中の作業、ブランチ、Git のスタッシュ、チャット履歴を保護します。

クリーンアップするビルドディレクトリと保存期間を選べます。新しいツールやキャッシュに対応するには、[既存のルールを変更](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture)してください。cron で AgentRinse を定期実行すれば、古いビルドでディスクがいっぱいになる前に[バックグラウンドでクリーンアップ](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile)できます。

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (監査のみ)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## エージェントとの連携

| クライアント                                                                                                                                                                           | 確認対象                             | クリーンアップ内容                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | セッション、作業ツリー、データベース | [オフラインでの SQLite データベースの最適化](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | セッション、ログ、キャッシュ         | デバッグログと変更履歴のキャッシュを削除                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | ワークスペース、データベース、ログ   | 古いデスクトップアプリのログを削除                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | セッション、プロセスログ             | 古い CLI プロセスログを削除                                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | エージェントの状態、ログ             | `Zed.log.old` を削除                                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | スナップショット、ログ               | 日付付きの CLI ログを最新の 10 件だけ残して削除                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | セッション、メモリ、作業ツリー       | 古いシェルのスナップショットを削除                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | セッション、データベース、ログ       | 番号付きのログバックアップを削除                                                                                                                      |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | セッション、ツール                   | ダウンロード後に残った `fd` と `ripgrep` のファイルを削除                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | プロジェクト履歴、ログ               | 古いバックグラウンドプロセスのログを削除                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | サーバーデータ、トレース             | ローテーション済みのサーバートレースを削除                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | セッション、データベース、ログ       | 古くなった CLI ログを削除                                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | プロジェクト履歴、デバッグログ       | `latest` を残して古いデバッグログを削除                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI とサーバーのログ                 | 日付付きの CLI ログを削除                                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | プロジェクトのログとデータベース     | ローテーション済みのプロジェクトログを削除                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | グローバルログとセッション           | ローテーション済みのグローバルログを削除                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | プロセスログ                         | 終了したプロセスのログを削除                                                                                                                          |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | 起動時の診断情報                     | 古い障害レポートを削除                                                                                                                                |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | ゲートウェイログ                     | ローテーション済みのゲートウェイログを削除                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | CLI ログ                             | 番号付きの CLI ログを削除                                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | 日付付きの CLI ログ                  | 最新の 10 件を残して古いログを削除                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | アプリケーションログ                 | ローテーション済みのログを削除                                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | アップデーターのログ                 | 古い更新ログを削除                                                                                                                                    |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | セッション、メモリ、ログ             | 対応ビルドで計測ログを削除                                                                                                                            |

`agentrinse clean --remove-provider-files zed` で、特定のクライアントの削除対象ファイルをプレビューできます。[プロバイダー ID と対象ファイル](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider)を確認してください。`--apply` を付けると、ファイルを完全に削除します。

## クリーンアップと復元

| 操作                                                                                                                      | リスク         | 処理内容                                 | 復元方法          |
| ------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------- | ----------------- |
| 🌿 作業ツリーの隔離                                                                                                       | `recoverable`  | ブランチを残して作業ツリーを移動         | `undo`            |
| 🧾 ログまたはキャッシュの隔離                                                                                             | `recoverable`  | 上の表にある対象ファイルを移動           | `undo`            |
| 🧹 [ビルドのクリーンアップ](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)   | `safe`         | 設定で指定したビルドディレクトリを削除   | 再ビルド          |
| 🗜️ Codex データベースの最適化                                                                                             | `experimental` | データベースのバックアップを保持         | 再使用前に `undo` |
| 🧽 [ファイルの削除](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | 特定のクライアントが使う容量をすぐに解放 | 復元不可          |
| 🗑️ [完全削除](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                       | `destructive`  | 選択したバックアップを完全に削除         | 復元不可          |

**隔離しただけでは空き容量は増えません。完全に削除する必要があります。** `recoverable` のプランにも、`safe` に分類されるビルドのクリーンアップが含まれることがあります。この操作は取り消せません。

<details>
<summary><strong>確認済みのプランを適用する、または作業ツリーを復元する</strong></summary>

プレビューすると、プランが保存され、現在の作業ツリーは保護されます。既定では、他の作業ツリーは未コミットの変更がなく、すべてのコミットをプッシュ済みで、14 日間以上使っていない場合のみ対象になります。`Eligible actions: 0` と表示されたら、保存された `Audit` で理由を確認してください。

同じプレビューから `Plan` と `Config` のパスをコピーします。各操作の `type` と `target.path` を確認してください。

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

すべての操作を承認できる場合にのみプランを適用してください。AgentRinse は各対象を再確認します。プランの有効期限は既定で 30 分です。

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

`agentrinse history` で実行 ID を調べます。隔離したファイルを復元するには `agentrinse undo RUN_ID` を、完全に削除する対象をプレビューするには `agentrinse purge --run RUN_ID` を使います。

</details>

<details>
<summary><strong>コマンド早見表</strong></summary>

| 目的                                                                                                                              | コマンド                                                   |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 前提条件を確認する                                                                                                                | `agentrinse doctor`                                        |
| 指定した[作業ツリーのディレクトリ](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md)をスキャンする            | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| メインの作業ツリーから Git のストレージ使用状況を調べる                                                                           | `agentrinse git-inventory --repo "$PWD"`                   |
| 既定の [npm キャッシュ](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md)の容量を測る                           | `agentrinse storage --rule npm.content --measure`          |
| レポートを保存せずに 2 つのクライアントを確認する                                                                                 | `agentrinse audit --quick --providers codex,claude --json` |
| [対応ツール](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)の一覧を表示する                                 | `agentrinse adapters`                                      |
| [Docker とランタイムの設定](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters)を確認する | `agentrinse config show`                                   |
| 過去のクリーンアップの実行履歴を表示する                                                                                          | `agentrinse history`                                       |
| 期限切れのバックアップをプレビューする                                                                                            | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>その他のインストール方法</strong></summary>

| 方法                                            | コマンド                                 |
| ----------------------------------------------- | ---------------------------------------- |
| グローバルにインストールせずに 1 回だけスキャン | `npx agentrinse worktrees --measure`     |
| Homebrew                                        | `brew install vincentkoc/tap/agentrinse` |
| pnpm                                            | `pnpm add -g agentrinse`                 |

</details>

[自動化](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [エージェントスキル](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [貢献ガイド](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
