// Tests for bash-guard.mjs — browser rules (any caller), force-push rules (agents only), guard-state rules (orchestrator), and validation-command rules (gated agents only). Blocks are decision JSON on stdout with exit 0; allowed commands produce no decision.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterAll, describe, test, expect } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, "..", "bash-guard.mjs");

const tmpRoot = mkdtempSync(join(tmpdir(), "bash-guard-tmp-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

const runHook = (agent, command) => {
  const env = { ...process.env, HARNESS_TMP_ROOT: tmpRoot };
  delete env.CLAUDE_AGENT_NAME;
  const input = JSON.stringify({
    tool_name: "Bash",
    agent_type: agent,
    session_id: "test-1234",
    tool_input: { command },
  });
  return spawnSync("node", [HOOK], { input, env, encoding: "utf8" });
};

// Run the hook against a temp repo whose harness.config.json we control, so we
// can prove the forbidden-command set is DERIVED from config.validation.
const runHookWithConfig = (agent, command, config) => {
  const repo = mkdtempSync(join(tmpdir(), "bash-guard-repo-"));
  writeFileSync(join(repo, "harness.config.json"), JSON.stringify(config));
  const env = { ...process.env, HARNESS_TMP_ROOT: tmpRoot, APP_DIR: repo };
  delete env.CLAUDE_AGENT_NAME;
  delete env.CLAUDE_PROJECT_DIR;
  const input = JSON.stringify({
    tool_name: "Bash",
    agent_type: agent,
    session_id: "test-1234",
    tool_input: { command },
  });
  const r = spawnSync("node", [HOOK], { input, env, encoding: "utf8" });
  rmSync(repo, { recursive: true, force: true });
  return r;
};

const isBlocked = (r) => r.stdout.includes('"decision":"block"');

describe("bash-guard hook", () => {
  describe("browser rules — any caller", () => {
    test("playwright test --headed from main session → blocked", () => {
      const r = runHook("", "npx playwright test --headed");
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(true);
      expect(r.stdout).toContain("--headed");
    });

    test("playwright test --ui / --debug → blocked", () => {
      expect(isBlocked(runHook("", "npx playwright test --ui"))).toBe(true);
      expect(isBlocked(runHook("", "npx playwright test --debug"))).toBe(true);
    });

    test("playwright open / codegen from merger → blocked", () => {
      expect(
        isBlocked(
          runHook("merger", "npx playwright open http://localhost:5173"),
        ),
      ).toBe(true);
      expect(isBlocked(runHook("merger", "npx playwright codegen"))).toBe(true);
    });

    test("headless playwright subcommand from main session → allowed", () => {
      const r = runHook("", "npx playwright show-report");
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(false);
    });

    // `npx playwright test` IS refused, but by the e2e rule below (no agent launches
    // the suite), never for a missing --headless flag the CLI cannot even accept.
    test("plain playwright test is refused for e2e, not for headlessness", () => {
      const r = runHook("", "npx playwright test");
      expect(isBlocked(r)).toBe(true);
      expect(r.stdout).toContain("e2e-on-feature-review");
      expect(r.stdout).not.toContain("--headed");
    });

    test("playwright screenshot from merger → allowed (headless default)", () => {
      const r = runHook(
        "merger",
        "npx playwright screenshot http://localhost:5173 out.png",
      );
      expect(isBlocked(r)).toBe(false);
    });

    test("playwright MCP cli with --headless → allowed", () => {
      const r = runHook(
        "",
        "node node_modules/@playwright/mcp/cli.js --headless --isolated",
      );
      expect(isBlocked(r)).toBe(false);
    });

    test("vite --open → blocked", () => {
      const r = runHook("", "npm run dev -- --open");
      expect(isBlocked(r)).toBe(true);
    });

    test("vite without --open → allowed", () => {
      const r = runHook("", "npm run dev");
      expect(isBlocked(r)).toBe(false);
    });
  });

  describe("validation rules — gated agents only", () => {
    const cases = [
      ["developer", "npm run typecheck"],
      ["developer", "npx tsc --noEmit"],
      ["developer", "npx vitest run"],
      ["developer", "npm run prettier:apply"],
      ["quality-reviewer", "npx playwright test"],
      ["quality-reviewer", "make lint"],
      ["developer", "npm run build"],
    ];

    test.each(cases)("%s running '%s' → blocked", (agent, command) => {
      const r = runHook(agent, command);
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(true);
    });

    test("non-gated agent running validation command → allowed", () => {
      const r = runHook("merger", "npm run typecheck");
      expect(isBlocked(r)).toBe(false);
    });

    // e2e is the one category scoped to EVERY caller: launching the suite is the
    // e2e-on-feature-review hook's job, so no agent may do it by hand.
    describe("e2e is blocked for every caller", () => {
      const e2eCases = [
        ["orchestrator", "npx playwright test"],
        [
          "orchestrator",
          "E2E_SMOKE_SRC=/tmp/wt/_session bash .claude/scripts/e2e-smoke.sh",
        ],
        ["merger", "make test-e2e"],
        ["", "make test-e2e-ci"],
      ];

      test.each(e2eCases)("%s running '%s' → blocked", (agent, command) => {
        const r = runHook(agent, command);
        expect(r.status).toBe(0);
        expect(isBlocked(r)).toBe(true);
      });

      // The dry run starts no Docker stack and takes no slot lease.
      test("dry run of e2e-smoke.sh → allowed", () => {
        const r = runHook(
          "orchestrator",
          "E2E_SMOKE_DRY=1 bash .claude/scripts/e2e-smoke.sh",
        );
        expect(isBlocked(r)).toBe(false);
      });

      test("dropping e2e from the config unblocks it again", () => {
        const noE2e = {
          validation: {
            steps: [
              {
                id: "typecheck",
                kind: "typecheck",
                command: "npm run typecheck",
              },
            ],
            extraForbidden: [],
          },
          roles: { developer: { model: "sonnet" } },
        };
        const r = runHookWithConfig(
          "orchestrator",
          "npx playwright test",
          noE2e,
        );
        expect(isBlocked(r)).toBe(false);
      });
    });

    test("main session running validation command → allowed", () => {
      const r = runHook("", "npx vitest run");
      expect(isBlocked(r)).toBe(false);
    });

    test("gated agent running plain git command → allowed", () => {
      const r = runHook("developer", "git status && git log --oneline -3");
      expect(isBlocked(r)).toBe(false);
    });

    test("empty command → allowed", () => {
      const r = runHook("developer", "");
      expect(isBlocked(r)).toBe(false);
    });
  });

  describe("forbidden set is config-driven (no triple-encoding)", () => {
    // A config with only a typecheck step and no extraForbidden: typecheck stays
    // guarded, but unit/e2e/build are no longer part of the chain, so the guard
    // must NOT block them.
    const typecheckOnly = {
      validation: {
        steps: [
          { id: "typecheck", kind: "typecheck", command: "npm run typecheck" },
        ],
        extraForbidden: [],
      },
      roles: { developer: { model: "sonnet" } },
    };

    test("a kind present in config is still blocked", () => {
      const r = runHookWithConfig(
        "developer",
        "npm run typecheck",
        typecheckOnly,
      );
      expect(isBlocked(r)).toBe(true);
    });

    test("a kind absent from config is NOT blocked", () => {
      const r = runHookWithConfig("developer", "npx vitest run", typecheckOnly);
      expect(isBlocked(r)).toBe(false);
    });

    test("removing lint from extraForbidden stops blocking lint", () => {
      const r = runHookWithConfig("developer", "npm run lint", typecheckOnly);
      expect(isBlocked(r)).toBe(false);
    });

    test("a lint step in the chain blocks manual lint (no extraForbidden)", () => {
      const withLintStep = {
        validation: {
          steps: [
            {
              id: "lint",
              kind: "lint",
              command: "npx eslint",
              changedScoped: true,
            },
          ],
          extraForbidden: [],
        },
        roles: { developer: { model: "sonnet" } },
      };
      const r = runHookWithConfig("developer", "npm run lint", withLintStep);
      expect(isBlocked(r)).toBe(true);
    });

    test("extraForbidden build is blocked when listed", () => {
      const withBuild = {
        validation: { steps: [], extraForbidden: ["build"] },
        roles: { developer: { model: "sonnet" } },
      };
      const r = runHookWithConfig("developer", "npm run build", withBuild);
      expect(isBlocked(r)).toBe(true);
    });
  });

  describe("guard-state rule — orchestrator only", () => {
    const SD = "/tmp/_repo/sess-1234";

    test("orchestrator touches a review flag → blocked", () => {
      const r = runHook(
        "orchestrator",
        `touch ${SD}/reviews/TASK-002-quality-reviewer`,
      );
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(true);
    });

    test("orchestrator rm's a breaker marker → blocked", () => {
      const r = runHook("orchestrator", `rm ${SD}/breaker/dispatch-abc123`);
      expect(isBlocked(r)).toBe(true);
    });

    test("orchestrator mkdir + touch a review flag (compound) → blocked", () => {
      const r = runHook(
        "orchestrator",
        `mkdir -p ${SD}/reviews && touch ${SD}/reviews/TASK-002-quality-reviewer`,
      );
      expect(isBlocked(r)).toBe(true);
    });

    test("orchestrator redirects into a breaker file → blocked", () => {
      const r = runHook("orchestrator", `echo x > ${SD}/breaker/marker`);
      expect(isBlocked(r)).toBe(true);
    });

    test("orchestrator lists the reviews dir (read) → allowed", () => {
      const r = runHook("orchestrator", `ls ${SD}/reviews/`);
      expect(isBlocked(r)).toBe(false);
    });

    test("orchestrator cats a review flag with 2>/dev/null (read) → allowed", () => {
      const r = runHook(
        "orchestrator",
        `cat ${SD}/reviews/TASK-002-quality-reviewer 2>/dev/null`,
      );
      expect(isBlocked(r)).toBe(false);
    });

    test("quality-reviewer touches its own flag → allowed (reviewer is the writer)", () => {
      const r = runHook(
        "quality-reviewer",
        `mkdir -p ${SD}/reviews && touch ${SD}/reviews/TASK-002-quality-reviewer`,
      );
      expect(isBlocked(r)).toBe(false);
    });

    test("orchestrator rm of an unrelated tmp file → allowed", () => {
      const r = runHook("orchestrator", `rm ${SD}/scratch/note.txt`);
      expect(isBlocked(r)).toBe(false);
    });

    test("chat-orchestrator variant touching a review flag → blocked", () => {
      const r = runHook(
        "chat-orchestrator",
        `touch ${SD}/reviews/TASK-001-quality-reviewer`,
      );
      expect(isBlocked(r)).toBe(true);
    });

    // Regression: the form the codebase teaches the reviewer uses a shell
    // variable, so the literal command text is `…/reviews"` then `$RD/…` and
    // never contains `/reviews/`. The trailing-slash-only guard missed it,
    // letting a confused orchestrator forge a verdict flag through the
    // documented form.
    test("orchestrator forging the flag via the documented variable form → blocked", () => {
      const r = runHook(
        "orchestrator",
        `RD="$(dirname "$TICKET_FILE")/reviews" && mkdir -p "$RD" && touch "$RD/TASK-002-quality-reviewer"`,
      );
      expect(isBlocked(r)).toBe(true);
    });

    test("orchestrator cd-ing into the reviews dir then touching a flag → blocked", () => {
      const r = runHook(
        "orchestrator",
        `cd ${SD}/reviews && touch TASK-002-quality-reviewer`,
      );
      expect(isBlocked(r)).toBe(true);
    });
  });

  describe("force-push rules — agents only", () => {
    // Regression cases from issue #389 and PR review: git global options,
    // quoted/escaped verbs, shell control prefixes (`!`, `if`, `for`, `while`),
    // `--mirror`, and abbreviated flags (`--mi`, `--mirr`, `--force-w`, etc.).
    const blockedCommands = [
      "git -C . push --force paveo-test-probe main",
      "git -c color.ui=never push --force paveo-test-probe main",
      "git --no-pager push --force paveo-test-probe main",
      "git 'push' --force paveo-test-probe main",
      'git "push" "--force" paveo-test-probe main',
      "git \\push -f paveo-test-probe main",
      "git p'u'sh --force paveo-test-probe main",
      "git push --force paveo-test-probe main",
      "git push -f paveo-test-probe main",
      "git push paveo-test-probe main --force",
      "git push -uf paveo-test-probe main",
      "git push --force-with-lease paveo-test-probe main",
      "git push --force-with-lease=main:abc123 paveo-test-probe main",
      "git push --force-w paveo-test-probe main",
      "git push --force-w=main:abc123 paveo-test-probe main",
      "git push --force-if-includes paveo-test-probe main",
      "git push --force-i paveo-test-probe main",
      "git push --force-if paveo-test-probe main",
      "git push --mirror paveo-test-probe",
      "git push --m paveo-test-probe",
      "git push --mi paveo-test-probe",
      "git push --mirr paveo-test-probe",
      "git push paveo-test-probe +main",
      "git push paveo-test-probe +HEAD:main",
      "git -C . -c advice.forcePush=false --no-pager --git-dir=/tmp/.git push --force paveo-test-probe main",
      "git --git-dir /tmp/.git --work-tree /tmp push -f paveo-test-probe main",
      "/usr/bin/git push --force paveo-test-probe main",
      "env GIT_TRACE=1 command git -C . push --force paveo-test-probe main",
      "cd /tmp && git -C . push --force paveo-test-probe main",
      'bash -c "git -C . push --force paveo-test-probe main"',
      "echo $(git -C . push -f paveo-test-probe main)",
      "if ! git push --force-with-lease origin HEAD; then exit 1; fi",
      "for b in a b; do git push -f origin $b; done",
      "! git push -f origin main",
      "if false; then echo ok; else git push -f origin main; fi",
      "if false; then echo ok; elif ! git push --mirr origin; then exit 1; fi",
      "while git push -f origin main; do break; done",
      "until ! git push -f origin main; do sleep 1; done",
      "! time git push -f origin main",
      "function f { git push -f origin main; }",
      "git commit -m \"$(cat <<'EOF'\nfix: don't hide force push\nEOF\n)\" && git push -f origin main",
    ];

    test.each(blockedCommands)("agent running '%s' → blocked", (cmd) => {
      const r = runHook("developer", cmd);
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(true);
      expect(r.stdout).toContain("Force push is forbidden");
    });

    test.each([
      "developer",
      "orchestrator",
      "merger",
      "quality-reviewer",
      "planner",
      "simple-developer",
      "test-writer",
      "general-purpose",
    ])("%s running `git -C . push --force` → blocked", (agent) => {
      const r = runHook(agent, "git -C . push --force paveo-test-probe main");
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(true);
    });

    test("agent identified only via CLAUDE_AGENT_NAME or agent_id → blocked", () => {
      const env = {
        ...process.env,
        HARNESS_TMP_ROOT: tmpRoot,
        CLAUDE_AGENT_NAME: "developer-TASK-001",
      };
      const rEnv = spawnSync("node", [HOOK], {
        input: JSON.stringify({
          tool_name: "Bash",
          agent_type: "",
          session_id: "test-1234",
          tool_input: { command: "git push --force origin main" },
        }),
        env,
        encoding: "utf8",
      });
      expect(isBlocked(rEnv)).toBe(true);

      const envNoName = { ...process.env, HARNESS_TMP_ROOT: tmpRoot };
      delete envNoName.CLAUDE_AGENT_NAME;
      const rId = spawnSync("node", [HOOK], {
        input: JSON.stringify({
          tool_name: "Bash",
          agent_type: "",
          agent_id: "subagent-42",
          session_id: "test-1234",
          tool_input: { command: "git push -f origin main" },
        }),
        env: envNoName,
        encoding: "utf8",
      });
      expect(isBlocked(rId)).toBe(true);
    });

    test.each([
      "git push --force-with-lease origin feat/my-pr",
      "git push --force origin feat/my-pr",
      "git -C . push -f origin feat/my-pr",
      "git push --mirror origin",
    ])(
      "main session contributor running '%s' → allowed (rebase/PR push)",
      (cmd) => {
        const r = runHook("", cmd);
        expect(r.status).toBe(0);
        expect(isBlocked(r)).toBe(false);
      },
    );

    const allowedCommands = [
      "git push origin main",
      "git -C . push origin main",
      "git push -u origin feat/new-branch",
      "git push --delete origin feat/old-branch",
      "git push origin :feat/old-branch",
      "git push -o force origin main",
      "git push -oforce origin main",
      "git push --no-force origin main",
      "git push --no-force-with-lease origin main",
      "git push --no-mirror origin main",
      'git commit -m "fix: block git push --force in bash-guard"',
      'git log --grep="git -C . push --force"',
      "git worktree remove --force /tmp/wt",
      'echo "git push --force"',
      "git commit -m \"$(cat <<'EOF'\ngit push --force\nEOF\n)\"",
      "git commit -m \"$(cat <<'EOF'\nfix: don't hide benign commit\nEOF\n)\"",
    ];

    test.each(allowedCommands)("benign command '%s' → allowed", (cmd) => {
      const r = runHook("developer", cmd);
      expect(r.status).toBe(0);
      expect(isBlocked(r)).toBe(false);
    });
  });
});
