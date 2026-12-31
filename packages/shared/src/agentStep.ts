import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

import { resolveT3McpSummaryAction, type T3McpToolSummaryAction } from "./t3McpToolPresentation.ts";

const AGENT_STEP_KINDS = [
  "read",
  "review",
  "edit",
  "files",
  "look",
  "simulator",
  "tap",
  "screenshot",
  "record",
  "install-app",
  "app",
  "computer",
  "browser",
  "test",
  "check",
  "verify",
  "build",
  "install",
  "web",
  "github",
  "issue",
  "pr",
  "save",
  "release",
  "team",
  "threads",
  "new-thread",
  "schedule",
  "setup",
  "show",
  "wait",
  "data",
  "machine",
  "media",
  "tool",
  "script",
  "plan",
  "think",
  "write",
  "recap",
] as const;

/**
 * What an agent is doing, coarse enough that every kind has one short ready-made label.
 * It is a guess from the shape of the action and never carries its text, so it is safe to
 * show on a locked screen and to send through the relay.
 */
export type AgentStepKind = (typeof AGENT_STEP_KINDS)[number];

const MAX_COMMAND_LENGTH = 8_000;
const MAX_SHELL_DEPTH = 3;
const WAIT_SECONDS = 8;

interface ShellSegment {
  readonly words: string[];
  /** Files the segment writes through a redirect. */
  readonly writes: string[];
  body: string;
  readonly piped: boolean;
}

function closingParen(source: string, start: number): number {
  let depth = 1;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") index += 1;
    else if (character === "'") {
      const end = source.indexOf("'", index + 1);
      if (end === -1) return source.length;
      index = end;
    } else if (character === "(") depth += 1;
    else if (character === ")" && (depth -= 1) === 0) return index;
  }
  return source.length;
}

/**
 * Splits a command into the simple commands it runs. Tolerant on purpose: a cut-off or odd
 * command still yields its readable parts. `commandProgramName` in client-runtime is the
 * strict parser, but it names only the first program, which is usually setup.
 */
