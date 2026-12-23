// Shell-aware command parser and git force-push detector.
// Splits compound bash commands into unquoted argv arrays (handling quotes,
// backslash escapes, command substitutions, shell `-c` wrappers, shell control
// keywords, and git's global options before the subcommand) so `bash-guard.mjs`
// catches common `git push --force` / `--mirror` spellings without
// false-positiving on commit messages or benign commands.
//
// Note on scope: a hook parser cannot catch every possible shell bypass if an
// agent deliberately tries to circumvent it. This guard is meant to stop
// overly eager agents from force-pushing without due cause and remind them of
// the rule; real enforcement must come from GitHub branch protection.

const SHELL_BINS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

// Shell control / pipeline keywords that can directly precede a simple command
// without a separator token (`;`, `&`, `|`).
const SHELL_PREFIX_KEYWORDS = new Set([
  "!",
  "{",
  "}",
  "if",
  "then",
  "else",
  "elif",
  "while",
  "until",
  "do",
  "coproc",
]);

const ENV_ARG_FLAGS = new Set([
  "-u",
  "--unset",
  "-C",
  "--chdir",
  "-S",
  "--split-string",
  "--default-signal",
  "--ignore-signal",
  "--block-signal",
  "--argv0",
]);

const SUDO_ARG_FLAGS = new Set([
  "-u",
  "-g",
  "-C",
  "-D",
  "-h",
  "-p",
  "-r",
  "-t",
  "-T",
  "-U",
  "--user",
  "--group",
  "--close-from",
  "--chdir",
  "--host",
  "--prompt",
  "--role",
  "--type",
  "--command-timeout",
  "--other-user",
]);

const TIMEOUT_ARG_FLAGS = new Set(["-k", "--kill-after", "-s", "--signal"]);

const XARGS_ARG_FLAGS = new Set([
  "-n",
  "-P",
  "-I",
  "-L",
  "-d",
  "-E",
  "-s",
  "-a",
]);

// Global `git` options (before the subcommand) that consume the following token.
const GIT_GLOBAL_ARG_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--super-prefix",
  "--attr-source",
]);

// `git push` options that consume the following token.
const PUSH_ARG_FLAGS = new Set([
  "--repo",
  "--receive-pack",
  "--exec",
  "--push-option",
  "-o",
  "--recurse-submodules",
]);

const basename = (token) => {
  const idx = token.lastIndexOf("/");
  return idx === -1 ? token : token.slice(idx + 1);
};

const readHeredocOp = (str, startIdx) => {
  let k = startIdx + 2;
  const stripTabs = str[k] === "-";
  if (stripTabs) k++;
  while (k < str.length && (str[k] === " " || str[k] === "\t")) k++;
  let delim = "";
  let hasDelim = false;
  let dQuote = null;
  while (k < str.length) {
    const c = str[k];
    if (dQuote === "'") {
      if (c === "'") dQuote = null;
      else delim += c;
    } else if (dQuote === '"') {
      if (c === "\\") {
        if (k + 1 < str.length) {
          const next = str[k + 1];
          if (next !== "\n") delim += next;
          k++;
        }
      } else if (c === '"') {
        dQuote = null;
      } else {
        delim += c;
      }
    } else {
      if (/[\s;|&()<>]/.test(c)) break;
      if (c === "'" || c === '"') {
        dQuote = c;
      } else if (c === "\\") {
        if (k + 1 < str.length) {
          const next = str[k + 1];
          if (next !== "\n") delim += next;
          k++;
        }
      } else {
        delim += c;
      }
    }
    hasDelim = true;
    k++;
  }
  return {
    heredoc: hasDelim ? { delim, stripTabs } : null,
    lastIdx: k - 1,
  };
};

const consumeHeredocs = (str, newlineIdx, pendingHeredocs) => {
  let j = newlineIdx;
  let lineStart = newlineIdx + 1;
  while (pendingHeredocs.length > 0 && lineStart <= str.length) {
    const hd = pendingHeredocs.shift();
    while (lineStart <= str.length) {
      const nl = str.indexOf("\n", lineStart);
      const end = nl === -1 ? str.length : nl;
      const line = str.slice(lineStart, end);
      const cmp = hd.stripTabs ? line.replace(/^\t+/, "") : line;
      if (cmp === hd.delim) {
        j = nl === -1 ? str.length - 1 : nl;
        lineStart = nl === -1 ? str.length + 1 : nl + 1;
        break;
      }
      if (nl === -1) {
        j = str.length - 1;
        lineStart = str.length + 1;
        break;
      }
      lineStart = nl + 1;
    }
  }
  return j;
};

