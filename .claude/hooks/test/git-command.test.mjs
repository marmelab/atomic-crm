// Unit tests for lib/git-command.mjs — prefix unwrapping and force-push detection.

import { describe, test, expect } from "vitest";
import { isGitForcePush, unwrapCommandPrefixes } from "../lib/git-command.mjs";

describe("unwrapCommandPrefixes", () => {
  test("returns empty array for empty input", () => {
    expect(unwrapCommandPrefixes([])).toEqual([]);
  });

  test("returns plain command unchanged", () => {
    expect(unwrapCommandPrefixes(["git", "push", "origin", "main"])).toEqual([
      "git",
      "push",
      "origin",
      "main",
    ]);
  });

  test("strips shell control and pipeline keywords", () => {
    expect(unwrapCommandPrefixes(["!", "git", "push", "-f"])).toEqual([
      "git",
      "push",
      "-f",
    ]);
    expect(
      unwrapCommandPrefixes(["if", "!", "git", "push", "--force"]),
    ).toEqual(["git", "push", "--force"]);
    expect(
      unwrapCommandPrefixes([
        "then",
        "else",
        "elif",
        "while",
        "until",
        "do",
        "{",
        "}",
        "coproc",
        "git",
        "status",
      ]),
    ).toEqual(["git", "status"]);
  });

  test("strips `function <name>` declaration prefix", () => {
    expect(
      unwrapCommandPrefixes(["function", "f", "{", "git", "push", "-f", "}"]),
    ).toEqual(["git", "push", "-f", "}"]);
    expect(unwrapCommandPrefixes(["function"])).toEqual(["function"]);
  });

  test("strips leading environment variable assignments", () => {
    expect(
      unwrapCommandPrefixes(["FOO=1", "BAR=baz", "git", "push", "-f"]),
    ).toEqual(["git", "push", "-f"]);
  });

  test("unwraps `command` prefix and stops on `-v` / `-V` queries", () => {
    expect(unwrapCommandPrefixes(["command", "git", "push"])).toEqual([
      "git",
      "push",
    ]);
    expect(
      unwrapCommandPrefixes(["/usr/bin/command", "-p", "--", "git", "push"]),
    ).toEqual(["git", "push"]);
    expect(unwrapCommandPrefixes(["command", "-v", "git"])).toEqual([]);
    expect(unwrapCommandPrefixes(["command", "-V", "git"])).toEqual([]);
  });

  test("unwraps `builtin` and `nohup`", () => {
    expect(unwrapCommandPrefixes(["builtin", "echo", "hi"])).toEqual([
      "echo",
      "hi",
    ]);
    expect(unwrapCommandPrefixes(["nohup", "git", "push"])).toEqual([
      "git",
      "push",
    ]);
  });

  test("unwraps `time` and its flags", () => {
    expect(
      unwrapCommandPrefixes(["time", "-p", "--portability", "git", "status"]),
    ).toEqual(["git", "status"]);
  });

  test("unwraps `exec` and its flags", () => {
    expect(
      unwrapCommandPrefixes(["exec", "-c", "-a", "mygit", "--", "git", "push"]),
    ).toEqual(["git", "push"]);
  });

  test("unwraps `env` with flags, flag arguments, and assignments", () => {
    expect(
      unwrapCommandPrefixes([
        "env",
        "-i",
        "-u",
        "HOME",
        "-C",
        "/tmp",
        "GIT_TRACE=1",
        "--",
        "git",
        "push",
      ]),
    ).toEqual(["git", "push"]);
  });

  test("unwraps `nice`, `timeout`, `sudo`, and `xargs`", () => {
    expect(
      unwrapCommandPrefixes(["nice", "-n", "10", "--", "git", "push"]),
    ).toEqual(["git", "push"]);
    expect(
      unwrapCommandPrefixes(["nice", "--adjustment", "5", "git", "push"]),
    ).toEqual(["git", "push"]);
    expect(
      unwrapCommandPrefixes([
        "timeout",
        "-k",
        "5",
        "--signal",
        "TERM",
        "--",
        "10s",
        "git",
        "push",
      ]),
    ).toEqual(["git", "push"]);
    expect(
      unwrapCommandPrefixes([
        "sudo",
        "-u",
        "root",
        "-n",
        "FOO=1",
        "--",
        "git",
        "push",
      ]),
    ).toEqual(["git", "push"]);
    expect(
      unwrapCommandPrefixes([
        "xargs",
        "-n",
        "1",
        "-P",
        "4",
        "--",
        "git",
        "push",
      ]),
    ).toEqual(["git", "push"]);
  });

  test("unwraps chained prefixes in sequence", () => {
    expect(
      unwrapCommandPrefixes([
        "!",
        "env",
        "GIT_TRACE=1",
        "sudo",
        "-u",
        "root",
        "timeout",
        "5",
        "command",
        "--",
        "git",
        "push",
        "-f",
      ]),
    ).toEqual(["git", "push", "-f"]);
  });

  test("returns empty array when only prefixes are present", () => {
    expect(unwrapCommandPrefixes(["FOO=1", "env", "-i"])).toEqual([]);
  });
});

describe("isGitForcePush — heredocs inside command substitution", () => {
  test("detects chained force push after heredoc commit message containing an apostrophe", () => {
    const cmd = `git commit -m "$(cat <<'EOF'
fix: don't break on apostrophes
EOF
)" && git push -f origin main`;
    expect(isGitForcePush(cmd)).toBe(true);
  });

  test("detects chained force push after heredoc with unmatched quotes, parens, or <<- tab stripping", () => {
    expect(
      isGitForcePush(`git commit -m "$(cat <<'EOF'
fix: unmatched "quote and (paren
EOF
)" && git push --force origin main`),
    ).toBe(true);

    expect(
      isGitForcePush(`git commit -m "$(cat <<-'EOF'
	fix: don't fail with tabs
	EOF
)" && git push -f origin main`),
    ).toBe(true);

    expect(
      isGitForcePush(`git commit -m "$(cat <<EOF
fix: unquoted delimiter won't hide push
EOF
)" && git push -f origin main`),
    ).toBe(true);

    expect(
      isGitForcePush(`git commit -m "$(cat <<'EOF'
fix: foo's bar
EOF
)" && git push -f origin main`),
    ).toBe(true);
  });

  test("detects chained force push after # comment with apostrophe or nested $(...) inside double quotes", () => {
    expect(
      isGitForcePush(`git commit -m "$(# don't trip on comment
echo ok)" && git push -f origin main`),
    ).toBe(true);

    expect(
      isGitForcePush(
        `git commit -m "$(echo "$(echo "don't")")" && git push -f origin main`,
      ),
    ).toBe(true);
  });

  test("still allows benign commit message with apostrophe in heredoc", () => {
    const cmd = `git commit -m "$(cat <<'EOF'
fix: don't block benign git push --force mention in message
EOF
)"`;
    expect(isGitForcePush(cmd)).toBe(false);
  });
});
