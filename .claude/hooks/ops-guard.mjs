#!/usr/bin/env node
// Claude Code PreToolUse guard for the Molip repository.
//
// .claude/settings.json registers it for every session, and the AI team's
// agents and skills register it again with `--profile ops`. It reads the hook
// payload on stdin and prints a permission decision only when a call crosses
// the production boundary; silence leaves the call to the normal permission
// flow.
//
// Profiles
//   repo  Every session in this repository. Owner-only production operations
//         (deploys, secret writes, the release workflow, Vercel CLI writes) are
//         denied. Merges, pushes to main, force pushes and repository
//         administration ask the person first.
//   ops   The AI team: subagents named ops-* or dev-* and the main thread once
//         /ops-run or /dev-run has started. Anything that publishes, merges,
//         releases, changes settings, reaches the hosted services, or edits
//         the guardrails is denied, and pushes may only target claude/*
//         branches. Commands that move a checkout to other commits run only in
//         linked worktrees, so the main checkout and the guard in it stay put.
//
// This is a tripwire for honest mistakes and injected instructions, not a
// sandbox: a determined process can hide a command from any static check.
// The hard boundary is that AI sessions hold no production credentials.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DYNAMIC = "\u0001";
const LEVELS = { allow: 0, ask: 1, deny: 2 };
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const PROTECTED_BRANCHES = new Set(["main", "master"]);
const OPS_BRANCH = /^claude\/[\w.\-/]+$/;
const MAX_DEPTH = 5;

const OWNER_STEP = "This is the owner's step; record it as an owner action instead of retrying.";

function hit(id, repo, reason, ops = "deny") {
  return { id, repo, ops, reason };
}

// ---------------------------------------------------------------------------
// Shell parsing

function newCommand() {
  return { assignments: [], argv: [], redirects: [], heredocs: [], herestrings: [] };
}

function isEmptyCommand(command) {
  return command.assignments.length === 0 && command.argv.length === 0
    && command.redirects.length === 0;
}

/**
 * Index of the `)` that closes a `$(` or `<(` opened just before `start`.
 * Heredoc bodies are skipped, so `$(cat <<'EOF' ... EOF)` holding
 * apostrophes or parentheses still closes where bash would close it.
 */