const extractBalancedParen = (str, openIdx) => {
  let depth = 1;
  let j = openIdx + 1;
  let quote = null;
  let atWordStart = true;
  const pendingHeredocs = [];
  while (j < str.length && depth > 0) {
    const ch = str[j];
    if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (quote === '"') {
      if (ch === "\\") {
        j++;
      } else if (ch === '"') {
        quote = null;
      } else if (ch === "$" && str[j + 1] === "(") {
        j = extractBalancedParen(str, j + 1).nextIdx;
      } else if (ch === "`") {
        j = extractBacktick(str, j).nextIdx;
      }
    } else {
      if (ch === "#" && atWordStart) {
        const nl = str.indexOf("\n", j);
        if (nl === -1) {
          j = str.length;
          break;
        }
        j = nl - 1;
      } else if (ch === "\n" && pendingHeredocs.length > 0) {
        j = consumeHeredocs(str, j, pendingHeredocs);
        atWordStart = true;
      } else if (ch === "<" && str[j + 1] === "<") {
        if (str[j + 2] === "<") {
          j += 2;
          atWordStart = true;
        } else {
          const { heredoc, lastIdx } = readHeredocOp(str, j);
          if (heredoc) pendingHeredocs.push(heredoc);
          j = lastIdx;
          atWordStart = false;
        }
      } else if (ch === "\\") {
        j++;
        atWordStart = false;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        atWordStart = false;
      } else if (ch === "(") {
        depth++;
        atWordStart = true;
      } else if (ch === ")") {
        depth--;
        atWordStart = true;
      } else {
        atWordStart = /[\s;|&<>]/.test(ch);
      }
    }
    j++;
  }
  const end = depth === 0 ? j - 1 : str.length;
  return {
    inner: str.slice(openIdx + 1, end),
    nextIdx: depth === 0 ? j - 1 : str.length - 1,
  };
};

const extractBacktick = (str, openIdx) => {
  let j = openIdx + 1;
  while (j < str.length) {
    if (str[j] === "\\") {
      j += 2;
      continue;
    }
    if (str[j] === "`") break;
    j++;
  }
  return {
    inner: str.slice(openIdx + 1, j),
    nextIdx: j < str.length ? j : str.length - 1,
  };
};

// Parse one shell script string into unquoted simple-command argv lists,
// returning both those commands and any nested scripts found in `$(...)` or `` `...` ``.
function tokenizeScript(script) {
  const commands = [];
  const nestedScripts = [];
  let words = [];
  let word = "";
  let hasWord = false;
  let quote = null;
  let skipNextWord = false;
  let pendingHeredoc = null;
  let activeHeredoc = null;

  const flushWord = () => {
    if (!hasWord) return;
    if (pendingHeredoc && pendingHeredoc.delim === null) {
      pendingHeredoc.delim = word;
    } else if (skipNextWord) {
      skipNextWord = false;
    } else {
      words.push(word);
    }
    word = "";
    hasWord = false;
  };

  const flushCommand = () => {
    flushWord();
    skipNextWord = false;
    if (words.length > 0) {
      commands.push(words);
      words = [];
    }
  };

  for (let i = 0; i < script.length; i++) {
    if (activeHeredoc) {
      const nl = script.indexOf("\n", i);
      const end = nl === -1 ? script.length : nl;
      const line = script.slice(i, end);
      const cmp = activeHeredoc.stripTabs ? line.replace(/^\t+/, "") : line;
      if (cmp === activeHeredoc.delim) {
        if (activeHeredoc.isShell && activeHeredoc.lines.length > 0) {
          nestedScripts.push(activeHeredoc.lines.join("\n"));
        }
        activeHeredoc = null;
      } else {
        activeHeredoc.lines.push(line);
      }
      i = nl === -1 ? script.length - 1 : nl;
      continue;
    }

    const ch = script[i];

    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
      hasWord = true;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === "\\" && i + 1 < script.length) {
        const next = script[i + 1];
        if (next === "\n") {
          i++;
        } else if ('"\\$`'.includes(next)) {
          word += next;
          i++;
        } else {
          word += ch + next;
          i++;
        }
      } else if (ch === "$" && script[i + 1] === "(") {
        const { inner, nextIdx } = extractBalancedParen(script, i + 1);
        nestedScripts.push(inner);
        i = nextIdx;
      } else if (ch === "`") {
        const { inner, nextIdx } = extractBacktick(script, i);
        nestedScripts.push(inner);
        i = nextIdx;
      } else {
        word += ch;
      }
      hasWord = true;
      continue;
    }

    // Unquoted mode
    if (ch === "#" && !hasWord) {
      const nl = script.indexOf("\n", i);
      if (nl === -1) break;
      i = nl - 1;
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r") {
      flushWord();
      continue;
    }

    if (ch === "\n") {
      flushCommand();
      if (pendingHeredoc && pendingHeredoc.delim !== null) {
        activeHeredoc = { ...pendingHeredoc, lines: [] };
        pendingHeredoc = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasWord = true;
      continue;
    }

    if (ch === "\\" && i + 1 < script.length) {
      const next = script[i + 1];
      if (next !== "\n") {
        word += next;
        hasWord = true;
      }
      i++;
      continue;
    }

    if (ch === "$" && script[i + 1] === "(") {
      const { inner, nextIdx } = extractBalancedParen(script, i + 1);
      nestedScripts.push(inner);
      hasWord = true;
      i = nextIdx;
      continue;
    }

    if (ch === "`") {
      const { inner, nextIdx } = extractBacktick(script, i);
      nestedScripts.push(inner);
      hasWord = true;
      i = nextIdx;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "&" || ch === "(" || ch === ")") {
      flushCommand();
      const two = script.slice(i, i + 2);
      if (two === "&&" || two === "||" || two === "|&" || two === ";;") {
        i++;
      }
      continue;
    }

    if (ch === ">" || ch === "<") {
      // Drop leading fd digit like `2>` or `1>&2` without turning it into an arg.
      if (hasWord && /^\d+$/.test(word)) {
        word = "";
        hasWord = false;
      } else {
        flushWord();
      }
      const three = script.slice(i, i + 3);
      const two = script.slice(i, i + 2);
      if (three === "<<<") {
        skipNextWord = true;
        i += 2;
      } else if (two === "<<") {
        const stripTabs = script[i + 2] === "-";
        const firstBin = unwrapCommandPrefixes(words)[0] || "";
        pendingHeredoc = {
          delim: null,
          stripTabs,
          isShell: SHELL_BINS.has(basename(firstBin)),
        };
        if (stripTabs) i += 2;
        else i += 1;
      } else if (two === ">>" || two === ">&" || two === "<&" || two === "<>") {
        skipNextWord = true;
        i += 1;
      } else {
        skipNextWord = true;
      }
      continue;
    }

    word += ch;
    hasWord = true;
  }

  flushCommand();
  return { commands, nestedScripts };
}