function shellSegments(source: string): ShellSegment[] {
  const segments: ShellSegment[] = [];
  const heredocs: { readonly segment: ShellSegment; readonly end: string }[] = [];
  let segment: ShellSegment = { words: [], writes: [], body: "", piped: false };
  let word: string | null = null;
  let target: "word" | "write" | "skip" = "word";
  const endWord = () => {
    if (word !== null) {
      if (target === "word") segment.words.push(word);
      else if (target === "write") segment.writes.push(word);
      target = "word";
    }
    word = null;
  };
  const endSegment = (piped: boolean) => {
    endWord();
    if (segment.words.length > 0 || segment.writes.length > 0) segments.push(segment);
    segment = { words: [], writes: [], body: "", piped };
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    const next = source[index + 1];
    if (character === "\\") {
      index += 1;
      if (next !== undefined && next !== "\n") word = (word ?? "") + next;
    } else if (character === "'") {
      const end = source.indexOf("'", index + 1);
      word = (word ?? "") + source.slice(index + 1, end === -1 ? undefined : end);
      index = end === -1 ? source.length : end;
    } else if (character === '"') {
      word ??= "";
      for (index += 1; index < source.length && source[index] !== '"'; index += 1) {
        if (source[index] === "\\" && /["\\$`\n]/u.test(source[index + 1] ?? "")) index += 1;
        word += source[index] ?? "";
      }
    } else if (character === "$" && next === "(") {
      const end = closingParen(source, index + 2);
      word = (word ?? "") + source.slice(index, end + 1);
      index = end;
    } else if (character === "#" && word === null) {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end - 1;
    } else if (character === "<" && next === "<" && source[index + 2] !== "<") {
      endWord();
      const marker = /^<<-?\s*\\?(["']?)([\w.-]+)\1/u.exec(source.slice(index, index + 80));
      if (marker) {
        heredocs.push({ segment, end: marker[2]! });
        index += marker[0].length - 1;
      } else index += 1;
    } else if (character === "<") {
      endWord();
      while (source[index + 1] === "<") index += 1;
      target = "skip";
    } else if (character === ">") {
      if (word !== null && /^\d$/u.test(word)) word = null;
      endWord();
      if (source[index + 1] === ">") index += 1;
      const duplicate = /^&(?:\d|-)/u.exec(source.slice(index + 1, index + 3));
      if (duplicate) index += duplicate[0].length;
      else target = "write";
    } else if (character === "&" && next === ">") {
      endWord();
    } else if (character === "\n") {
      endSegment(false);
      for (const heredoc of heredocs.splice(0)) {
        const lines = source.slice(index + 1).split("\n");
        const end = lines.findIndex((line) => line.trim() === heredoc.end);
        const body = lines.slice(0, end === -1 ? undefined : end).join("\n");
        heredoc.segment.body = body;
        index += body.length + (end === -1 ? 0 : heredoc.end.length + 1);
        const rest = source.indexOf("\n", index + 1);
        index = rest === -1 ? source.length : rest;
      }
    } else if (character === ";" || character === "&" || character === "|") {
      const piped = character === "|" && next !== "|";
      if (next === character) index += 1;
      endSegment(piped);
    } else if (character === "(") {
      if (word !== null && (word as string).endsWith("=")) index = closingParen(source, index + 1);
      else {
        if (word !== null && next === ")") word = null;
        endSegment(false);
      }
    } else if (character === ")") {
      endSegment(false);
    } else if (/\s/u.test(character)) {
      endWord();
    } else word = (word ?? "") + character;
  }
  endSegment(false);
  return segments;
}

const kindsByName = (table: Partial<Record<AgentStepKind | "none", string>>) =>
  new Map(
    Object.entries(table).flatMap(([kind, names]) =>
      names.split(/\s+/u).map((name) => [name, kind as AgentStepKind | "none"] as const),
    ),
  );

const PROGRAMS = kindsByName({
  none: `cd pushd popd echo printf export unset set source . eval exit return true false : test [ [[ let
    local declare typeset readonly read shift trap umask ulimit setopt unsetopt shopt autoload alias
    break continue date seq yes tput clear for case select in esac done fi } nap function import def
    let const var from return strip wait pwd hash type cat> write-host write-output preparing`,
  read: `cat sed awk gawk head tail less more bat nl grep egrep fgrep zgrep rg ag ack ls ll tree find
    fd wc sort uniq cut tr diff cmp comm stat file xxd hexdump od strings basename dirname realpath
    readlink column fold paste rev tac nm otool plutil plistbuddy shasum md5 md5sum sha256sum cksum
    tee class-dump swift-demangle man get-content select-string get-childitem dir mdls mdfind`,
  files: `mkdir cp mv rm rmdir tar unzip zip chmod chown ln touch ditto base64 gzip gunzip xattr mktemp
    hdiutil scp rsync rclone remove-item copy-item move-item new-item truncate split`,
  machine: `ps top htop lsof df du uptime uname hostname sw_vers sysctl vm_stat memory_pressure
    launchctl systemctl journalctl service defaults pgrep pkill kill killall netstat ss ifconfig
    ipconfig networksetup scutil ping dig nslookup nc tailscale security system_profiler sample
    footprint leaks heap vmmap log csrutil nvidia-smi free printenv whoami id which where who last
    xcode-select diskutil pmset spctl openssl ssh-keygen ssh-add dscl crontab tmux screen
    get-process arp dns-sd expect env docker podman kubectl softwareupdate ioreg spindump cloudflared ollama locale`,
  screenshot: `screencapture`,
  look: `sips ffmpeg ffprobe convert magick montage qlmanage exiftool tesseract actool
    pdftotext pdftoppm pdfinfo mediainfo`,
  simulator: `adb idb devicectl treescope loupe`,
  computer: `osascript cua-driver open xdg-open start-process cliclick`,
  browser: `ardia agent-browser playwright`,
  web: `curl wget http https yt-dlp aria2c invoke-webrequest invoke-restmethod huggingface-cli`,
  build: `xcodebuild swiftc clang clang++ gcc g++ cc c++ cmake ninja tsup esbuild rollup webpack rustc
    javac kotlinc zig lipo libtool metal metallib xcodegen tuist rolldown iconutil`,
  check: `tsc tsgo eslint oxlint biome prettier ruff mypy pyright swiftlint swiftformat swift-format
    shellcheck actionlint oxfmt black flake8 stylelint knip py_compile`,
  test: `vitest jest pytest mocha ava rspec phpunit xctest unittest`,
  install: `pip pip3 gem apt apt-get apk dnf yum pacman corepack nvm fnm rustup xcodes winget choco`,
  release: `fastlane altool notarytool stapler eas vercel netlify flyctl semantic-release`,
  data: `jq yq sqlite3 psql mysql duckdb mongosh redis-cli xmllint bc xctrace`,
  team: `codex claude grok gemini opencode cursor-agent aider`,
  wait: `sleep start-sleep`,
});

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "pwsh", "powershell", "cmd"]);
const INTERPRETERS =
  /^(?:python[\d.]*|node|nodejs|deno|bun|ruby|perl|php|rscript|tsx|ts-node|py|swift|java|lua)$/u;
const RUNNERS = new Set(
  "vp vpr npm pnpm yarn bun cargo go swift make just task gradle gradlew mvn dotnet mix composer deno rake uv poetry nx turbo".split(
    " ",
  ),
);
const WRAPPERS = new Set(
  `sudo env nohup time gtime exec command builtin timeout gtimeout nice taskpolicy caffeinate arch xargs xcrun
  npx bunx uvx vpx pnpx stdbuf setsid doas watch then do else elif if while until ! { bundle parallel`.split(
    /\s+/u,
  ),
);

/** Names people give their own scripts, functions and package commands. */
const NAME_WORDS: readonly (readonly [AgentStepKind, RegExp])[] = [
  ["test", /\b(?:tests?|specs?|e2e|smoke|scenarios?|bench(?:mark)?|stress)\b/u],
  ["check", /\b(?:lint|typechecks?|checks?|fmt|format|types)\b/u],
  ["verify", /\b(?:verify|validate|audit|compare|diff|probe|assert|qa)\b/u],
  ["release", /\b(?:deploy|release|publish|ship|testflight|upload|submit)\b/u],
  ["install", /\b(?:install|setup|bootstrap|deps)\b/u],
  ["build", /\b(?:build|rebuild|compile|package|bundle|archive|generate|codegen|make)\b/u],
  ["screenshot", /\b(?:shots?|screenshots?|snap)\b/u],
  ["record", /\b(?:record|rec|recording)\b/u],
  [
    "look",
    /\b(?:render|take|screens?|film|clips?|preview|sheets?|frames?|crop|zoom|gif|video|cover|mont(?:age)?|view|review|image|poster)\b/u,
  ],
  ["tap", /\b(?:tap|click|press|swipe)\b/u],
  ["simulator", /\b(?:sim|simulator|emulator|device)\b/u],
  ["app", /\b(?:launch|open|start|serve|server|dev|play|drive|desk)\b/u],
  ["browser", /\bbrowser\b/u],
  ["web", /\b(?:fetch|download|scrape|crawl|search)\b/u],
  [
    "data",
    /\b(?:stats?|count|measure|analy[sz]e|report|summary|query|metrics?|eval|score|peak)\b/u,
  ],
  ["edit", /\b(?:patch|edit|fix|apply|rewrite|migrate|update|sync|write)\b/u],
  ["files", /\b(?:clean|copy|move|unpack|extract|convert|export|import)\b/u],
  ["wait", /\b(?:wait|poll)\b/u],
];

function wordsOfName(name: string): string {
  return name
    .replace(/^.*[\\/]/u, "")
    .replace(/\.(?:sh|zsh|py|m?[jt]sx?|cjs|rb|swift|pl)$/u, "")
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/[^A-Za-z]+/gu, " ")
    .toLowerCase();
}

function kindOfName(name: string): AgentStepKind {
  const words = wordsOfName(name);
  return NAME_WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? "script";
}

const SCRIPT_BODIES: readonly (readonly [AgentStepKind, RegExp])[] = [
  ["browser", /playwright|puppeteer|chromium|selenium|webdriver|\bCDP\b/u],
  ["simulator", /agent-device|simctl/u],
  ["computer", /osascript/u],
  [
    "look",
    /\bPIL\b|\bsharp\b|\bcv2\b|ImageFont|matplotlib|ffmpeg|ffprobe|\bsips\b|CGImage|AVAsset|NSImage|\.screenshot\(/u,
  ],
  ["test", /\bunittest\b|\bpytest\b|\bvitest\b/u],
  [
    "edit",
    /\.replace\([\s\S]*(?:write_text|\.write\(|writeFile)|(?:write_text|writeFile(?:Sync)?)\([\s\S]*\.replace\(|re\.sub\([\s\S]*(?:write_text|\.write\()|\bedit\(/u,
  ],
  [
    "data",
    /sqlite|DatabaseSync|psycopg|\bcsv\b|\bpandas\b|\bnumpy\b|openpyxl|Counter\(|statistics/u,
  ],
  ["machine", /paramiko|\bsocket\b|['"]ssh['"]|\bpsutil\b/u],
  ["web", /urllib|\brequests\.|\bfetch\(|http\.client|aiohttp|httpx|URLSession/u],
  ["edit", /write_text|writeFile|open\([^)]*,\s*['"][wa]b?['"]/u],
  ["data", /json\.loads?\(|JSON\.parse|readlines|\.jsonl?\b/u],
  ["read", /pypdf|pdfplumber|read_text|readFile|open\(|\.glob\(|os\.walk|require\.resolve/u],
];

function kindOfScriptBody(body: string): AgentStepKind {
  return SCRIPT_BODIES.find(([, pattern]) => pattern.test(body))?.[0] ?? "script";
}

const TEST_WORD = /^(?:test|tests|t|test:.*|test-.*)$/u;
const BUILD_WORD = /^(?:build|compile|pack|archive|assemble|bundle|b)(?::.*)?$/u;
const CHECK_WORD = /^(?:check|lint|fmt|format|clippy|typecheck|vet|tsc|types)(?::.*)?$/u;
const INSTALL_WORD =
  /^(?:install|i|ci|add|sync|update|upgrade|remove|get|restore|pip|tool|dedupe)$/u;

function kindOfRunner(args: readonly string[]): AgentStepKind {
  const [first = "", ...rest] = args;
  if (/^(?:run|exec|x|dlx|task|run-script)$/u.test(first)) {
    const name = rest.find((word) => !word.startsWith("-")) ?? "";
    return kindOfName(name);
  }
  if (TEST_WORD.test(first)) return "test";
  if (BUILD_WORD.test(first)) return "build";
  if (CHECK_WORD.test(first)) return "check";
  if (INSTALL_WORD.test(first)) return "install";
  if (/^(?:publish|release|deploy)$/u.test(first)) return "release";
  if (/^(?:view|info|list|ls|why|outdated|search|show|tree|metadata)$/u.test(first)) return "read";
  return kindOfName(first);
}

function kindOfGit(args: readonly string[]): AgentStepKind {
  const at = args.findIndex(
    (word, index) => !word.startsWith("-") && !/^-[Cc]$/u.test(args[index - 1] ?? ""),
  );
  const command = args[at] ?? "";
  if (/^(?:add|commit|push|merge|rebase|cherry-pick|revert|tag|am|stash|notes)$/u.test(command)) {
    const listing = /^(?:-l|--list|list|show)$/u.test(args[at + 1] ?? "-l");
    return listing && /^(?:tag|stash|notes)$/u.test(command) ? "read" : "save";
  }
  if (command === "show" && args.slice(at).some((word) => /^[^-:][^:]*:./u.test(word)))
    return "read";
  if (/^(?:diff|show|range-diff|difftool)$/u.test(command)) return "review";
  if (/^(?:apply)$/u.test(command)) return "edit";
  if (
    /^(?:clone|pull|checkout|switch|restore|reset|clean|worktree|submodule|rm|mv|init|bundle|archive)$/u.test(
      command,
    )
  ) {
    return args[at + 1] === "list" ? "read" : "files";
  }
  return "read";
}

function kindOfGitHub(args: readonly string[]): AgentStepKind {
  const [group = "", command = ""] = args.filter((word) => !word.startsWith("-"));
  if (
    group === "pr" &&
    /^(?:create|edit|merge|comment|ready|review|close|reopen)$/u.test(command)
  ) {
    return "pr";
  }
  if (group === "issue") return "issue";
  if (group === "release" && /^(?:create|upload|edit|delete)$/u.test(command)) return "release";
  if (command === "watch") return "wait";
  return "github";
}

function kindOfWrangler(args: readonly string[]): AgentStepKind {
  if (args.some((word) => /^(?:deploy|publish)$/u.test(word))) return "release";
  if (args[0] === "dev") return "app";
  return args[0] === "d1" ? "data" : "web";
}

function kindOfModule(name: string): AgentStepKind {
  const program = PROGRAMS.get(name);
  return program !== undefined && program !== "none" ? program : kindOfName(name);
}

/** `agent-device` and `simctl` both name what they do in one plain word. */
function kindOfDevice(args: readonly string[]): AgentStepKind {
  const words = args.filter((word) => /^[A-Za-z]/u.test(word));
  if (words.some((word) => /^(?:record|recordVideo)$/u.test(word))) return "record";
  if (words.includes("screenshot")) return "screenshot";
  if (words.includes("install")) return "install-app";
  if (
    words.some((word) =>
      /^(?:press|click|tap|type|fill|scroll|swipe|gesture|longpress|home|back|keyboard|alert|hardware-button|app-switcher|orientation)$/u.test(
        word,
      ),
    )
  ) {
    return "tap";
  }
  return words.some((word) =>
    /^(?:get_app_container|spawn|list|listapps|getenv|runtime|help|apps|appstate)$/u.test(word),
  )
    ? "machine"
    : "simulator";
}

interface SegmentKind {
  readonly kind: AgentStepKind;
  readonly seconds?: number;
  /** Runs a script the same command wrote, so writing it was not the work. */
  readonly runsWritten?: boolean;
}

function kindOfSegment(
  segment: ShellSegment,
  variables: Map<string, string>,
  written: Map<string, string>,
  depth: number,
): SegmentKind | null {
  const { words } = segment;
  let at = 0;
  let substitution: string | null = null;
  const assign = (word: string) => {
    const match = /^([A-Za-z_]\w*)\+?=([\s\S]*)$/u.exec(word);
    if (!match) return false;
    variables.set(match[1]!, match[2]!);
    if (match[2]!.startsWith("$(")) {
      substitution = match[2]!.slice(2, match[2]!.lastIndexOf(")"));
    }
    return true;
  };
  for (; at < words.length; at += 1) {
    const word = words[at]!;
    if (assign(word)) continue;
    const name = word.replace(/^.*\//u, "").toLowerCase();
    if (/^(?:export|local|readonly|declare|typeset)$/u.test(name)) continue;
    if (name === "xcrun" && /^(?:simctl|devicectl|altool|notarytool)$/u.test(words[at + 1] ?? "")) {
      continue;
    }
    if (!WRAPPERS.has(name)) break;
    if (name === "command" && /^-[vV]$/u.test(words[at + 1] ?? "")) return { kind: "machine" };
    while (/^(?:-|\d+[smh]?$)/u.test(words[at + 1] ?? "")) {
      at += 1;
      if (/^(?:--sdk|--with|--from|-sdk|-I)$/u.test(words[at]!)) at += 1;
    }
  }
  if (at >= words.length) {
    if (segment.writes.length > 0 && !segment.piped) return { kind: "files" };
    const inner = substitution === null ? null : kindOfShell(substitution, depth + 1);
    return inner === null ? null : { kind: inner };
  }
  let program = words[at]!;
  const variable = /^\$\{?([A-Za-z_]\w*)\}?$/u.exec(program);
  if (variable) program = variables.get(variable[1]!)?.trim().split(/\s+/u)[0] || variable[1]!;
  const name = program
    .replace(/^.*[\\/]/u, "")
    .replace(/\.exe$/u, "")
    .toLowerCase();
  const args = words.slice(at + 1);
  if (!/^[\w.+~:[\]-]+$/u.test(name)) return null;
  const known = PROGRAMS.get(name);

  if (args.length < 4 && args.some((word) => /^(?:--help|--version|help)$/u.test(word))) {
    return segment.piped ? null : { kind: "read" };
  }
  if (SHELLS.has(name)) {
    const script = args.findIndex((word) => /^-\w*c$/iu.test(word) || /^-command$/iu.test(word));
    const inner =
      script !== -1
        ? (args[script + 1] ?? "")
        : args.some((word) => !word.startsWith("-"))
          ? null
          : segment.body;
    if (inner !== null) {
      const kind = kindOfShell(inner, depth + 1);
      return kind === null ? null : { kind };
    }
    const file = args.find((word) => !word.startsWith("-")) ?? "";
    const body = written.get(file.replace(/^.*\//u, ""));
    const ran = body === undefined ? null : kindOfShell(body, depth + 1);
    return ran === null ? { kind: kindOfName(file) } : { kind: ran, runsWritten: true };
  }
  if (name === "ssh") {
    const flagsWithValue = /^-[bcDEeFIiJLlmOopQRSWw]$/u;
    const rest = args.filter(
      (word, index) => !word.startsWith("-") && !flagsWithValue.test(args[index - 1] ?? ""),
    );
    const inner = kindOfShell([...rest.slice(1), segment.body].join(" "), depth + 1);
    return { kind: inner === null || inner === "read" || inner === "script" ? "machine" : inner };
  }
  if (name === "git") return { kind: kindOfGit(args) };
  if (name === "gh") return { kind: kindOfGitHub(args) };
  if (name === "wrangler") return { kind: kindOfWrangler(args) };
  if (name === "sleep") {
    return { kind: "wait", seconds: /^\d/u.test(args[0] ?? "") ? Number.parseFloat(args[0]!) : 30 };
  }
  if (/^(?:run|exec|x|dlx)$/u.test(args[0] ?? "") && RUNNERS.has(name)) {
    const start = args.findIndex(
      (word, index) =>
        index > 0 &&
        !word.startsWith("-") &&
        !/^--(?:with|from|filter|python)$/u.test(args[index - 1]!),
    );
    const inner = args[start]?.replace(/^.*\//u, "").toLowerCase() ?? "";
    if (start !== -1 && (PROGRAMS.has(inner) || INTERPRETERS.test(inner))) {
      return kindOfSegment({ ...segment, words: args.slice(start) }, variables, written, depth);
    }
  }
  if (/^(?:pip3?|gem|apt|apt-get|choco|winget)$/u.test(name) && !INSTALL_WORD.test(args[0] ?? "")) {
    return { kind: "read" };
  }
  if (name === "xcodebuild" && /^-(?:version|list|show|check)/u.test(args[0] ?? ""))
    return { kind: "read" };
  if (name === "agent-device" || name === "simctl") return { kind: kindOfDevice(args) };
  if (name === "codesign") {
    return {
      kind: args.some((word) => /^(?:-s|--sign|-f|--force)$/u.test(word)) ? "build" : "read",
    };
  }
  if (known === "team") {
    const asks = args.some((word) =>
      /^(?:exec|e|run|-p|--print|--prompt|resume|review)$/u.test(word),
    );
    return { kind: asks ? "team" : "read" };
  }
  if (name === "hf")
    return {
      kind: /^(?:download|upload)$/u.test(args[0] ?? "") ? "web" : kindOfName(args[0] ?? ""),
    };
  if (name === "apply_patch" || name === "patch") return { kind: "edit" };
  if (name === "brew") {
    return {
      kind: /^(?:install|upgrade|update|reinstall|tap)$/u.test(args[0] ?? "")
        ? "install"
        : "machine",
    };
  }
  if (name === "pod") return { kind: "install" };
  if (/^(?:sed|gsed)$/u.test(name) && args.some((word) => /^-[Enr]*i/u.test(word)))
    return { kind: "edit" };
  if (name === "perl" && args.some((word) => /^-\w*i/u.test(word))) return { kind: "edit" };
  if (/^(?:cat|tee|echo|printf)$/u.test(name) && (segment.writes.length > 0 || name === "tee")) {
    const target = segment.writes[0] ?? args.find((word) => !word.startsWith("-")) ?? "";
    if (target.startsWith("/dev/")) return name === "cat" ? { kind: "read" } : null;
    if (name === "tee" && segment.piped) return null;
    if (segment.body) written.set(target.replace(/^.*\//u, ""), segment.body);
    return { kind: segment.body ? "edit" : "files" };
  }
  if (/^(?:curl|wget)$/u.test(name)) {
    return { kind: args.some((word) => /localhost|127\.0\.0\.1/u.test(word)) ? "app" : "web" };
  }
  if (name === "xcodebuild" && args.includes("test")) return { kind: "test" };
  if (INTERPRETERS.test(name) && !(RUNNERS.has(name) && /^[a-z]+$/u.test(args[0] ?? ""))) {
    const inline = args.findIndex((word) => /^-(?:\w*[ce]|-eval|p|pe)$/u.test(word));
    if (inline !== -1) return { kind: kindOfScriptBody(args[inline + 1] ?? "") };
    const module = args.indexOf("-m");
    if (module !== -1 && name.startsWith("py")) {
      const target = args[module + 1] ?? "";
      if (/^(?:pip|venv|ensurepip)$/u.test(target)) return { kind: "install" };
      if (target === "http.server") return { kind: "app" };
      return { kind: kindOfModule(target) };
    }
    if (segment.body) return { kind: kindOfScriptBody(segment.body) };
    const file = args.find((word) => !word.startsWith("-"));
    if (file !== undefined && /[./]/u.test(file)) {
      const program = file.replace(/^.*\//u, "").replace(/\.\w+$/u, "");
      const body = written.get(file.replace(/^.*\//u, ""));
      if (body !== undefined) return { kind: kindOfScriptBody(body), runsWritten: true };
      const tool = PROGRAMS.get(program);
      return { kind: tool !== undefined && tool !== "none" ? tool : kindOfName(file) };
    }
    if (file === undefined || !RUNNERS.has(name)) return { kind: "script" };
  }
  if (RUNNERS.has(name) && args.length > 0 && args.every((word) => word.startsWith("-"))) {
    return name === "make" || name === "just" ? { kind: "build" } : { kind: "read" };
  }
  if (RUNNERS.has(name))
    return { kind: kindOfRunner(args.filter((word) => !word.startsWith("-"))) };
  if (known === "none") return null;
  if (known === "read") return segment.piped ? null : { kind: "read" };
  if (known !== undefined) return { kind: known };
  const named = kindOfName(program);
  return {
    kind: named === "script" && /^[a-z]/u.test(args[0] ?? "") ? kindOfName(args[0]!) : named,
  };
}

/** Later kinds win when one command does several things. */
const STRONG_ORDER: readonly AgentStepKind[] = [
  "script",
  "data",
  "tool",
  "github",
  "web",
  "verify",
  "team",
  "media",
  "look",
  "computer",
  "browser",
  "simulator",
  "app",
  "screenshot",
  "tap",
  "install-app",
  "record",
  "edit",
  "install",
  "check",
  "build",
  "test",
  "save",
  "pr",
  "release",
];

function kindOfShell(source: string, depth = 0): AgentStepKind | null {
  if (depth > MAX_SHELL_DEPTH) return null;
  const variables = new Map<string, string>();
  const written = new Map<string, string>();
  const kinds: AgentStepKind[] = [];
  let waited = 0;
  let looping = false;
  for (const segment of shellSegments(source.slice(0, MAX_COMMAND_LENGTH))) {
    if (/^(?:for|while|until)$/u.test(segment.words[0] ?? "")) looping = true;
    const result = kindOfSegment(segment, variables, written, depth);
    if (result === null) continue;
    if (result.kind === "wait") waited += looping ? WAIT_SECONDS : (result.seconds ?? WAIT_SECONDS);
    else {
      if (result.runsWritten) kinds.splice(kinds.lastIndexOf("edit"), 1);
      kinds.push(result.kind);
    }
  }
  const strong = STRONG_ORDER.findLast((kind) => kinds.includes(kind));
  if (
    waited >= WAIT_SECONDS &&
    (strong === undefined || /^(?:github|script|data)$/u.test(strong))
  ) {
    return "wait";
  }
  if (strong !== undefined) return strong;
  let best: AgentStepKind | null = null;
  let votes = 0;
  for (const kind of new Set(kinds)) {
    const count = kinds.filter((other) => other === kind).length;
    if (count > votes || (count === votes && kind !== "read")) {
      best = kind;
      votes = count;
    }
  }
  return best;
}

/** First words of the one-line description Claude writes for a command. */
const DESCRIPTION_VERBS = kindsByName({
  wait: "wait poll watch",
  test: "test retest",
  build: "build rebuild compile package bundle pack sign",
  save: "commit push merge rebase",
  install: "install",
  web: "download google",
  record: "record re-record film refilm",
  screenshot: "capture recapture screenshot",
  look: "render re-render zoom crop sheet lay cut join trim enlarge",
  data: "measure count time profile sample total average tally score",
  verify: "check compare confirm verify recheck double-check validate prove review reproduce",
  edit: `fix add update apply write change replace rename patch edit rewrite draw redraw tighten
    simplify rework correct teach wire make set pin insert drop swap turn put let give keep restore
    refactor split match pick choose use shorten widen raise lower switch create undo
    revert`,
  read: `read re-read reread find list locate trace search inspect look see show print get view scan
    identify disassemble break map outline survey follow recall review pull`,
  tap: "tap press click type swipe scroll",
  app: "open launch relaunch boot play replay walk drive enter",
  files: "copy move remove delete clean tidy extract clear unpack stage collect export strip",
});

const VAGUE: ReadonlySet<AgentStepKind | null> = new Set([
  null,
  "script",
  "read",
  "review",
  "machine",
  "files",
]);

function kindOfCommand(command: string, description: string | undefined): AgentStepKind | null {
  const kind = kindOfShell(command);
  const verb = DESCRIPTION_VERBS.get(/^[a-z-]+/u.exec(description?.toLowerCase() ?? "")?.[0] ?? "");
  if (verb === undefined || verb === "none") return kind;
  if (verb === "read") {
    if (kind === "review" || kind === "machine") return kind;
    return VAGUE.has(kind) || kind === "edit" ? "read" : kind;
  }
  if (verb === "edit")
    return VAGUE.has(kind) || kind === "data" || kind === "check" ? "edit" : kind;
  if (verb === "verify") return VAGUE.has(kind) || kind === "edit" ? "verify" : kind;
  if (verb === "web" && kind === "github") return kind;
  if (verb === "files" || verb === "app" || verb === "tap") return VAGUE.has(kind) ? verb : kind;
  return verb;
}

/** Typed over every action Sled gives agents, so adding one means choosing its step. */
const SLED_ACTION_KINDS: Readonly<Record<T3McpToolSummaryAction, AgentStepKind | null>> = {
  capabilities: "setup",
  delegate: "team",
  "task-status": "wait",
  "task-cancel": "team",
  "schedule-run": "schedule",
  "schedule-create": "schedule",
  "schedule-list": "schedule",
  "schedule-update": "schedule",
  "schedule-delete": "schedule",
  "thread-create": "new-thread",
  "thread-list": "threads",
  "thread-read": "threads",
  "thread-send": "team",
  "thread-wait": "wait",
  "thread-interrupt": "team",
  "workflow-stop": "team",
  "background-wait": "wait",
  "thread-configuration": "threads",
  "thread-configure": "threads",
  "thread-fork": "new-thread",
  "thread-merge": "threads",
  "thread-search": "threads",
  "thread-transfers": "threads",
  "thread-organize": "threads",
  "thread-update": "threads",
  "queue-list": "threads",
  "queue-read": "threads",
  "queue-edit": "threads",
  "queue-cancel": "threads",
  "queue-reorder": "threads",
  "queue-steer": "team",
  "question-list": "team",
  "question-read": "team",
  "question-respond": "team",
  // The card already says the agent needs you.
  "secret-request": null,
  "worktree-handoff": "setup",
  "worktree-list": "setup",
  "worktree-status": "setup",
  "project-list": "setup",
  "project-read": "setup",
  "project-create": "setup",
  "project-update": "setup",
  "project-delete": "setup",
  "project-clone": "files",
  "environment-read": "setup",
  "environment-links": "setup",
  "environment-link": "setup",
  "environment-unlink": "setup",
  "environment-update": "setup",
  "theme-read": "setup",
  "theme-set": "setup",
  "widget-set": "setup",
  "widget-list": "setup",
  "widget-delete": "setup",
  "mcp-server-list": "setup",
  "mcp-server-update": "setup",
  "mcp-server-remove": "setup",
  "attachment-prepare": "files",
  "attachment-discard": "files",
  "attachment-send": "files",
  // Bookkeeping around the real step.
  "link-pr": null,
  "unlink-pr": null,
  "list-prs": "pr",
  "watch-pr": "pr",
  "unwatch-pr": null,
  "write-pr-guides": "pr",
  "read-pr-guide": "pr",
  "list-issues": "issue",
  "read-issue": "issue",
  "create-issue": "issue",
  "comment-issue": "issue",
  "set-issue-state": "issue",
  "link-issue": null,
  "unlink-issue": null,
  "list-thread-issues": "issue",
  "read-pr": "pr",
  "list-repo-prs": "pr",
  "search-repo-prs": "pr",
  "create-pr": "pr",
  "update-pr": "pr",
  "respond-pr": "pr",
  "merge-pr": "pr",
  "review-pr": "pr",
  "ci-logs": "github",
  "ci-rerun": "github",
  browser: "browser",
  device: "simulator",
  "html-preview": "look",
  "html-render": "show",
  "send-to-user": "show",
  "status-update": null,
  "board-post": "team",
  "board-read": "team",
  "board-mute": "team",
  feedback: null,
  "tool-search": null,
};

/** Tools built into the agents, and other people's MCP servers. */
const TOOL_KINDS: readonly (readonly [AgentStepKind | "none", RegExp])[] = [
  ["none", /toolsearch|tool_search|^skill$|ask_?user|ask_question|set_title|list_mcp|task_?stop/u],
  ["plan", /todo|update_plan|exit_?plan|enter_?plan|task_(?:create|update|list)$/u],
  ["schedule", /^cron_|schedule_wakeup/u],
  ["wait", /task_?output|wait_agent|wait_threads|manage_task|\bsleep\b|monitor|run schedule/u],
  ["pr", /pull_request|create_pull|update_pull|merge_pull/u],
  ["issue", /(?:^|[._])issues?(?:[._]|$)/u],
  ["github", /github|gitlab/u],
  ["team", /subagents?|spawn_agent|send_?message|send_input|list_?agents|^agent$|^task$/u],
  ["media", /imagegen|image_gen|generate_(?:image|video|speech|sound|music|in_flow)|elevenlabs/u],
  ["browser", /browser|playwright|chrome/u],
  ["screenshot", /screenshot/u],
  ["tap", /\b(?:tap|swipe)\b/u],
  ["simulator", /simulator|emulator/u],
  ["computer", /computer|\bclick\b/u],
  ["look", /view_image|video_|image_view/u],
  ["edit", /edit|write|\bpatch|_patch|str_replace|notebook|create_file|delete_file/u],
  ["web", /web_?search|web_?fetch|search_web|read_url|open_url|browse|context7|docs/u],
  [
    "read",
    /^(?:read|view|cat|open)|read_?file|view_file|grep|glob|list_?dir|codebase|find_by_name|file_search|code_search|^ls$|^search|analyze|inspect_artifact/u,
  ],
  ["script", /^(?:bash|shell|exec|terminal)|run_command|js_repl/u],
];

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|heic|svg|pdf|mp4|mov|webm)"/iu;

function kindOfTool(toolName: string | null, input: unknown): AgentStepKind | null {
  if (toolName === null) return null;
  if (/device_screenshot$/u.test(toolName)) return "screenshot";
  if (/preview_recording_\w+$/u.test(toolName)) return "record";
  const action = resolveT3McpSummaryAction(toolName, input);
  if (action !== null) return SLED_ACTION_KINDS[action];
  const name = toolName.replace(/([a-z])([A-Z])/gu, "$1_$2").toLowerCase();
  const kind = TOOL_KINDS.find(([, pattern]) => pattern.test(name))?.[0];
  if (kind === "none") return null;
  if (kind === "wait" && /"Action":"kill/iu.test(JSON.stringify(input) ?? "")) return null;
  if (kind === "read" && input !== undefined && IMAGE_FILE.test(JSON.stringify(input) ?? ""))
    return "look";
  if (kind !== undefined) return kind;
  return /^mcp__|[./]/u.test(toolName) ? "tool" : null;
}

/** The step an action belongs to, or null when it says nothing and the current step should stay. */
export function agentStepKind(item: OrchestrationV2TurnItem): AgentStepKind | null {
  switch (item.type) {
    case "command_execution":
      return kindOfCommand(item.input ?? "", item.description);
    case "file_change":
      return "edit";
    case "file_search":
      return "read";
    case "web_search":
      return "web";
    case "subagent":
      return "team";
    case "dynamic_tool":
      return kindOfTool(item.toolName, item.input);
    case "todo_list":
    case "proposed_plan":
      return "plan";
    case "reasoning":
      return "think";
    case "assistant_message":
      return "write";
    case "compaction":
      return "recap";
    default:
      return null;
  }
}

/** Kinds worth showing at once. The rest are the small actions between them. */
const DECISIVE: ReadonlySet<AgentStepKind> = new Set([
  "edit",
  "test",
  "check",
  "build",
  "install",
  "web",
  "github",
  "pr",
  "save",
  "release",
  "issue",
  "new-thread",
  "schedule",
  "team",
  "show",
  "wait",
  "media",
  "recap",
  "record",
  "install-app",
]);
/** Agents think and talk between every action, so only a long stretch is a step of its own. */
const BETWEEN: ReadonlySet<AgentStepKind> = new Set(["think", "write"]);
const MIN_SHOWN_MS = 10_000;
const PASSING_MS = 8_000;
const BETWEEN_MS = 20_000;

export interface AgentStepProgress {
  /** The step to show, or null before the agent has done anything. */
  readonly shown: AgentStepKind | null;
  readonly shownAt: number;
  readonly previous: AgentStepKind | null;
  /** Newer steps not shown yet, soonest first, and when each should be if nothing changes. */
  readonly upcoming: readonly { readonly kind: AgentStepKind; readonly at: number }[];
  readonly recent: readonly AgentStepKind[];
}

export const NO_AGENT_STEP: AgentStepProgress = {
  shown: null,
  shownAt: 0,
  previous: null,
  upcoming: [],
  recent: [],
};

/**
 * Shows a step that has become due. Call when `upcoming[0].at` passes, so a long step never
 * waits for the action after it.
 */
export function settleAgentStep(progress: AgentStepProgress, now: number): AgentStepProgress {
  const [due, ...upcoming] = progress.upcoming;
  if (due === undefined || now < due.at) return progress;
  return settleAgentStep(
    { ...progress, shown: due.kind, shownAt: now, previous: progress.shown, upcoming },
    now,
  );
}

/**
 * Follows an agent's actions as they start. A step stays up long enough to read, and a single
 * small action passes by without changing it, but whatever the agent is still doing gets shown.
 */
export function advanceAgentStep(
  progress: AgentStepProgress,
  kind: AgentStepKind | null,
  now: number,
): AgentStepProgress {
  const current = settleAgentStep(progress, now);
  if (kind === null) return current;
  if (BETWEEN.has(kind)) {
    if (kind === current.shown) return current;
    const actions = current.upcoming.filter((step) => !BETWEEN.has(step.kind));
    const readable = (actions.at(-1)?.at ?? current.shownAt) + MIN_SHOWN_MS;
    const at = Math.max(readable, now + BETWEEN_MS);
    return { ...current, upcoming: [...actions, { kind, at }] };
  }
  const recent = [...current.recent, kind].slice(-3);
  if (kind === current.shown) return { ...current, recent, upcoming: [] };
  if (current.shown === null) return { ...NO_AGENT_STEP, shown: kind, shownAt: now, recent };
  const settled =
    recent.filter((other) => other === kind).length > 1 && !recent.includes(current.shown);
  const certain = DECISIVE.has(kind) || settled;
  const readable = current.shownAt + MIN_SHOWN_MS;
  const at = certain ? readable : Math.max(readable, now + PASSING_MS);
  const waiting = current.upcoming.find((step) => step.kind === kind)?.at ?? at;
  return settleAgentStep(
    { ...current, recent, upcoming: [{ kind, at: Math.min(waiting, at) }] },
    now,
  );
}