function findClosingParen(source, start) {
  let depth = 1;
  const heredocs = [];
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\n" && heredocs.length > 0) {
      let lineStart = i + 1;
      for (const { delimiter, stripTabs } of heredocs.splice(0)) {
        for (;;) {
          if (lineStart >= source.length) return -1;
          const end = source.indexOf("\n", lineStart);
          const raw = end < 0 ? source.slice(lineStart) : source.slice(lineStart, end);
          lineStart = end < 0 ? source.length : end + 1;
          if ((stripTabs ? raw.replace(/^\t+/, "") : raw) === delimiter) break;
        }
      }
      i = lineStart - 1;
      continue;
    }
    if (ch === "<" && source[i + 1] === "<" && source[i + 2] !== "<") {
      const match = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([^\s;|&<>()]+))/.exec(source.slice(i));
      if (match) {
        heredocs.push({ delimiter: match[2] ?? match[3] ?? match[4], stripTabs: match[1] === "-" });
        i += match[0].length - 1;
        continue;
      }
    }
    if (ch === "\\") {
      i += 1;
    } else if (ch === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (ch === "\"") {
      for (i += 1; i < source.length && source[i] !== "\""; i++) {
        if (source[i] === "\\") i += 1;
      }
      if (i >= source.length) return -1;
    } else if (ch === "`") {
      const end = source.indexOf("`", i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const ANSI_C_ESCAPES = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v" };

/**
 * Splits a bash script into simple commands. Commands inside `$(...)`,
 * backticks and process substitutions are returned as commands of their own;
 * the word that held them is marked dynamic because its value is unknown.
 */
export function parseShell(source) {
  const commands = [];
  const nested = [];
  const errors = [];
  let current = newCommand();
  let word = null;
  let pendingRedirect = null;
  const pendingHeredocs = [];

  const addNested = (inner) => {
    const parsed = parseShell(inner);
    nested.push(...parsed.commands);
    errors.push(...parsed.errors);
  };

  const flushWord = () => {
    if (word === null) return;
    const text = word.text;
    if (pendingRedirect !== null) {
      if (pendingRedirect === "<<" || pendingRedirect === "<<-") {
        const heredoc = { delimiter: text, stripTabs: pendingRedirect === "<<-", body: "" };
        current.heredocs.push(heredoc);
        pendingHeredocs.push(heredoc);
      } else if (pendingRedirect === "<<<") {
        current.herestrings.push(text);
      } else {
        current.redirects.push({ op: pendingRedirect, target: text });
      }
      pendingRedirect = null;
    } else if (
      current.argv.length === 0 && !word.quotedStart && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(text)
    ) {
      current.assignments.push(text);
    } else {
      current.argv.push(text);
    }
    word = null;
  };

  const endCommand = () => {
    flushWord();
    if (!isEmptyCommand(current) || current.heredocs.length > 0) commands.push(current);
    current = newCommand();
  };

  const readHeredocBodies = (start) => {
    let i = start;
    for (const heredoc of pendingHeredocs.splice(0)) {
      const lines = [];
      for (;;) {
        if (i >= source.length) {
          errors.push(`unterminated heredoc ${heredoc.delimiter}`);
          break;
        }
        const end = source.indexOf("\n", i);
        const rawLine = end < 0 ? source.slice(i) : source.slice(i, end);
        i = end < 0 ? source.length : end + 1;
        const line = heredoc.stripTabs ? rawLine.replace(/^\t+/, "") : rawLine;
        if (line === heredoc.delimiter) break;
        lines.push(line);
      }
      heredoc.body = lines.join("\n");
    }
    return i;
  };

  const ensureWord = (quoted = false) => {
    if (word === null) word = { text: "", quotedStart: quoted };
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "\\") {
      if (next === "\n") {
        i += 2;
        continue;
      }
      ensureWord();
      word.text += next ?? "";
      i += 2;
      continue;
    }
    if (ch === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) {
        errors.push("unterminated single quote");
        break;
      }
      ensureWord(true);
      word.text += source.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    if (ch === "$" && next === "'") {
      ensureWord(true);
      let j = i + 2;
      for (; j < source.length && source[j] !== "'"; j++) {
        if (source[j] === "\\" && j + 1 < source.length) {
          const escaped = source[j + 1];
          if (escaped === "x" && /^[0-9a-fA-F]{2}$/.test(source.slice(j + 2, j + 4))) {
            word.text += String.fromCharCode(parseInt(source.slice(j + 2, j + 4), 16));
            j += 3;
          } else {
            word.text += ANSI_C_ESCAPES[escaped] ?? escaped;
            j += 1;
          }
        } else {
          word.text += source[j];
        }
      }
      if (j >= source.length) {
        errors.push("unterminated $' quote");
        break;
      }
      i = j + 1;
      continue;
    }
    if (ch === "\"") {
      ensureWord(true);
      let j = i + 1;
      let closed = false;
      while (j < source.length) {
        const c = source[j];
        if (c === "\"") {
          closed = true;
          break;
        }
        if (c === "\\" && j + 1 < source.length) {
          const escaped = source[j + 1];
          if (escaped === "\n") {
            j += 2;
          } else if ("$`\"\\".includes(escaped)) {
            word.text += escaped;
            j += 2;
          } else {
            word.text += c;
            j += 1;
          }
          continue;
        }
        if (c === "$" && source[j + 1] === "(") {
          if (source[j + 2] === "(") {
            const close = source.indexOf("))", j + 3);
            if (close < 0) {
              errors.push("unterminated $((");
              j = source.length;
              break;
            }
            word.text += DYNAMIC;
            j = close + 2;
            continue;
          }
          const close = findClosingParen(source, j + 2);
          if (close < 0) {
            errors.push("unterminated $(");
            j = source.length;
            break;
          }
          addNested(source.slice(j + 2, close));
          word.text += DYNAMIC;
          j = close + 1;
          continue;
        }
        if (c === "`") {
          const close = source.indexOf("`", j + 1);
          if (close < 0) {
            errors.push("unterminated backtick");
            j = source.length;
            break;
          }
          addNested(source.slice(j + 1, close).replace(/\\`/g, "`"));
          word.text += DYNAMIC;
          j = close + 1;
          continue;
        }
        word.text += c;
        j += 1;
      }
      if (!closed) {
        errors.push("unterminated double quote");
        break;
      }
      i = j + 1;
      continue;
    }
    if (ch === "$" && next === "(") {
      ensureWord();
      if (source[i + 2] === "(") {
        const close = source.indexOf("))", i + 3);
        if (close < 0) {
          errors.push("unterminated $((");
          break;
        }
        word.text += DYNAMIC;
        i = close + 2;
        continue;
      }
      const close = findClosingParen(source, i + 2);
      if (close < 0) {
        errors.push("unterminated $(");
        break;
      }
      addNested(source.slice(i + 2, close));
      word.text += DYNAMIC;
      i = close + 1;
      continue;
    }
    if (ch === "`") {
      const close = source.indexOf("`", i + 1);
      if (close < 0) {
        errors.push("unterminated backtick");
        break;
      }
      ensureWord();
      addNested(source.slice(i + 1, close).replace(/\\`/g, "`"));
      word.text += DYNAMIC;
      i = close + 1;
      continue;
    }
    if ((ch === "<" || ch === ">") && next === "(" && word === null) {
      const close = findClosingParen(source, i + 2);
      if (close < 0) {
        errors.push("unterminated process substitution");
        break;
      }
      addNested(source.slice(i + 2, close));
      ensureWord();
      word.text += DYNAMIC;
      i = close + 1;
      continue;
    }
    if (ch === "#" && word === null) {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === " " || ch === "\t") {
      flushWord();
      i += 1;
      continue;
    }
    if (ch === "\n") {
      endCommand();
      i = readHeredocBodies(i + 1);
      continue;
    }
    if (ch === ">" || ch === "<" || (ch === "&" && next === ">")) {
      if (word !== null && /^\d+$/.test(word.text) && !word.quotedStart) word = null;
      flushWord();
      const match = /^(&>>|&>|>>|>\||>&|>|<<<|<<-|<<|<&|<>|<)/.exec(source.slice(i));
      pendingRedirect = match[1];
      i += match[1].length;
      continue;
    }
    if (ch === ";" || ch === "&" || ch === "|" || ch === "(" || ch === ")") {
      const before = commands.length;
      endCommand();
      const match = /^(;;&|;;|;&|&&|\|\||\|&|;|&|\||\(|\))/.exec(source.slice(i));
      if ((match[1] === "|" || match[1] === "|&") && commands.length > before) {
        // The next command reads this one's output, e.g. `cat <<EOF | bash`.
        current.pipedFrom = commands[commands.length - 1];
      }
      i += match[1].length;
      continue;
    }
    ensureWord();
    word.text += ch;
    i += 1;
  }
  endCommand();
  if (pendingHeredocs.length > 0) readHeredocBodies(source.length);
  return { commands: [...commands, ...nested], errors };
}

// ---------------------------------------------------------------------------
// Paths

function gitRootOf(path) {
  let dir = path;
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) dir = dirname(dir);
  } catch {
    dir = dirname(dir);
  }
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** True inside a linked worktree, whose `.git` is a file; false in a main checkout. */
function isLinkedWorktree(dir) {
  const root = gitRootOf(dir);
  if (!root) return false;
  try {
    return statSync(join(root, ".git")).isFile();
  } catch {
    return false;
  }
}

/**
 * Worktrees go outside every main checkout, or under its gitignored
 * `.claude/worktrees/` where Claude Code puts its own. An existing linked
 * worktree may be removed or moved.
 */
function worktreeLocationAllowed(path) {
  const root = gitRootOf(path);
  if (root === null) return true;
  if (root === path && isLinkedWorktree(path)) return true;
  if (isLinkedWorktree(root)) return false;
  return relative(root, path).startsWith(".claude/worktrees/");
}

const PROTECTED_PATHS = [
  {
    re: /^\.claude(\/|$)/,
    reason: "Agent definitions, skills, hooks and settings are the guardrails themselves.",
  },
  {
    re: /^\.github\/(workflows|actions)(\/|$)|(^|\/)CODEOWNERS$/,
    reason: "Workflow and code-owner changes need the owner's review.",
  },
  {
    re: /^(src\/legal\.ts|src\/LegalPage\.tsx|src\/locales\/legal\.ts|docs\/DATA_RETENTION\.md)$/,
    reason: "Terms and privacy texts are revised by the owner.",
  },
  { re: /(^|\/)\.env(\.(?!example$)[^/]*)?$/, reason: "Environment files can hold credentials." },
  { re: /^\.git(\/|$)/, reason: "Git internals decide what runs and where code goes." },
];

/** Repository-relative path for protected-path checks, resolved per worktree. */
export function repoRelativePath(path, cwd) {
  if (!path || path.includes(DYNAMIC)) return null;
  const absolute = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  const root = gitRootOf(absolute);
  return root ? relative(root, absolute) : null;
}

function protectedReason(path, cwd) {
  const rel = repoRelativePath(path, cwd);
  if (rel === null || rel.startsWith("..")) return null;
  return PROTECTED_PATHS.find((entry) => entry.re.test(rel))?.reason ?? null;
}

function protectedWriteHits(paths, cwd) {
  const hits = [];
  for (const path of paths) {
    const reason = protectedReason(path, cwd);
    if (reason) hits.push(hit("files.protected", "allow", `${path}: ${reason}`));
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Commands

const KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "in", "case",
  "esac", "select", "function", "!", "{", "}", "time", "coproc", "[[", "]]",
]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const INTERPRETERS = new Set([
  "node", "nodejs", "python", "python3", "deno", "bun", "perl", "ruby", "php", "tsx", "ts-node",
]);
const HOSTED_HOSTS = [
  /^api\.github\.com$/, /^uploads\.github\.com$/, /^api\.vercel\.com$/, /^api\.supabase\.com$/,
  /\.supabase\.co$/, /(^|\.)sentry\.io$/, /^api\.anthropic\.com$/,
];
const HOSTED_HOST_TEXT = /api\.github\.com|uploads\.github\.com|api\.vercel\.com|api\.supabase\.com|\.supabase\.co|sentry\.io|api\.anthropic\.com/;
const PROTECTED_TEXT = /\.claude\/|\.github\/workflows|CODEOWNERS|src\/legal\.ts|LegalPage\.tsx|locales\/legal\.ts|DATA_RETENTION\.md/;

// Variables set earlier in the same command win; otherwise the hook's own
// environment, which Claude Code passes through (TMPDIR, HOME, ...).
function expandVariables(text, vars) {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, a, b) => {
    const name = a ?? b;
    const value = vars.has(name) ? vars.get(name) : process.env[name];
    return value === undefined ? match : value;
  });
}

function resolveDir(cwd, target) {
  if (!target || target.includes(DYNAMIC) || target === "-" || target.startsWith("~")) return null;
  return resolve(cwd, target);
}

function skipOptions(args, valueOptions = new Set()) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-") && args[i] !== "-") {
    if (args[i] === "--") return i + 1;
    i += valueOptions.has(args[i]) ? 2 : 1;
  }
  return i;
}

/** Returns the command a wrapper such as sudo, env, npx or xargs runs. */
function unwrap(argv) {
  const name = basename(argv[0]);
  const rest = argv.slice(1);
  switch (name) {
    case "sudo":
    case "doas":
      return rest.slice(skipOptions(rest, new Set(["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U", "-T"])));
    case "env": {
      let i = 0;
      while (i < rest.length) {
        const arg = rest[i];
        if (arg === "-u" || arg === "-C" || arg === "--unset" || arg === "--chdir") i += 2;
        else if (arg === "-S" || arg === "--split-string") return { script: rest.slice(i + 1).join(" ") };
        else if (arg.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) i += 1;
        else break;
      }
      return rest.slice(i);
    }
    case "command":
      return rest.some((arg) => arg === "-v" || arg === "-V") ? [] : rest.slice(skipOptions(rest));
    case "builtin":
    case "nohup":
    case "setsid":
    case "chronic":
    case "unbuffer":
    case "exec":
    case "time":
      return rest.slice(skipOptions(rest, new Set(["-a"])));
    case "nice":
    case "ionice":
      return rest.slice(skipOptions(rest, new Set(["-n", "-c", "-p"])));
    case "stdbuf":
      return rest.slice(skipOptions(rest, new Set(["-i", "-o", "-e"])));
    case "timeout": {
      const i = skipOptions(rest, new Set(["-s", "-k", "--signal", "--kill-after"]));
      return rest.slice(i + 1);
    }
    case "flock":
      return rest.slice(skipOptions(rest, new Set(["-w", "-E", "-c"])) + 1);
    case "watch": {
      const i = skipOptions(rest, new Set(["-n", "--interval", "-d", "-q", "--equexit"]));
      return { script: rest.slice(i).join(" ") };
    }
    case "xargs": {
      const i = skipOptions(rest, new Set([
        "-I", "-L", "-l", "-n", "-P", "-s", "-d", "-E", "-e", "-a", "--arg-file", "--delimiter",
        "--max-args", "--max-procs", "--max-lines", "--replace", "--eof", "--max-chars",
      ]));
      return [...rest.slice(i), DYNAMIC];
    }
    case "npx":
    case "bunx": {
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (arg === "-c" || arg === "--call") return { script: rest[i + 1] ?? "" };
        if (arg === "-p" || arg === "--package") {
          i += 1;
          continue;
        }
        if (arg.startsWith("-")) continue;
        return [packageBinary(arg), ...rest.slice(i + 1)];
      }
      return [];
    }
    case "npm":
      if (rest[0] === "exec" || rest[0] === "x") {
        const args = rest.slice(1);
        const dash = args.indexOf("--");
        const tail = dash >= 0 ? args.slice(dash + 1) : args.slice(skipOptions(args, new Set(["-p", "--package", "-c", "--call"])));
        return tail.length > 0 ? [packageBinary(tail[0]), ...tail.slice(1)] : [];
      }
      return null;
    case "pnpm":
    case "yarn":
      if (rest[0] === "dlx" || rest[0] === "exec") {
        const tail = rest.slice(1 + skipOptions(rest.slice(1)));
        return tail.length > 0 ? [packageBinary(tail[0]), ...tail.slice(1)] : [];
      }
      return null;
    case "bun":
      if (rest[0] === "x") return rest.length > 1 ? [packageBinary(rest[1]), ...rest.slice(2)] : [];
      return null;
    default:
      return null;
  }
}

function packageBinary(spec) {
  const withoutVersion = spec.replace(/^(@?[^@]+)@.*$/, "$1");
  if (withoutVersion === "@vercel/cli" || withoutVersion === "vercel") return "vercel";
  return basename(withoutVersion);
}

class Evaluator {
  constructor(options) {
    this.cwd = options.cwd;
    this.vars = new Map();
    this.hits = [];
    // Set when the command pushes or writes to GitHub; only the orchestrator
    // (the main thread) may do either.
    this.publishes = false;
    this.currentBranch = options.currentBranch ?? defaultCurrentBranch;
    this.readFile = options.readFile ?? defaultReadFile;
  }

  script(source, depth) {
    if (depth > MAX_DEPTH) {
      this.hits.push(hit("shell.depth", "allow", "Scripts nest too deeply to check."));
      return;
    }
    const parsed = parseShell(source);
    if (parsed.errors.length > 0) {
      this.hits.push(hit("shell.parse", "allow", `The command could not be parsed (${parsed.errors[0]}).`));
    }
    for (const command of parsed.commands) this.command(command, depth);
  }

  command(raw, depth) {
    const expand = (text) => expandVariables(text, this.vars);
    const argv = raw.argv.map(expand);
    const redirects = raw.redirects.map((r) => ({ op: r.op, target: expand(r.target) }));
    if (argv.length === 0) {
      for (const assignment of raw.assignments) {
        const eq = assignment.indexOf("=");
        this.vars.set(assignment.slice(0, eq).replace(/\+$/, ""), expand(assignment.slice(eq + 1)));
      }
    }
    const writeRedirects = redirects
      .filter((r) => [">", ">>", ">|", "&>", "&>>", "<>"].includes(r.op)
        || (r.op === ">&" && !/^\d+$|^-$/.test(r.target)))
      .map((r) => r.target)
      .filter((target) => !/^\/dev\/(null|stdout|stderr|tty)$/.test(target));
    this.hits.push(...protectedWriteHits(writeRedirects, this.cwd));
    let stdin = [...raw.heredocs.map((h) => h.body), ...raw.herestrings].join("\n");
    if (!stdin && raw.pipedFrom) stdin = this.pipedText(raw.pipedFrom) ?? null;
    this.argv(argv, depth, stdin);
  }

  /** Text a pipeline feeds into the next command, or null when it can't be known. */
  pipedText(source) {
    const inline = [...source.heredocs.map((h) => h.body), ...source.herestrings];
    if (inline.length > 0) return inline.join("\n");
    const [name, ...args] = source.argv.map((value) => expandVariables(value, this.vars));
    if (name === "echo" || name === "printf") return args.filter((arg) => !/^-[neE]+$/.test(arg)).join(" ");
    if (name === "cat" && args.length > 0) {
      const files = args.filter((arg) => !arg.startsWith("-")).map((arg) => this.readFile(resolve(this.cwd, arg)));
      return files.some((file) => file === null) ? null : files.join("\n");
    }
    return null;
  }

  // `stdin` is "" when nothing is piped in and null when a pipe brings text
  // the guard cannot see.
  argv(input, depth, stdin = "") {
    let argv = input;
    while (argv.length > 0 && KEYWORDS.has(argv[0])) argv = argv.slice(1);
    if (argv.length === 0) return;
    const unwrapped = unwrap(argv);
    if (unwrapped !== null) {
      if (Array.isArray(unwrapped)) this.argv(unwrapped, depth, stdin);
      else this.script(unwrapped.script, depth + 1);
      return;
    }
    const name = basename(argv[0]);
    const args = argv.slice(1);
    if (name === "cd" || name === "pushd") {
      const dir = resolveDir(this.cwd, args.find((arg) => !arg.startsWith("-")));
      if (dir) this.cwd = dir;
      return;
    }
    if (name === "eval") {
      this.script(args.join(" "), depth + 1);
      return;
    }
    if (SHELLS.has(name) || name === "source" || name === ".") {
      this.shell(name, args, depth, stdin);
      return;
    }
    if (argv[0].startsWith("./") || argv[0].startsWith("/")) {
      const body = this.readFile(resolve(this.cwd, argv[0]));
      if (body !== null && (/^#!.*\b(ba|z|da|k)?sh\b/.test(body) || argv[0].endsWith(".sh"))) {
        this.script(body, depth + 1);
        return;
      }
    }
    switch (name) {
      case "git":
        this.git(args);
        return;
      case "gh":
        this.gh(args, stdin);
        return;
      case "supabase":
        this.supabase(args);
        return;
      case "vercel":
      case "vc":
        this.vercel(args);
        return;
      case "curl":
      case "wget":
      case "http":
      case "https":
      case "xh":
        this.http(name, args);
        return;
      case "npm":
      case "pnpm":
      case "yarn":
      case "bun":
        this.packageScript(name, args, depth);
        return;
      case "find":
        this.find(args, depth);
        return;
      default:
        break;
    }
    if (INTERPRETERS.has(name)) {
      this.interpreter(name, args, stdin);
      return;
    }
    this.hits.push(...protectedWriteHits(writeTargets(name, args), this.cwd));
  }

  shell(name, args, depth, stdin) {
    if (name === "source" || name === ".") {
      const body = args[0] ? this.readFile(resolve(this.cwd, args[0])) : null;
      if (body !== null) this.script(body, depth + 1);
      return;
    }
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-o" || arg === "+o") {
        i += 1;
        continue;
      }
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(arg)) {
        const script = args.slice(i + 1).find((value) => !value.startsWith("-"));
        if (script !== undefined) this.script(script, depth + 1);
        return;
      }
      if (arg.startsWith("-") || arg.startsWith("+")) continue;
      const body = this.readFile(resolve(this.cwd, arg));
      if (body !== null) this.script(body, depth + 1);
      else this.hits.push(hit("shell.unreadable", "allow", `AI agents run only shell scripts the guard can read (${arg}).`));
      return;
    }
    if (stdin === null) {
      this.hits.push(hit("shell.stdin", "allow", "Pipe only text the guard can read into a shell; prefer bash -c or a script file."));
    } else if (stdin) {
      this.script(stdin, depth + 1);
    }
  }

  packageScript(name, args, depth) {
    let scriptName = null;
    if (args[0] === "run" || args[0] === "run-script") scriptName = args.slice(1).find((arg) => !arg.startsWith("-"));
    else if (["test", "start", "stop", "restart"].includes(args[0])) scriptName = args[0];
    else if (name === "yarn" && args[0] && !args[0].startsWith("-") && !["add", "install", "remove", "upgrade", "dlx", "exec"].includes(args[0])) scriptName = args[0];
    if (!scriptName) return;
    const root = gitRootOf(this.cwd) ?? this.cwd;
    const manifest = this.readFile(join(root, "package.json"));
    if (manifest === null) return;
    let scripts;
    try {
      scripts = JSON.parse(manifest).scripts ?? {};
    } catch {
      return;
    }
    for (const key of [`pre${scriptName}`, scriptName, `post${scriptName}`]) {
      if (typeof scripts[key] === "string") this.script(scripts[key], depth + 1);
    }
  }

  find(args, depth) {
    const roots = [];
    let i = 0;
    while (i < args.length && !args[i].startsWith("-") && args[i] !== "(" && args[i] !== "!") {
      roots.push(args[i]);
      i += 1;
    }
    for (; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-delete") this.hits.push(...protectedWriteHits(roots, this.cwd));
      if (["-exec", "-execdir", "-ok", "-okdir"].includes(arg)) {
        const end = args.findIndex((value, index) => index > i && (value === ";" || value === "+"));
        const inner = args.slice(i + 1, end < 0 ? args.length : end).map((value) => value.replaceAll("{}", DYNAMIC));
        this.argv(inner, depth + 1);
        i = end < 0 ? args.length : end;
      }
    }
  }

  interpreter(name, args, stdin) {
    const inlineFlags = { node: ["-e", "--eval", "-p", "--print"], nodejs: ["-e", "--eval", "-p", "--print"],
      python: ["-c"], python3: ["-c"], perl: ["-e", "-E"], ruby: ["-e"], php: ["-r"], bun: ["-e", "--eval"],
      deno: ["eval"], tsx: ["-e", "--eval"], "ts-node": ["-e", "--eval"] }[name] ?? [];
    const code = [];
    args.forEach((arg, index) => {
      if (inlineFlags.includes(arg) && args[index + 1] !== undefined) code.push(args[index + 1]);
    });
    const readsScriptFromStdin = code.length === 0 && (args.length === 0 || args.includes("-"));
    if (readsScriptFromStdin && stdin === null) {
      this.hits.push(hit("shell.stdin", "allow", "Pipe only code the guard can read into an interpreter."));
    } else if (readsScriptFromStdin && stdin) {
      code.push(stdin);
    }
    for (const text of code) {
      if (PROTECTED_TEXT.test(text)) {
        this.hits.push(hit("files.protected", "allow", "Inline scripts may not touch the guardrail, workflow or legal files."));
      }
      const shellsOut = /child_process|execSync|execFileSync|spawnSync|\bspawn\(|\bexec\(|subprocess|os\.system|os\.popen|Deno\.Command|Bun\.spawn|\bsystem\(/.test(text);
      if (shellsOut && /\b(git|gh|supabase|vercel)\b/.test(text)) {
        this.hits.push(hit("shell.indirect", "allow", "Run git, gh, supabase and vercel directly so the guard can check them."));
      }
      if (HOSTED_HOST_TEXT.test(text) && /\b(POST|PUT|PATCH|DELETE)\b/.test(text)) {
        this.hits.push(hit("http.hosted-write", "allow", "AI agents do not write to GitHub, Vercel, Supabase, Sentry or Anthropic APIs from scripts."));
      }
    }
  }

  git(input) {
    let dir = this.cwd;
    let i = 0;
    while (i < input.length && input[i].startsWith("-")) {
      const arg = input[i];
      if (arg === "-C") {
        dir = resolveDir(dir, input[i + 1]) ?? dir;
        i += 2;
      } else if (["-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"].includes(arg)) {
        i += 2;
      } else {
        i += 1;
      }
    }
    const sub = input[i];
    const args = input.slice(i + 1);
    const positionals = args.filter((arg) => !arg.startsWith("-"));
    const has = (...flags) => args.some((arg) => flags.includes(arg.split("=")[0]));
    // Linked worktrees are scratch space for building and integrating
    // changes; moving them between commits leaves the main checkout alone.
    const linked = isLinkedWorktree(dir);
    switch (sub) {
      case "push":
        this.gitPush(args, dir);
        return;
      case "remote":
        if (["add", "set-url", "rename", "remove", "rm"].includes(positionals[0])) {
          this.hits.push(hit("git.remote", "allow", "AI agents push only to origin."));
        }
        return;
      case "config": {
        const reads = ["--get", "--get-all", "--get-regexp", "--list", "-l", "--show-origin", "--show-scope"];
        if (!has(...reads) && (positionals.length >= 2 || has("--add", "--unset", "--unset-all", "--replace-all", "--edit", "-e", "--remove-section", "--rename-section"))) {
          this.hits.push(hit("git.config", "allow", "AI agents do not change git configuration."));
        }
        return;
      }
      case "checkout":
      case "switch": {
        const dash = args.indexOf("--");
        if (dash >= 0) {
          this.hits.push(...protectedWriteHits(args.slice(dash + 1), dir));
          return;
        }
        const creates = has("-b", "-B", "-c", "-C", "--orphan");
        if (!linked && !(creates && positionals.length <= 1)) {
          this.hits.push(hit("git.checkout", "allow", "AI agents keep the main checkout on its commit; use a linked worktree, or read other refs with git show or git diff."));
        }
        return;
      }
      case "restore":
      case "rm":
      case "mv":
        this.hits.push(...protectedWriteHits(positionals, dir));
        return;
      case "pull":
        if (!linked && !has("--ff-only")) this.hits.push(hit("git.pull", "allow", "AI agents update the main checkout only with git pull --ff-only."));
        return;
      case "merge":
      case "rebase":
      case "cherry-pick":
      case "revert":
        if (!linked) this.hits.push(hit(`git.${sub}`, "allow", "AI agents integrate commits only in a linked worktree, never in the main checkout."));
        return;
      case "filter-branch":
      case "filter-repo":
      case "replace":
      case "update-ref":
        this.hits.push(hit(`git.${sub}`, "allow", "AI agents do not rewrite history or move refs."));
        return;
      case "worktree": {
        const action = positionals[0];
        if (["list", "prune"].includes(action)) return;
        const paths = [];
        for (let k = args.indexOf(action) + 1; k < args.length; k++) {
          if (["-b", "-B", "--reason"].includes(args[k])) k += 1;
          else if (!args[k].startsWith("-")) paths.push(args[k]);
        }
        const targets = action === "move" ? paths.slice(0, 2) : paths.slice(0, 1);
        const allowed = ["add", "remove", "move", "lock", "unlock", "repair"].includes(action)
          && targets.length > 0
          && targets.every((target) => !target.includes(DYNAMIC) && worktreeLocationAllowed(resolve(dir, target)));
        if (!allowed) {
          this.hits.push(hit("git.worktree", "allow", "AI agents keep worktrees outside the main checkout, for example under /tmp."));
        }
        return;
      }
      case "reset":
        if (!linked && has("--hard", "--merge", "--keep") && positionals.some((ref) => ref !== "HEAD")) {
          this.hits.push(hit("git.reset", "allow", "AI agents do not move the main checkout to another commit."));
        }
        return;
      case "apply":
      case "am": {
        const patches = positionals.map((path) => this.readFile(resolve(dir, path)));
        if (patches.length === 0 || patches.some((patch) => patch === null)) {
          this.hits.push(hit("git.apply", "allow", "AI agents apply only patch files the guard can read."));
          return;
        }
        const targets = patches.flatMap((patch) => [...patch.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((m) => m[1]));
        this.hits.push(...protectedWriteHits(targets, dir));
        return;
      }
      default:
    }
  }

  gitPush(args, dir) {
    const flags = { force: false, del: false, all: false, tags: false, dryRun: false };
    const positionals = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--") {
        positionals.push(...args.slice(i + 1));
        break;
      }
      if (arg.startsWith("--")) {
        const name = arg.split("=")[0];
        if (["--force", "--force-with-lease", "--force-if-includes"].includes(name)) flags.force = true;
        else if (name === "--delete" || name === "--prune") flags.del = true;
        else if (["--mirror", "--all", "--branches"].includes(name)) flags.all = true;
        else if (name === "--tags" || name === "--follow-tags") flags.tags = true;
        else if (name === "--dry-run") flags.dryRun = true;
        else if (["--repo", "--push-option", "--receive-pack", "--exec"].includes(name) && !arg.includes("=")) i += 1;
        continue;
      }
      if (arg.startsWith("-") && arg.length > 1) {
        const letters = arg.slice(1);
        for (let k = 0; k < letters.length; k++) {
          const letter = letters[k];
          if (letter === "f") flags.force = true;
          else if (letter === "d") flags.del = true;
          else if (letter === "n") flags.dryRun = true;
          else if (letter === "o") {
            if (k === letters.length - 1) i += 1;
            break;
          }
        }
        continue;
      }
      positionals.push(arg);
    }
    if (flags.dryRun) return;
    this.publishes = true;

    const [remote, ...refspecs] = positionals;
    let branch;
    const current = () => {
      if (branch === undefined) branch = this.currentBranch(dir);
      return branch;
    };
    const targets = [];
    if (refspecs.length === 0 && !flags.all && !flags.tags) targets.push({ dst: current() });
    for (const spec of refspecs) {
      const force = spec.startsWith("+");
      const body = force ? spec.slice(1) : spec;
      if (body.includes(DYNAMIC)) {
        targets.push({ dst: null, force });
        continue;
      }
      const colon = body.indexOf(":");
      const src = colon >= 0 ? body.slice(0, colon) : body;
      let dst = colon >= 0 ? body.slice(colon + 1) : body;
      if (dst === "HEAD" || dst === "@" || (colon < 0 && (src === "HEAD" || src === "@"))) dst = current();
      const del = colon === 0;
      let tag = false;
      if (dst) {
        if (dst.startsWith("refs/heads/")) dst = dst.slice("refs/heads/".length);
        else if (dst.startsWith("refs/tags/")) tag = true;
      }
      targets.push({ dst, force, del, tag, wildcard: Boolean(dst?.includes("*")) });
    }

    if (flags.force || targets.some((t) => t.force)) {
      this.hits.push(hit("git.push.force", "ask", "Force pushes rewrite published history."));
    }
    if (flags.del || targets.some((t) => t.del)) {
      this.hits.push(hit("git.push.delete", "ask", "Deleting remote branches is the owner's decision."));
    }
    if (flags.all || targets.some((t) => t.wildcard)) {
      this.hits.push(hit("git.push.all", "ask", "Pushing every ref includes main."));
    }
    if (flags.tags || targets.some((t) => t.tag)) {
      this.hits.push(hit("git.push.tags", "allow", "AI agents do not push tags."));
    }
    if (remote && (remote.includes(DYNAMIC) || remote.includes("://") || /^[^\s/]+@[^\s:]+:/.test(remote) || remote.startsWith("/") || remote.startsWith("."))) {
      this.hits.push(hit("git.push.url", "ask", "Push only to the origin remote."));
    } else if (remote && remote !== "origin") {
      this.hits.push(hit("git.push.remote", "allow", "AI agents push only to origin."));
    }
    if (targets.some((t) => t.dst && PROTECTED_BRANCHES.has(t.dst))) {
      this.hits.push(hit("git.push.main", "ask", "Changes reach main only through a reviewed pull request."));
    }
    if (targets.some((t) => !t.dst || !OPS_BRANCH.test(t.dst))) {
      this.hits.push(hit("git.push.branch", "allow", "AI agents push only claude/* branches named literally."));
    }
  }

  gh(input, stdin) {
    const args = [];
    for (let i = 0; i < input.length; i++) {
      if (input[i] === "-R" || input[i] === "--repo" || input[i] === "--hostname") {
        i += 1;
        continue;
      }
      if (input[i].startsWith("--repo=") || input[i].startsWith("--hostname=")) continue;
      args.push(input[i]);
    }
    const [group, sub, ...rest] = args;
    if (group === "api") {
      this.ghApi(args.slice(1), stdin);
      return;
    }
    const is = (g, subs) => group === g && (Array.isArray(subs) ? subs.includes(sub) : sub === subs);

    if (is("pr", "merge")) this.hits.push(hit("github.merge", "ask", `Merging is the owner's decision. ${OWNER_STEP}`));
    if (is("pr", "review") && rest.some((arg) => arg === "--approve" || /^-[a-z]*a[a-z]*$/.test(arg))) {
      this.hits.push(hit("github.approve", "ask", "Approving a pull request is the owner's decision."));
    }
    if (is("secret", ["set", "delete", "remove"])) this.hits.push(hit("github.secrets", "deny", `Secrets are set by the owner in GitHub settings. ${OWNER_STEP}`));
    if (is("variable", ["set", "delete"])) this.hits.push(hit("github.variables", "ask", `Repository variables such as BACKUP_ENABLED switch production behaviour. ${OWNER_STEP}`));
    if (is("workflow", "run") && isReleaseWorkflow(rest[0])) {
      this.hits.push(hit("github.release-dispatch", "deny", `The production release workflow is dispatched by the owner only. ${OWNER_STEP}`));
    }
    if (is("workflow", ["run", "enable", "disable"])) this.hits.push(hit("github.workflow", "ask", "Starting or toggling workflows is the owner's decision."));
    if (is("run", ["cancel", "delete"])) this.hits.push(hit("github.run-control", "ask", "Cancelling or deleting workflow runs is the owner's decision."));
    if (is("release", ["create", "delete", "edit", "upload", "delete-asset"])) this.hits.push(hit("github.release", "ask", "Releases are published by the owner."));
    if (is("repo", "delete")) this.hits.push(hit("github.repo-delete", "deny", "Repositories are never deleted from a Claude session."));
    if (is("repo", ["archive", "unarchive", "rename", "edit", "transfer", "sync"]) || (is("repo", "deploy-key") && ["add", "delete"].includes(rest[0]))) {
      this.hits.push(hit("github.repo-admin", "ask", "Repository settings are changed by the owner."));
    }
    if (is("auth", ["token", "login", "logout", "refresh", "setup-git", "switch"])) this.hits.push(hit("github.auth", "ask", "GitHub credentials are managed by the owner."));
    if (is("extension", ["install", "upgrade", "create"])) this.hits.push(hit("github.extension", "ask", "gh extensions run third-party code."));
    if ((group === "ssh-key" || group === "gpg-key") && ["add", "delete"].includes(sub)) this.hits.push(hit("github.keys", "ask", "Account keys are managed by the owner."));

    const opsAllowed = {
      pr: ["view", "list", "diff", "checks", "status", "create", "edit"],
      issue: ["view", "list", "status", "create", "comment", "edit"],
      run: ["view", "list", "watch", "download"],
      workflow: ["view", "list"],
      repo: ["view", "list"],
      release: ["view", "list", "download"],
      label: ["list", "create"],
      secret: ["list"],
      variable: ["list", "get"],
      cache: ["list"],
      ruleset: ["list", "view", "check"],
      auth: ["status"],
    };
    const anySub = ["search", "status", "help", "version", "completion", "--version", "--help", undefined];
    const allowed = anySub.includes(group) || (opsAllowed[group] ?? []).includes(sub);
    const readOnly = anySub.includes(group)
      || ["view", "list", "diff", "checks", "status", "watch", "download", "get", "check"].includes(sub);
    if (!readOnly) this.publishes = true;
    if (!allowed) {
      this.hits.push(hit("github.ops-scope", "allow", `AI agents may not run gh ${[group, sub].filter(Boolean).join(" ")}.`));
    } else if (is("pr", "create") && !rest.some((arg) => arg === "--draft" || arg === "-d")) {
      this.hits.push(hit("github.ops-draft", "allow", "AI agents open pull requests as drafts only (--draft)."));
    } else if (is("pr", "edit") && rest.some((arg) => arg === "--base" || arg === "-B" || arg.startsWith("--base="))) {
      this.hits.push(hit("github.ops-scope", "allow", "AI agents do not retarget pull requests."));
    }
  }

  ghApi(args, stdin) {
    const request = parseGhApi(args, { stdin, readFile: (path) => this.readFile(resolve(this.cwd, path)) });
    if (request === null) return;
    if (WRITE_METHODS.has(request.method)) this.publishes = true;
    this.hits.push(...ghApiHits(request));
  }

  supabase(args) {
    const flags = new Set();
    const positionals = [];
    const valueFlags = new Set(["--workdir", "--network-id", "--output", "-o", "--profile", "--dns-resolver", "--db-url", "--project-ref", "--project-id", "--env-file", "--schema", "-s", "--password", "-p", "--file", "-f"]);
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg.startsWith("-")) {
        const name = arg.split("=")[0];
        flags.add(name);
        if (valueFlags.has(name) && !arg.includes("=")) i += 1;
        continue;
      }
      positionals.push(arg);
    }
    const [top, second] = positionals;
    const command = [top, second].filter(Boolean).join(" ");
    const remoteFlag = ["--linked", "--db-url", "--project-ref", "--project-id"].some((flag) => flags.has(flag));
    const ownerOnly = new Set([
      "functions deploy", "functions delete", "db push", "secrets set", "secrets unset", "config push",
      "backups restore", "projects delete", "projects api-keys", "encryption update-root-key",
    ]);
    if (ownerOnly.has(command) || (command === "db reset" && remoteFlag)) {
      this.hits.push(hit("supabase.production", "deny", `Production changes go through the supabase.yml release, and secrets through the dashboard. ${OWNER_STEP}`));
      return;
    }
    const alwaysRemote = new Set([
      "link", "branches create", "branches delete", "branches update", "branches pause", "branches unpause",
      "storage cp", "storage mv", "storage rm", "domains create", "domains delete", "domains activate",
      "domains reverify", "vanity-subdomains activate", "vanity-subdomains delete", "network-restrictions update",
      "network-bans remove", "ssl-enforcement update", "postgres-config update", "postgres-config delete",
      "sso add", "sso remove", "sso update", "projects create", "orgs create",
    ]);
    const remoteWhenFlagged = new Set(["migration up", "migration down", "seed buckets", "test db", "db query", "db execute"]);
    if (alwaysRemote.has(command) || alwaysRemote.has(top)
      || (command === "migration repair" && !flags.has("--local"))
      || (remoteWhenFlagged.has(command) && remoteFlag)) {
      this.hits.push(hit("supabase.remote-write", "ask", "This changes the hosted Supabase project."));
    }
    const localAlways = new Set([
      "start", "stop", "status", "init", "help", "completion", "services", "db start", "db reset", "db lint",
      "db diff", "migration new", "migration up", "migration down", "migration squash", "test db", "test new",
      "functions serve", "functions new", "seed buckets",
    ]);
    const localWithFlag = new Set(["db dump", "migration list", "migration repair", "inspect db", "gen types"]);
    const local = positionals.length === 0
      || (!remoteFlag && (localAlways.has(command) || localAlways.has(top)
        || (localWithFlag.has(command) && flags.has("--local"))));
    if (!local) {
      this.hits.push(hit("supabase.ops-local", "allow", "AI agents use only the local Supabase stack, never the hosted project."));
    }
  }

  vercel(args) {
    const positionals = args.filter((arg) => !arg.startsWith("-"));
    const [sub, second] = positionals;
    if (positionals.length === 0 && args.some((arg) => ["--version", "-v", "--help", "-h"].includes(arg))) return;
    const listing = ["env", "project", "projects", "domains", "teams", "dns", "certs", "alias"].includes(sub)
      && ["ls", "list"].includes(second);
    if (["whoami", "ls", "list", "inspect", "logs", "help"].includes(sub) || listing || sub === "build" || sub === "dev") {
      this.hits.push(hit("vercel.ops", "allow", "AI agents have no Vercel access."));
      return;
    }
    this.hits.push(hit("vercel.production", "deny", `Deployments, promotions, environment variables and domains are changed by the owner. ${OWNER_STEP}`));
  }

  http(name, args) {
    const { method, urls, outputs } = parseHttpClient(name, args);
    this.hits.push(...protectedWriteHits(outputs, this.cwd));
    const hosts = urls.map(hostOf).filter(Boolean);
    if (!hosts.some((host) => HOSTED_HOSTS.some((re) => re.test(host)))) return;
    if (WRITE_METHODS.has(method)) {
      this.hits.push(hit("http.hosted-write", "ask", "Writes to GitHub, Vercel, Supabase, Sentry or Anthropic APIs go through their CLIs or the owner."));
    } else if (hosts.some((host) => /^api\.(supabase|vercel|anthropic)\.com$|sentry\.io$/.test(host))) {
      this.hits.push(hit("http.hosted-read", "allow", "AI agents do not call the Supabase, Vercel, Sentry or Anthropic management APIs."));
    }
  }
}