export function unwrapCommandPrefixes(words) {
  let i = 0;

  while (i < words.length) {
    const tok = words[i];
    if (SHELL_PREFIX_KEYWORDS.has(tok)) {
      i++;
      continue;
    }
    if (tok === "function" && i + 1 < words.length) {
      i += 2;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      i++;
      continue;
    }
    const bin = basename(tok);
    if (bin === "command") {
      i++;
      while (i < words.length && words[i].startsWith("-")) {
        if (words[i] === "-v" || words[i] === "-V") return [];
        const endOpts = words[i] === "--";
        i++;
        if (endOpts) break;
      }
      continue;
    }
    if (bin === "builtin" || bin === "nohup") {
      i++;
      continue;
    }
    if (bin === "time") {
      i++;
      while (
        i < words.length &&
        (words[i] === "-p" || words[i] === "--portability")
      ) {
        i++;
      }
      continue;
    }
    if (bin === "exec") {
      i++;
      while (i < words.length && words[i].startsWith("-")) {
        const opt = words[i];
        i++;
        if (opt === "--") break;
        if (opt === "-a" && i < words.length) i++;
      }
      continue;
    }
    if (bin === "env") {
      i++;
      while (i < words.length) {
        const arg = words[i];
        if (arg === "--") {
          i++;
          break;
        }
        if (arg.startsWith("-")) {
          i++;
          if (ENV_ARG_FLAGS.has(arg) && i < words.length) i++;
          continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    if (bin === "nice") {
      i++;
      while (i < words.length && words[i].startsWith("-")) {
        const opt = words[i];
        i++;
        if (opt === "--") break;
        if ((opt === "-n" || opt === "--adjustment") && i < words.length) i++;
      }
      continue;
    }
    if (bin === "timeout") {
      i++;
      while (i < words.length && words[i].startsWith("-")) {
        const opt = words[i];
        i++;
        if (opt === "--") break;
        if (TIMEOUT_ARG_FLAGS.has(opt) && i < words.length) i++;
      }
      // Consume the duration positional argument.
      if (i < words.length) i++;
      continue;
    }
    if (bin === "sudo") {
      i++;
      while (i < words.length) {
        const arg = words[i];
        if (arg === "--") {
          i++;
          break;
        }
        if (arg.startsWith("-")) {
          i++;
          if (SUDO_ARG_FLAGS.has(arg) && i < words.length) i++;
          continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    if (bin === "xargs") {
      i++;
      while (i < words.length && words[i].startsWith("-")) {
        const opt = words[i];
        i++;
        if (opt === "--") break;
        if (XARGS_ARG_FLAGS.has(opt) && i < words.length) i++;
      }
      continue;
    }
    break;
  }
  return words.slice(i);
}

function extractInlineShellScripts(args) {
  if (args.length === 0) return [];
  const bin = basename(args[0]);
  if (bin === "eval" && args.length > 1) {
    return [args.slice(1).join(" ")];
  }
  if (!SHELL_BINS.has(bin)) return [];
  let hasC = false;
  let idx = 1;
  while (idx < args.length) {
    const tok = args[idx];
    if (tok === "--") {
      idx++;
      break;
    }
    if (tok.startsWith("-") && tok.length > 1) {
      if (!tok.startsWith("--") && tok.includes("c")) hasC = true;
      idx++;
      continue;
    }
    break;
  }
  if (hasC && idx < args.length) return [args[idx]];
  return [];
}

const matchesAbbrevLongFlag = (name, full, minLen) =>
  name.length >= minLen && name.length <= full.length && full.startsWith(name);

const isForcePushLongFlag = (tok) => {
  const eqIdx = tok.indexOf("=");
  const name = (eqIdx === -1 ? tok : tok.slice(0, eqIdx)).slice(2);
  const hasValue = eqIdx !== -1;
  if (name === "force" && !hasValue) return true;
  // `--mirror` is the only `--m*` option on `git push`, so git accepts `--m`, `--mi`, `--mirr`, etc.
  if (matchesAbbrevLongFlag(name, "mirror", 1) && !hasValue) return true;
  // `--force-w*` and `--force-i*` are the unambiguous prefixes of `--force-with-lease` and `--force-if-includes`.
  if (matchesAbbrevLongFlag(name, "force-with-lease", 7)) return true;
  if (matchesAbbrevLongFlag(name, "force-if-includes", 7) && !hasValue) {
    return true;
  }
  return false;
};

function isGitForcePushArgs(args) {
  if (args.length === 0 || basename(args[0]) !== "git") return false;

  // Skip git's own global options before the subcommand.
  let idx = 1;
  let subcommand = "";
  while (idx < args.length) {
    const tok = args[idx];
    if (tok === "--") {
      idx++;
      break;
    }
    if (tok.startsWith("-")) {
      const takesNextArg =
        GIT_GLOBAL_ARG_FLAGS.has(tok) ||
        (!tok.startsWith("--") && /^-[a-zA-Z]*[Cc]$/.test(tok));
      idx += takesNextArg ? 2 : 1;
      continue;
    }
    subcommand = tok;
    idx++;
    break;
  }

  if (subcommand !== "push") return false;

  let afterDoubleDash = false;
  while (idx < args.length) {
    const tok = args[idx];
    if (!afterDoubleDash && tok === "--") {
      afterDoubleDash = true;
      idx++;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith("-")) {
      if (tok.startsWith("--") && isForcePushLongFlag(tok)) {
        return true;
      }
      if (PUSH_ARG_FLAGS.has(tok)) {
        idx += 2;
        continue;
      }
      if (tok.startsWith("--")) {
        idx++;
        continue;
      }
      // Short flag bundle (e.g. `-f`, `-uf`, `-fu`, `-ofoo`).
      let consumedNext = false;
      for (let k = 1; k < tok.length; k++) {
        const flag = tok[k];
        if (flag === "f") return true;
        if (flag === "o") {
          if (k === tok.length - 1) consumedNext = true;
          break;
        }
      }
      idx += consumedNext ? 2 : 1;
      continue;
    }
    // Forced refspec: `+<src>:<dst>` or `+<ref>`.
    if (tok.startsWith("+") && tok.length > 1) return true;
    idx++;
  }

  return false;
}

/**
 * Return true if `command` invokes `git push` with a force or mirror flag
 * (`--force`, `-f`, `--force-with-lease`, `--force-if-includes`, `--mirror`,
 * valid abbreviated forms such as `--mi`/`--mirr`, or a `+refspec`), even when
 * git global options (`-C`, `-c`, `--no-pager`, etc.), quoting, escapes,
 * command wrappers, shell control keywords, or nested subshells precede `push`.
 *
 * @param {string} command
 * @returns {boolean}
 */
export function isGitForcePush(command) {
  if (!command || typeof command !== "string") return false;
  const queue = [{ script: command, depth: 0 }];
  while (queue.length > 0) {
    const { script, depth } = queue.shift();
    if (depth > 5) continue;
    const { commands, nestedScripts } = tokenizeScript(script);
    for (const nested of nestedScripts) {
      queue.push({ script: nested, depth: depth + 1 });
    }
    for (const rawWords of commands) {
      const args = unwrapCommandPrefixes(rawWords);
      if (isGitForcePushArgs(args)) return true;
      for (const inline of extractInlineShellScripts(args)) {
        queue.push({ script: inline, depth: depth + 1 });
      }
    }
  }
  return false;
}
