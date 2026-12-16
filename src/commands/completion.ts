import { PROVIDER_IDS } from "../adapters/provider-specs.js";
import { fileRules } from "../rules/file-rule.js";
const fileProviders = [...new Set(fileRules.map((rule) => rule.provider))].join(" ");

const completionShells = ["bash", "zsh", "fish"] as const;
export type CompletionShell = (typeof completionShells)[number];

const COMMANDS = [
  "adapters",
  "apply",
  "audit",
  "clean",
  "completion",
  "config",
  "doctor",
  "history",
  "lock",
  "openclaw-pr-gc-diff",
  "plan",
  "purge",
  "show",
  "storage",
  "undo",
  "worktrees",
  "worktree-grades",
] as const;

const SUBCOMMANDS = {
  completion: [...completionShells],
  config: ["init", "path", "policy", "render", "show", "validate"],
  lock: ["recover", "status"],
  show: ["plan", "resource", "run"],
} as const;

function bashCompletion(): string {
  return `# bash completion for AgentRinse
_agentrinse_completion() {
  local current command previous
  current="\${COMP_WORDS[COMP_CWORD]}"
  command="\${COMP_WORDS[1]}"
  previous="\${COMP_WORDS[COMP_CWORD-1]}"

  if [[ "\${COMP_CWORD}" -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${COMMANDS.join(" ")}" -- "\${current}") )
    return
  fi

  if [[ "\${command}" == "audit" && "\${previous}" == "--providers" ]]; then
    COMPREPLY=( $(compgen -W "${PROVIDER_IDS.join(" ")}" -- "\${current}") )
    return
  fi

  if [[ "\${command}" == "clean" && "\${previous}" == "--remove-provider-files" ]]; then
    COMPREPLY=( $(compgen -W "${fileProviders}" -- "\${current}") )
    return
  fi

  case "\${command}" in
    clean) COMPREPLY=( $(compgen -W "--help --home --config --state-dir --profile --repo --remove-finished-worktrees --remove-provider-files --apply --yes --max-risk --json" -- "\${current}") ) ;;
    audit) COMPREPLY=( $(compgen -W "--help --home --config --json --ndjson --redact --output --state-dir --no-state --providers --quick --phase-timeout --allow-offline-vacuum --allow-owner-db-maintenance" -- "\${current}") ) ;;
    completion) COMPREPLY=( $(compgen -W "${SUBCOMMANDS.completion.join(" ")}" -- "\${current}") ) ;;
    config) COMPREPLY=( $(compgen -W "${SUBCOMMANDS.config.join(" ")}" -- "\${current}") ) ;;
    lock) COMPREPLY=( $(compgen -W "${SUBCOMMANDS.lock.join(" ")}" -- "\${current}") ) ;;
    show) COMPREPLY=( $(compgen -W "${SUBCOMMANDS.show.join(" ")}" -- "\${current}") ) ;;
    *) COMPREPLY=( $(compgen -W "--help --version --home --config --state-dir --json --ndjson --redact --yes --output --audit --plan --since --profile --apply --max-risk --expired --run --action --allow-offline-vacuum --allow-owner-db-maintenance" -- "\${current}") ) ;;
  esac
}
complete -F _agentrinse_completion agentrinse
`;
}

function zshCompletion(): string {
  return `#compdef agentrinse

_agentrinse() {
  local -a commands
  commands=(
${COMMANDS.map((command) => `    '${command}:${command}'`).join("\n")}
  )

  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi

  case "\${words[2]}" in
    clean) _arguments '--remove-provider-files[permanently remove eligible files on apply]:provider:(${fileProviders})' '*:argument:_files' ;;
    audit) _arguments '--no-state[do not persist audit state]' '--providers[comma-separated provider IDs]:providers:(${PROVIDER_IDS.join(" ")})' '--quick[bounded provider inventory without size measurement]' '--phase-timeout[cooperative per-phase quick inventory cutoff]:duration:' '*:argument:_files' ;;
    completion) _values 'shell' ${SUBCOMMANDS.completion.join(" ")} ;;
    config) _values 'config command' ${SUBCOMMANDS.config.join(" ")} ;;
    lock) _values 'lock command' ${SUBCOMMANDS.lock.join(" ")} ;;
    show) _values 'show command' ${SUBCOMMANDS.show.join(" ")} ;;
    *) _arguments '*:argument:_files' ;;
  esac
}

compdef _agentrinse agentrinse
`;
}

function fishCompletion(): string {
  const lines = [
    "# fish completion for AgentRinse",
    "complete -c agentrinse -f",
    ...COMMANDS.map(
      (command) =>
        `complete -c agentrinse -n '__fish_use_subcommand' -a '${command}' -d '${command}'`,
    ),
  ];
  for (const [command, subcommands] of Object.entries(SUBCOMMANDS)) {
    for (const subcommand of subcommands) {
      lines.push(
        `complete -c agentrinse -n '__fish_seen_subcommand_from ${command}' -a '${subcommand}'`,
      );
    }
  }
  lines.push(
    `complete -c agentrinse -n '__fish_seen_subcommand_from clean' -l remove-provider-files -r -a '${fileProviders}' -d 'Permanently remove eligible files on apply'`,
    "complete -c agentrinse -n '__fish_seen_subcommand_from audit' -l no-state -d 'Do not persist audit state'",
  );
  lines.push(
    `complete -c agentrinse -n '__fish_seen_subcommand_from audit' -l providers -r -a '${PROVIDER_IDS.join(" ")}' -d 'Audit only selected providers'`,
  );
  lines.push(
    "complete -c agentrinse -n '__fish_seen_subcommand_from audit' -l quick -d 'Bounded provider inventory without size measurement'",
  );
  lines.push(
    "complete -c agentrinse -n '__fish_seen_subcommand_from audit' -l phase-timeout -r -d 'Cooperative per-phase quick inventory cutoff'",
  );
  return `${lines.join("\n")}\n`;
}

export function renderCompletion(shell: string): string {
  if (shell === "bash") {
    return bashCompletion();
  }
  if (shell === "zsh") {
    return zshCompletion();
  }
  if (shell === "fish") {
    return fishCompletion();
  }
  throw new Error(`unsupported completion shell ${shell}; expected bash, zsh, or fish`);
}