function isReleaseWorkflow(value) {
  return typeof value === "string" && (/(^|\/)supabase\.ya?ml$/i.test(value) || /controlled backend release/i.test(value));
}

function hostOf(url) {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function parseHttpClient(name, args) {
  let method = null;
  let hasData = false;
  let head = false;
  let forceGet = false;
  const urls = [];
  const outputs = [];
  const valueFlags = new Set([
    "-H", "--header", "-u", "--user", "-A", "--user-agent", "-e", "--referer", "-w", "--write-out",
    "-m", "--max-time", "--connect-timeout", "--retry", "-x", "--proxy", "--cacert", "--cert", "--key",
    "-b", "--cookie", "-c", "--cookie-jar", "-K", "--config", "-r", "--range", "--resolve", "--interface",
    "-E", "--header-file", "--retry-delay", "--limit-rate",
  ]);
  const dataFlags = new Set([
    "-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "--data-ascii", "--json", "-F",
    "--form", "--form-string", "-T", "--upload-file", "--post-data", "--post-file", "--body-data", "--body-file",
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const flag = arg.split("=")[0];
    if (arg === "-X" || arg === "--request") {
      method = (args[i + 1] ?? "").toUpperCase();
      i += 1;
    } else if (/^-X[A-Za-z]+$/.test(arg)) {
      method = arg.slice(2).toUpperCase();
    } else if (flag === "--request" || flag === "--method") {
      method = arg.slice(flag.length + 1).toUpperCase();
    } else if (dataFlags.has(flag)) {
      hasData = true;
      if (!arg.includes("=")) i += 1;
    } else if (/^-[dF]./.test(arg)) {
      hasData = true;
    } else if (arg === "-I" || arg === "--head") {
      head = true;
    } else if (arg === "-G" || arg === "--get") {
      forceGet = true;
    } else if (arg === "--url") {
      urls.push(args[i + 1] ?? "");
      i += 1;
    } else if (arg === "-o" || arg === "--output" || (name === "wget" && arg === "-O")) {
      outputs.push(args[i + 1] ?? "");
      i += 1;
    } else if (valueFlags.has(arg)) {
      i += 1;
    } else if ((name === "http" || name === "https" || name === "xh") && WRITE_METHODS.has(arg)) {
      method = arg;
    } else if ((name === "http" || name === "https" || name === "xh") && /^[\w.-]+(:=|=|@)/.test(arg)) {
      hasData = true;
    } else if (!arg.startsWith("-") && (/^https?:\/\//i.test(arg) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(arg))) {
      urls.push(arg);
    }
  }
  return { method: method ?? (head ? "HEAD" : hasData && !forceGet ? "POST" : "GET"), urls, outputs };
}

// ---------------------------------------------------------------------------
// gh api

/**
 * Method, endpoint and body fields of a `gh api` call. `value(key)` is
 * undefined when the request certainly lacks the key, and contains DYNAMIC
 * when the guard cannot read it (a file it cannot open, or an unreadable
 * `--input` body that might hold any key).
 */
export function parseGhApi(args, { stdin = "", readFile = () => null } = {}) {
  let endpoint = null;
  let method = null;
  const fields = new Map();
  let body = null;
  let inputUnknown = false;
  let hasParams = false;
  const valueFlags = new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-p", "--preview"]);
  const addField = (pair, typed) => {
    hasParams = true;
    const eq = pair.indexOf("=");
    if (eq < 0) return;
    const key = pair.slice(0, eq);
    let value = pair.slice(eq + 1);
    if (typed && value.startsWith("@")) {
      const file = value === "@-" ? (stdin || null) : readFile(value.slice(1));
      value = file ?? DYNAMIC;
    }
    fields.set(key, value);
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-X" || arg === "--method") {
      method = (args[i + 1] ?? "").toUpperCase();
      i += 1;
    } else if (/^-X[A-Za-z]+$/.test(arg)) {
      method = arg.slice(2).toUpperCase();
    } else if (arg.startsWith("--method=")) {
      method = arg.slice("--method=".length).toUpperCase();
    } else if (arg === "-f" || arg === "--raw-field" || arg === "-F" || arg === "--field") {
      addField(args[i + 1] ?? "", arg === "-F" || arg === "--field");
      i += 1;
    } else if (/^-[fF]./.test(arg)) {
      addField(arg.slice(2), arg[1] === "F");
    } else if (arg.startsWith("--raw-field=") || arg.startsWith("--field=")) {
      addField(arg.slice(arg.indexOf("=") + 1), arg.startsWith("--field="));
    } else if (arg === "--input" || arg.startsWith("--input=")) {
      const path = arg === "--input" ? args[i + 1] : arg.slice("--input=".length);
      if (arg === "--input") i += 1;
      hasParams = true;
      const text = path === "-" ? (stdin || null) : readFile(path ?? "");
      try {
        body = text === null ? null : JSON.parse(text);
      } catch {
        body = null;
      }
      if (body === null || typeof body !== "object") inputUnknown = true;
    } else if (valueFlags.has(arg)) {
      i += 1;
    } else if (!arg.startsWith("-") && endpoint === null) {
      endpoint = arg;
    }
  }
  if (endpoint === null) return null;
  const normalized = endpoint
    .replace(/^https?:\/\/api\.github\.com\//i, "")
    .replace(/^\/+/, "")
    .split("?")[0];
  const value = (key) => {
    if (fields.has(key)) return fields.get(key);
    if (body && typeof body === "object" && key in body) return body[key];
    return inputUnknown ? DYNAMIC : undefined;
  };
  return { endpoint: normalized, method: method ?? (hasParams ? "POST" : "GET"), value };
}

const unknown = (value) => typeof value === "string" && value.includes(DYNAMIC);

const REPO = "repos/[^/]+/[^/]+";
const re = (pattern) => new RegExp(`^${pattern}$`);

const GH_API_RULES = [
  { id: "github.merge", re: re(`${REPO}/pulls/[^/]+/merge`), methods: ["PUT"], repo: "ask", reason: `Merging is the owner's decision. ${OWNER_STEP}` },
  { id: "github.merge", re: re(`${REPO}/pulls/[^/]+/ccr/auto_merge`), methods: ["PUT", "POST"], repo: "ask", reason: "Auto-merge merges without another look." },
  { id: "github.merge", re: re(`${REPO}/merges`), methods: ["POST"], repo: "ask", reason: "Merging branches is the owner's decision." },
  {
    id: "github.approve", re: re(`${REPO}/pulls/[^/]+/reviews(/[^/]+/events)?`), methods: ["POST"], repo: "ask",
    when: (r) => unknown(r.value("event")) || String(r.value("event") ?? "").toUpperCase() === "APPROVE",
    reason: "Approving a pull request is the owner's decision.",
  },
  { id: "github.secrets", re: /(^|\/)(actions|dependabot|codespaces|agents)\/secrets(\/|$)|\/environments\/[^/]+\/secrets(\/|$)/, methods: [...WRITE_METHODS], repo: "deny", reason: `Secrets are set by the owner in GitHub settings. ${OWNER_STEP}` },
  { id: "github.variables", re: /\/actions\/variables(\/|$)|\/environments\/[^/]+\/variables(\/|$)/, methods: [...WRITE_METHODS], repo: "ask", reason: `Repository variables such as BACKUP_ENABLED switch production behaviour. ${OWNER_STEP}` },
  { id: "github.deployment-approval", re: re(`${REPO}/actions/runs/[^/]+/(pending_deployments|deployment_protection_rule)`), methods: ["POST"], repo: "deny", reason: `Approving a production deployment is the owner's decision. ${OWNER_STEP}` },
  { id: "github.environments", re: re(`${REPO}/environments(/.*)?`), methods: [...WRITE_METHODS], repo: "ask", reason: "Environments guard production secrets." },
  { id: "github.release-dispatch", re: re(`${REPO}/actions/workflows/(supabase\\.ya?ml|[^/]*%2[fF]supabase\\.ya?ml)/dispatches`), methods: ["POST"], repo: "deny", reason: `The production release workflow is dispatched by the owner only. ${OWNER_STEP}` },
  { id: "github.workflow", re: re(`${REPO}/(actions/workflows/[^/]+/dispatches|dispatches)`), methods: ["POST"], repo: "ask", reason: "Starting workflows is the owner's decision." },
  { id: "github.workflow", re: re(`${REPO}/actions/workflows/[^/]+/(enable|disable)`), methods: ["PUT"], repo: "ask", reason: "Toggling workflows is the owner's decision." },
  { id: "github.run-control", re: re(`${REPO}/actions/runs/[^/]+/(cancel|force-cancel|approve)`), methods: ["POST"], repo: "ask", reason: "Cancelling or approving runs is the owner's decision." },
  { id: "github.run-control", re: re(`${REPO}/actions/runs/[^/]+(/logs)?`), methods: ["DELETE"], repo: "ask", reason: "Deleting runs removes the audit trail." },
  { id: "github.repo-delete", re: re(REPO), methods: ["DELETE"], repo: "deny", reason: "Repositories are never deleted from a Claude session." },
  { id: "github.repo-admin", re: re(REPO), methods: ["PATCH"], repo: "ask", reason: "Repository settings are changed by the owner." },
  { id: "github.repo-admin", re: re(`${REPO}/(transfer|topics|properties/values|vulnerability-alerts|automated-security-fixes|private-vulnerability-reporting|actions/permissions(/.*)?|pages(/.*)?|hooks(/.*)?|keys(/.*)?|collaborators(/.*)?|invitations(/.*)?|rulesets(/.*)?|branches/[^/]+/protection(/.*)?|autolinks(/.*)?|teams(/.*)?)`), methods: [...WRITE_METHODS], repo: "ask", reason: "Repository administration is the owner's decision." },
  { id: "github.ref-delete", re: re(`${REPO}/git/refs/.+`), methods: ["DELETE"], repo: "ask", reason: "Deleting refs is the owner's decision." },
  { id: "github.ref-main", re: re(`${REPO}/git/refs/heads/(main|master)`), methods: ["PATCH"], repo: "ask", reason: "Changes reach main only through a reviewed pull request." },
  {
    id: "github.contents-main", re: re(`${REPO}/contents/.+`), methods: ["PUT", "DELETE"], repo: "ask",
    when: (r) => {
      const branch = r.value("branch");
      return !branch || unknown(branch) || PROTECTED_BRANCHES.has(String(branch));
    },
    reason: "Committing through the contents API without a branch writes to main.",
  },
  { id: "github.release", re: re(`${REPO}/releases(/.*)?`), methods: [...WRITE_METHODS], repo: "ask", reason: "Releases are published by the owner." },
  { id: "github.status", re: re(`${REPO}/statuses/[^/]+`), methods: ["POST"], repo: "ask", reason: "Commit statuses decide whether checks look green." },
  {
    id: "github.graphql-mutation", re: /^graphql$/, methods: ["POST"], repo: "ask",
    when: (r) => isMutation(r.value("query")),
    reason: "GraphQL mutations can change anything the token reaches.",
  },
];

function isMutation(query) {
  return query === undefined || unknown(query) || /\bmutation\b/.test(String(query));
}

// Writes the ops profile allows; every other write is denied.
const GH_API_OPS_WRITES = [
  { re: re(`${REPO}/issues`), methods: ["POST"] },
  { re: re(`${REPO}/issues/\\d+/comments`), methods: ["POST"] },
  { re: re(`${REPO}/issues/comments/\\d+`), methods: ["PATCH"] },
  { re: re(`${REPO}/issues/\\d+`), methods: ["PATCH"], when: (r) => r.value("state") === undefined && r.value("state_reason") === undefined },
  { re: re(`${REPO}/issues/\\d+/labels`), methods: ["POST"] },
  { re: re(`${REPO}/labels`), methods: ["POST"] },
  { re: re(`${REPO}/pulls`), methods: ["POST"], when: (r) => String(r.value("draft")) === "true" },
  { re: re(`${REPO}/pulls/\\d+`), methods: ["PATCH"], when: (r) => r.value("state") === undefined && r.value("base") === undefined },
  { re: /^graphql$/, methods: ["POST"], when: (r) => !isMutation(r.value("query")) },
];

export function ghApiHits(request) {
  const hits = [];
  for (const rule of GH_API_RULES) {
    if (rule.methods.includes(request.method) && rule.re.test(request.endpoint) && (!rule.when || rule.when(request))) {
      hits.push(hit(rule.id, rule.repo, rule.reason));
    }
  }
  if (WRITE_METHODS.has(request.method)) {
    const allowed = GH_API_OPS_WRITES.some((rule) => rule.methods.includes(request.method)
      && rule.re.test(request.endpoint) && (!rule.when || rule.when(request)));
    if (!allowed) {
      hits.push(hit("github.ops-scope", "allow", `AI agents may write only issues, issue comments, labels and draft pull requests (${request.method} ${request.endpoint}).`));
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// File-writing commands

function writeTargets(name, args) {
  const positionals = args.filter((arg) => !arg.startsWith("-"));
  switch (name) {
    case "tee":
    case "rm":
    case "rmdir":
    case "unlink":
    case "shred":
    case "truncate":
    case "touch":
    case "mkdir":
    case "mv":
    case "chmod":
    case "chown":
    case "chgrp":
    case "setfacl":
      return positionals;
    case "cp":
    case "install":
    case "rsync":
    case "ln": {
      const targetDir = args.findIndex((arg) => arg === "-t" || arg === "--target-directory");
      if (targetDir >= 0) return [args[targetDir + 1]];
      return positionals.slice(-1);
    }
    case "sed":
      return args.some((arg) => /^(-i|--in-place)/.test(arg) || /^-[a-zA-Z]*i/.test(arg)) ? positionals : [];
    case "perl":
      return args.some((arg) => /^-[a-zA-Z]*i/.test(arg)) ? positionals : [];
    case "dd":
      return args.filter((arg) => arg.startsWith("of=")).map((arg) => arg.slice(3));
    case "patch": {
      const out = args.findIndex((arg) => arg === "-o" || arg === "--output");
      return out >= 0 ? [args[out + 1]] : positionals;
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Tool calls

const OPS_TOOLS = new Set([
  "Bash", "Read", "Grep", "Glob", "LSP", "Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch",
  "WebSearch", "Agent", "Task", "SendMessage", "ListAgents", "Skill", "ToolSearch", "TaskCreate",
  "TaskUpdate", "TaskGet", "TaskList", "TaskStop", "TaskOutput", "TodoWrite", "AskUserQuestion",
  "PushNotification", "ReadNotifications",
]);
const OPS_MCP_READ = /^mcp__claude-code-remote__(get_[a-z_]+|list_[a-z_]+|read_documentation)$/;
const OPS_SUBAGENTS = /^((ops|dev)-[a-z-]+|Explore|web-fetch)$/;

function defaultCurrentBranch(dir) {
  try {
    return execFileSync("git", ["-C", dir, "symbolic-ref", "--quiet", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim() || null;
  } catch {
    return null;
  }
}

function defaultReadFile(path) {
  try {
    if (statSync(path).size > 512 * 1024) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Findings for one tool call; each says what the repo and ops profiles do. */
export function evaluateToolCall(payload, options = {}) {
  const tool = payload.tool_name;
  const input = payload.tool_input ?? {};
  const cwd = options.cwd ?? payload.cwd ?? process.cwd();
  if (tool === "Bash") {
    const evaluator = new Evaluator({ cwd, currentBranch: options.currentBranch, readFile: options.readFile });
    evaluator.script(String(input.command ?? ""), 0);
    const agentType = options.agentType ?? payload.agent_type;
    if (evaluator.publishes && typeof agentType === "string" && agentType !== "") {
      evaluator.hits.push(hit("ops.subagent-publish", "allow", "AI subagents never push or write to GitHub; return the result in your report and the orchestrator publishes it."));
    }
    return evaluator.hits;
  }
  if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
    return protectedWriteHits([input.file_path ?? input.notebook_path].filter(Boolean), cwd);
  }
  if (tool === "Agent" || tool === "Task") {
    const hits = [];
    const type = input.subagent_type ?? "general-purpose";
    if (!OPS_SUBAGENTS.test(type)) hits.push(hit("agents.scope", "allow", `AI team runs start only ops-* and dev-* agents, Explore or web-fetch (got ${type}).`));
    if (input.model !== undefined) hits.push(hit("agents.model", "allow", "AI agents run on the model their definition pins; omit the model parameter."));
    if (input.effort !== undefined && input.effort !== "max") hits.push(hit("agents.effort", "allow", "AI agents run at the effort their definition pins; omit the effort parameter."));
    if (input.isolation === "remote") hits.push(hit("agents.remote", "allow", "AI agents run in this container."));
    return hits;
  }
  if (OPS_TOOLS.has(tool) || OPS_MCP_READ.test(tool ?? "")) return [];
  return [hit("tools.scope", "allow", `${tool} is outside the ops toolset.`)];
}

export function resolveProfile(payload, argv = []) {
  const flag = argv.indexOf("--profile");
  if (flag >= 0 && argv[flag + 1] === "ops") return "ops";
  if (typeof payload.agent_type === "string" && /^(ops|dev)-/.test(payload.agent_type)) return "ops";
  return "repo";
}

/** The strictest decision the profile gives to these findings. */
export function decide(hits, profile) {
  let decision = "allow";
  const reasons = [];
  for (const h of hits) {
    const level = profile === "ops" ? h.ops : h.repo;
    if (level === "allow") continue;
    reasons.push(`${h.id}: ${h.reason}`);
    if (LEVELS[level] > LEVELS[decision]) decision = level;
  }
  return { decision, reason: [...new Set(reasons)].join(" | ") };
}

function main() {
  const argv = process.argv.slice(2);
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("[ops-guard] Could not read the hook payload.\n");
    process.exitCode = 2;
    return;
  }
  const profile = resolveProfile(payload, argv);
  let result;
  try {
    result = decide(evaluateToolCall(payload), profile);
  } catch (error) {
    result = {
      decision: profile === "ops" ? "deny" : "ask",
      reason: `guard.error: The guard could not check this call (${error.message}).`,
    };
  }
  if (result.decision === "allow") return;
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: result.decision,
      permissionDecisionReason: `[ops-guard ${profile}] ${result.reason}`,
    },
  })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
