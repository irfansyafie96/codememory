import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CLI_PATH = path.join(ROOT_DIR, "bin", "cli.js");
const SERVER_PATH = path.join(ROOT_DIR, "src", "index.js");

function runInit(cliArgs, options = {}) {
  const isOptsObj = options && (Object.hasOwn(options, "cwd") || Object.hasOwn(options, "env"));
  const env = isOptsObj ? options.env || {} : options;
  const cwd = isOptsObj && options.cwd ? options.cwd : undefined;
  return execFileSync(process.execPath, [CLI_PATH, "init", ...cliArgs], {
    stdio: "pipe",
    cwd,
    env: { ...process.env, CI: "true", ...env },
  });
}

function read(...parts) {
  return fs.readFileSync(path.join(...parts), "utf-8");
}

function exists(...parts) {
  return fs.existsSync(path.join(...parts));
}

/** Detect a working Python interpreter across Linux, macOS, and Windows. */
function detectPython() {
  for (const cmd of ["python3", "python", "py"]) {
    try {
      execFileSync(cmd, ["-c", "import sys; assert sys.version_info[0] >= 3"], {
        stdio: "ignore",
      });
      return cmd;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

describe("CodeMemory v2 end-to-end suite", () => {
  let tmpRoot;
  let notesDir;
  let demoDir;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codememory-test-"));
    notesDir = path.join(tmpRoot, "notes");
    demoDir = path.join(tmpRoot, "demo");
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("scaffolds one clean unified layout (legacy --type ignored, nothing installed outside)", () => {
    runInit(["--dir", notesDir, "--type", "hybrid"]);

    const cfg = JSON.parse(read(notesDir, "codememory.config.json"));
    assert.equal(cfg.viewerPort, 8000);
    assert.equal(cfg.lastAutoId, 0);
    assert.equal(cfg.type, undefined);

    for (const rel of [
      "INDEX.md",
      "README.md",
      "errors.md",
      "gotchas.md",
      "architecture.md",
      path.join("issues", ".gitkeep"),
      path.join("playbooks", ".gitkeep"),
      path.join(".viewer", "sync.py"),
      path.join(".viewer", "mkdocs.base.yml"),
      "open-book.bat",
      "open-book.sh",
    ]) {
      assert.ok(exists(notesDir, rel), `Missing ${rel}`);
    }

    // No v1 folders, no AI rule files inside the notes folder, optional folders hidden until used
    for (const rel of ["tickets", "features", "adr", "runbooks", "relationships.md", "skills", ".cursorrules", "CLAUDE.md", "patches", "queries"]) {
      assert.ok(!exists(notesDir, rel), `Unexpected ${rel}`);
    }
    assert.ok(!read(notesDir, "INDEX.md").includes("`1`"), "Clean INDEX should have no sample rows");
    assert.ok(!read(notesDir, "errors.md").includes("ORA-00001"), "Clean errors.md should have no sample content");
    assert.ok(read(notesDir, "open-book.bat").includes("port.txt"));

    // Custom port
    const portDir = path.join(tmpRoot, "port-notes");
    runInit(["--dir", portDir, "--port", "8003"]);
    assert.equal(JSON.parse(read(portDir, "codememory.config.json")).viewerPort, 8003);

    // Sample notes are opt-in
    runInit(["--dir", demoDir, "--examples"]);
    for (const rel of [
      path.join("issues", "1.md"),
      path.join("patches", "1_patch.sql"),
      path.join("playbooks", "example-playbook.md"),
      path.join("queries", "example-queries.md"),
    ]) {
      assert.ok(exists(demoDir, rel), `Missing sample ${rel}`);
    }
    assert.ok(read(demoDir, "architecture.md").includes("mermaid"));
    assert.equal(JSON.parse(read(demoDir, "codememory.config.json")).lastAutoId, 1);
  });

  it("installs the skill for chosen AI clients (project and global scope)", () => {
    const projectRoot = path.join(tmpRoot, "project");
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "CLAUDE.md"), "# My Claude rules\n", "utf-8");

    const clientNotes = path.join(tmpRoot, "client-notes");
    const projectArgs = [
      "--dir", clientNotes,
      "--clients", "claude,cursor,codex,antigravity,opencode",
      "--scope", "project",
      "--project-root", projectRoot,
    ];
    runInit(projectArgs);

    for (const rel of [
      path.join(".claude", "skills", "codememory", "SKILL.md"),
      path.join(".cursor", "skills", "codememory", "SKILL.md"),
      path.join(".agents", "skills", "codememory", "SKILL.md"),
      path.join(".opencode", "skills", "codememory", "SKILL.md"),
      path.join(".cursor", "rules", "codememory.mdc"),
      "AGENTS.md",
    ]) {
      assert.ok(exists(projectRoot, rel), `Missing ${rel}`);
    }
    assert.ok(read(projectRoot, ".cursor", "rules", "codememory.mdc").includes("alwaysApply: true"));
    assert.ok(read(projectRoot, ".claude", "skills", "codememory", "SKILL.md").includes("name: codememory"));
    assert.ok(read(projectRoot, ".opencode", "skills", "codememory", "SKILL.md").includes("name: codememory"));

    const claudeMd = read(projectRoot, "CLAUDE.md");
    assert.ok(claudeMd.includes("# My Claude rules"), "Existing CLAUDE.md content must be preserved");
    assert.ok(claudeMd.includes("codememory:start"));

    // Re-running must not duplicate pointer blocks
    runInit(projectArgs);
    assert.equal(read(projectRoot, "CLAUDE.md").split("codememory:start").length - 1, 1);
    assert.equal(read(projectRoot, "AGENTS.md").split("codememory:start").length - 1, 1);

    // Global scope writes into the (fake) home folder only, and never touches global rule files
    const fakeHome = path.join(tmpRoot, "home");
    const globalSandbox = path.join(tmpRoot, "global-sandbox");
    fs.mkdirSync(globalSandbox, { recursive: true });
    runInit(["--dir", path.join(tmpRoot, "global-notes"), "--clients", "all", "--scope", "global"], {
      cwd: globalSandbox,
      env: { CODEMEMORY_HOME: fakeHome },
    });
    for (const rel of [
      path.join(".agents", "skills", "codememory", "SKILL.md"),
      path.join(".claude", "skills", "codememory", "SKILL.md"),
      path.join(".cursor", "skills", "codememory", "SKILL.md"),
      path.join(".codex", "skills", "codememory", "SKILL.md"),
      path.join(".config", "opencode", "skills", "codememory", "SKILL.md"),
    ]) {
      assert.ok(exists(fakeHome, rel), `Missing global ${rel}`);
    }
    assert.ok(!exists(fakeHome, "CLAUDE.md"));
    assert.ok(!exists(fakeHome, "AGENTS.md"));
    assert.ok(!exists(fakeHome, ".config", "opencode", "AGENTS.md"));
  });

  it("installs the skill for OpenCode-only projects and global alias", () => {
    const ocProject = path.join(tmpRoot, "opencode-project");
    fs.mkdirSync(ocProject, { recursive: true });
    const ocOut = runInit([
      "--dir", path.join(tmpRoot, "opencode-notes"),
      "--clients", "opencode",
      "--scope", "project",
      "--project-root", ocProject,
    ]).toString("utf-8");

    const ocMatch = ocOut.match(/For OpenCode \(opencode\.json\):\r?\n(\{[\s\S]*?\r?\n\})/);
    assert.ok(ocMatch, "Should print opencode.json config snippet");
    const ocConfig = JSON.parse(ocMatch[1]);
    assert.equal(ocConfig.mcp?.codememory?.type, "local");
    assert.equal(ocConfig.mcp?.codememory?.enabled, true);
    assert.ok(Array.isArray(ocConfig.mcp?.codememory?.command));

    assert.ok(exists(ocProject, ".opencode", "skills", "codememory", "SKILL.md"));
    assert.ok(read(ocProject, ".opencode", "skills", "codememory", "SKILL.md").includes("name: codememory"));
    assert.ok(exists(ocProject, "AGENTS.md"));
    assert.ok(read(ocProject, "AGENTS.md").includes("codememory:start"));
    for (const unexpected of [".agents", ".claude", ".cursor"]) {
      assert.ok(!exists(ocProject, unexpected), `Unexpected ${unexpected} for OpenCode-only install`);
    }

    const ocHome = path.join(tmpRoot, "opencode-home");
    const ocSandbox = path.join(tmpRoot, "opencode-sandbox");
    fs.mkdirSync(ocSandbox, { recursive: true });
    runInit(["--dir", path.join(tmpRoot, "opencode-global-notes"), "--clients", "open-code", "--scope", "global"], {
      cwd: ocSandbox,
      env: { CODEMEMORY_HOME: ocHome },
    });
    const globalSkill = path.join(".config", "opencode", "skills", "codememory", "SKILL.md");
    assert.ok(exists(ocHome, globalSkill), `Missing ${globalSkill}`);
    assert.ok(read(ocHome, globalSkill).includes("name: codememory"));
    for (const unexpected of [".claude", ".cursor", ".codex", ".gemini"]) {
      assert.ok(!exists(ocHome, unexpected), `Unexpected ${unexpected} for OpenCode-only global install`);
    }

    const helpOut = runInit(["--help"]).toString("utf-8");
    assert.ok(helpOut.includes("opencode"), "init --help should list opencode");
    assert.ok(helpOut.includes("--global"), "init --help should document --global");
  });

  it("installs the skill for Freebuff and Codebuff alias", () => {
    const fbProject = path.join(tmpRoot, "freebuff-project");
    const fbSandboxHome = path.join(tmpRoot, "freebuff-sandbox-home");
    fs.mkdirSync(fbProject, { recursive: true });
    fs.mkdirSync(fbSandboxHome, { recursive: true });

    const fbOut = runInit(
      [
        "--dir", path.join(tmpRoot, "freebuff-notes"),
        "--clients", "freebuff",
        "--scope", "project",
        "--project-root", fbProject,
      ],
      { cwd: fbProject, env: { CODEMEMORY_HOME: fbSandboxHome } }
    ).toString("utf-8");

    assert.ok(!fbOut.includes("Unknown AI client"), "freebuff must be recognized as a client");
    assert.ok(fbOut.includes("Freebuff:"), "Should report Freebuff install lines");
    assert.ok(exists(fbProject, ".agents", "skills", "codememory", "SKILL.md"));
    assert.ok(read(fbProject, ".agents", "skills", "codememory", "SKILL.md").includes("name: codememory"));
    assert.ok(exists(fbProject, "AGENTS.md"));
    assert.ok(read(fbProject, "AGENTS.md").includes("codememory:start"));

    const fbHome = path.join(tmpRoot, "freebuff-home");
    const fbGlobalProj = path.join(tmpRoot, "freebuff-global-proj");
    fs.mkdirSync(fbHome, { recursive: true });
    fs.mkdirSync(fbGlobalProj, { recursive: true });

    const cbOut = runInit(
      ["--dir", path.join(tmpRoot, "freebuff-global-notes"), "--clients", "codebuff", "--global"],
      { cwd: fbGlobalProj, env: { CODEMEMORY_HOME: fbHome } }
    ).toString("utf-8");

    assert.ok(!cbOut.includes("Unknown AI client"), "codebuff alias must be recognized");
    assert.ok(exists(fbHome, ".agents", "skills", "codememory", "SKILL.md"));
    assert.ok(read(fbHome, ".agents", "skills", "codememory", "SKILL.md").includes("name: codememory"));
    assert.ok(!exists(fbHome, "AGENTS.md"), "Global home must not get AGENTS.md");

    const helpOut = runInit(["--help"]).toString("utf-8");
    assert.ok(helpOut.includes("freebuff"), "init --help should list freebuff");
  });

  it("installs into empty project, preserves existing AGENTS.md, and is idempotent across reruns", () => {
    const fakeHome = path.join(tmpRoot, "idempotent-home");
    const emptyProj = path.join(tmpRoot, "empty-proj");
    fs.mkdirSync(emptyProj, { recursive: true });

    runInit([], { cwd: emptyProj, env: { CODEMEMORY_HOME: fakeHome } });

    assert.ok(exists(emptyProj, "codememory", "codememory.config.json"), "Default notes folder should be created");
    assert.ok(exists(emptyProj, ".agents", "skills", "codememory", "SKILL.md"), "Project skill should be created");
    assert.ok(read(emptyProj, ".agents", "skills", "codememory", "SKILL.md").includes("name: codememory"));
    assert.ok(exists(emptyProj, "AGENTS.md"), "Root AGENTS.md should be created");
    const emptyAgents = read(emptyProj, "AGENTS.md");
    assert.ok(emptyAgents.includes("<!-- codememory:start -->"));
    assert.ok(emptyAgents.includes("<!-- codememory:end -->"));

    // Existing AGENTS.md with user content before and after markers
    const existingProj = path.join(tmpRoot, "existing-agents-proj");
    fs.mkdirSync(existingProj, { recursive: true });
    const agentsPath = path.join(existingProj, "AGENTS.md");
    const initialRules = "# Project Rules\n\nKeep this untouched.\n";
    fs.writeFileSync(agentsPath, initialRules, "utf-8");

    runInit([], { cwd: existingProj, env: { CODEMEMORY_HOME: fakeHome } });
    const afterFirst = read(agentsPath);
    assert.ok(afterFirst.startsWith(initialRules), "Existing AGENTS.md header/rules must stay intact");
    assert.equal(afterFirst.split("<!-- codememory:start -->").length - 1, 1);
    assert.equal(afterFirst.split("<!-- codememory:end -->").length - 1, 1);

    // Re-running twice produces byte-for-byte identical AGENTS.md
    runInit([], { cwd: existingProj, env: { CODEMEMORY_HOME: fakeHome } });
    const afterSecond = read(agentsPath);
    assert.equal(afterSecond, afterFirst, "Re-running init must be idempotent");

    // Replacing an existing marker block preserves surrounding user sections before and after it
    const wrapped = [
      "# Top Rules",
      "",
      "<!-- codememory:start -->",
      "## Old CodeMemory",
      "stale text",
      "<!-- codememory:end -->",
      "",
      "# Footer Rules",
      "Must remain intact.",
      "",
    ].join("\n");
    fs.writeFileSync(agentsPath, wrapped, "utf-8");
    runInit([], { cwd: existingProj, env: { CODEMEMORY_HOME: fakeHome } });
    const afterUpdate = read(agentsPath);
    assert.ok(afterUpdate.includes("# Top Rules\n"), "Content before markers must remain intact");
    assert.ok(afterUpdate.includes("# Footer Rules\nMust remain intact."), "Content after markers must remain intact");
    assert.ok(!afterUpdate.includes("stale text"), "Stale marker body should be replaced");
    assert.equal(afterUpdate.split("<!-- codememory:start -->").length - 1, 1);
  });

  it("supports --global option for user-level .agents/skills while updating project AGENTS.md", () => {
    const fakeHome = path.join(tmpRoot, "global-flag-home");
    const globalProj = path.join(tmpRoot, "global-flag-proj");
    fs.mkdirSync(globalProj, { recursive: true });

    runInit(["--global"], { cwd: globalProj, env: { CODEMEMORY_HOME: fakeHome } });

    assert.ok(exists(fakeHome, ".agents", "skills", "codememory", "SKILL.md"), "Global skill must exist in home .agents/skills");
    assert.ok(!exists(globalProj, ".agents", "skills", "codememory", "SKILL.md"), "Project .agents/skills must not be created with --global");
    assert.ok(!exists(fakeHome, "AGENTS.md"), "Global home must not get AGENTS.md");
    assert.ok(!exists(fakeHome, "CLAUDE.md"), "Global home must not get CLAUDE.md");
    assert.ok(exists(globalProj, "AGENTS.md"), "Project AGENTS.md should still point to project notes");
    assert.ok(read(globalProj, "AGENTS.md").includes(path.join(globalProj, "codememory")));
  });

  it("resolves nearest .git project root from subfolders and never treats .codememory as project root", () => {
    const fakeHome = path.join(tmpRoot, "root-res-home");

    // 1. Subfolder inside a .git repo
    const gitProj = path.join(tmpRoot, "git-proj");
    const deepSub = path.join(gitProj, "src", "deep");
    fs.mkdirSync(path.join(gitProj, ".git"), { recursive: true });
    fs.mkdirSync(deepSub, { recursive: true });

    runInit([], { cwd: deepSub, env: { CODEMEMORY_HOME: fakeHome } });

    assert.ok(exists(gitProj, ".agents", "skills", "codememory", "SKILL.md"), "Skill must install at git root");
    assert.ok(exists(gitProj, "AGENTS.md"), "AGENTS.md must be at git root");
    assert.ok(exists(gitProj, "codememory", "codememory.config.json"), "Default notes must live at git root");
    assert.ok(!exists(deepSub, ".agents"), "Must not install skill inside subfolder");
    assert.ok(!exists(deepSub, "AGENTS.md"), "Must not write AGENTS.md inside subfolder");

    // 2. Inside .codememory inside a .git repo (KedaiKek repro)
    const kedaiProj = path.join(tmpRoot, "kedaikek-proj");
    const kedaiCm = path.join(kedaiProj, ".codememory");
    fs.mkdirSync(path.join(kedaiProj, ".git"), { recursive: true });
    fs.mkdirSync(kedaiCm, { recursive: true });
    fs.writeFileSync(path.join(kedaiProj, "AGENTS.md"), "# KedaiKek Rules\n", "utf-8");

    runInit([], { cwd: kedaiCm, env: { CODEMEMORY_HOME: fakeHome } });

    assert.ok(exists(kedaiCm, "codememory", "codememory.config.json"), "Notes should stay at <root>/.codememory/codememory");
    assert.ok(exists(kedaiProj, ".agents", "skills", "codememory", "SKILL.md"), "Skill must be at project root");
    const kedaiAgents = read(kedaiProj, "AGENTS.md");
    assert.ok(kedaiAgents.includes("# KedaiKek Rules"), "Existing root AGENTS.md rules must be preserved");
    assert.ok(kedaiAgents.includes("<!-- codememory:start -->"), "CodeMemory block must be added to root AGENTS.md");
    assert.ok(kedaiAgents.includes(path.join(kedaiCm, "codememory")));
    assert.ok(!exists(kedaiCm, "AGENTS.md"), "Must never write AGENTS.md inside .codememory");
    assert.ok(!exists(kedaiCm, ".agents"), "Must never write .agents inside .codememory");

    // 3. Inside .codememory without .git
    const noGitProj = path.join(tmpRoot, "nogit-cm-proj");
    const noGitCm = path.join(noGitProj, ".codememory");
    fs.mkdirSync(noGitCm, { recursive: true });

    runInit([], { cwd: noGitCm, env: { CODEMEMORY_HOME: fakeHome } });

    assert.ok(exists(noGitProj, ".agents", "skills", "codememory", "SKILL.md"), "Without .git, parent of .codememory is project root");
    assert.ok(exists(noGitProj, "AGENTS.md"));
    assert.ok(!exists(noGitCm, "AGENTS.md"));
    assert.ok(!exists(noGitCm, ".agents"));
  });

  it("migrates and repairs old misplaced files inside .codememory safely", () => {
    const fakeHome = path.join(tmpRoot, "repair-home");

    // Case A: marker-only .codememory/AGENTS.md + misplaced skill + existing root AGENTS.md
    const repairProj = path.join(tmpRoot, "repair-proj");
    const repairCm = path.join(repairProj, ".codememory");
    const badSkillDir = path.join(repairCm, ".agents", "skills", "codememory");
    fs.mkdirSync(path.join(repairProj, ".git"), { recursive: true });
    fs.mkdirSync(badSkillDir, { recursive: true });
    fs.writeFileSync(path.join(repairProj, "AGENTS.md"), "# Existing Root Rules\n", "utf-8");
    fs.writeFileSync(path.join(badSkillDir, "SKILL.md"), "---\nname: codememory\n---\nold skill\n", "utf-8");
    fs.writeFileSync(
      path.join(repairCm, "AGENTS.md"),
      "<!-- codememory:start -->\n## CodeMemory\n\nold block\n<!-- codememory:end -->\n",
      "utf-8"
    );

    const outA = runInit([], { cwd: repairCm, env: { CODEMEMORY_HOME: fakeHome } }).toString("utf-8");

    assert.ok(!exists(repairCm, "AGENTS.md"), "Marker-only .codememory/AGENTS.md should be removed after migration");
    assert.ok(!exists(repairCm, ".agents"), "Empty .codememory/.agents folder should be cleaned up");
    assert.ok(exists(repairProj, ".agents", "skills", "codememory", "SKILL.md"), "Skill should be at project root");
    const rootAgentsA = read(repairProj, "AGENTS.md");
    assert.ok(rootAgentsA.includes("# Existing Root Rules"), "Root AGENTS.md user rules must survive");
    assert.equal(rootAgentsA.split("<!-- codememory:start -->").length - 1, 1);
    assert.ok(!rootAgentsA.includes("old block"), "Merged block should reflect current install");
    assert.match(outA, /migrat|repair|moved|cleaned/i);

    // Case B: .codememory/AGENTS.md also has custom user content outside CodeMemory markers
    const customProj = path.join(tmpRoot, "repair-custom-proj");
    const customCm = path.join(customProj, ".codememory");
    fs.mkdirSync(path.join(customProj, ".git"), { recursive: true });
    fs.mkdirSync(customCm, { recursive: true });
    fs.writeFileSync(
      path.join(customCm, "AGENTS.md"),
      "# My Custom Subfolder Note\nDo not lose this.\n\n<!-- codememory:start -->\n## CodeMemory\n\nold\n<!-- codememory:end -->\n",
      "utf-8"
    );

    const outB = runInit([], { cwd: customProj, env: { CODEMEMORY_HOME: fakeHome } }).toString("utf-8");

    assert.ok(exists(customCm, "AGENTS.md"), ".codememory/AGENTS.md with custom content must not be deleted");
    const leftover = read(customCm, "AGENTS.md");
    assert.ok(leftover.includes("Do not lose this."), "Custom content in .codememory/AGENTS.md must be preserved");
    assert.ok(!leftover.includes("<!-- codememory:start -->"), "CodeMemory block should be stripped from .codememory/AGENTS.md");
    assert.ok(exists(customProj, "AGENTS.md"), "Root AGENTS.md should receive the CodeMemory block");
    assert.match(outB, /custom|warning|AGENTS\.md/i);
  });

  it("serves MCP tools, auto-numbers entries, and protects existing notes", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_PATH, "--dir", notesDir],
    });
    const client = new Client({ name: "codememory-test-client", version: "1.0.0" }, { capabilities: {} });

    const call = (name, args) => client.callTool({ name, arguments: args });
    const text = (res) => res.content[0].text;

    try {
      await client.connect(transport);

      const instructions = client.getInstructions();
      assert.ok(
        typeof instructions === "string" &&
          instructions.includes("CodeMemory") &&
          instructions.includes("lookup_error") &&
          instructions.includes("approved"),
        "MCP instructions should carry the propose-then-approve workflow"
      );

      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name);
      for (const expected of ["search_memory", "lookup_error", "get_entry", "get_relationships", "get_codemap", "log_entry"]) {
        assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
      }

      // 1. No id -> auto-number 1
      const first = await call("log_entry", {
        type: "bug",
        title: "First fix",
        summary_issue: "Test issue\n  * sub item",
        solution: "Fixed cleanly",
        files_changed: ["src/service/OrderService.java"],
        sql_patch: "SELECT 1;",
        learnings: ["Port note: Viewer runs on http://localhost:8003 cleanly"],
      });
      assert.ok(!first.isError, text(first));
      const note1 = read(notesDir, "issues", "1.md");
      assert.ok(note1.includes("**Type:** Bug"));
      assert.ok(note1.includes("`OrderService.java`"), "Should clean path to basename badge");
      assert.ok(note1.includes("    * sub item"), "Should sanitize 2-space indent to 4 spaces");
      assert.ok(note1.includes("http://localhost:8003 cleanly"), "Should preserve colons inside learnings");
      assert.ok(note1.includes("patches/1_patch.sql"));
      assert.ok(exists(notesDir, "patches", "1_patch.sql"));
      assert.equal(JSON.parse(read(notesDir, "codememory.config.json")).lastAutoId, 1);

      // 2. Next auto-number is 2 (pipes in titles are sanitized for the INDEX table)
      await call("log_entry", {
        type: "feature",
        title: "Second | piped",
        summary_issue: "Goal",
        solution: "Built",
      });
      assert.ok(exists(notesDir, "issues", "2.md"));

      // 3. Real tracker ids are used as-is (leading # stripped)
      await call("log_entry", {
        type: "decision",
        id: "#286705",
        title: "Pick the queue library",
        summary_issue: "Which library?",
        solution: "Chose the simplest one",
      });
      assert.ok(exists(notesDir, "issues", "286705.md"));

      // 4. Auto-numbering continues from the counter, not from the tracker id
      await call("log_entry", { type: "bug", title: "Third", summary_issue: "x", solution: "y" });
      assert.ok(exists(notesDir, "issues", "3.md"));
      assert.ok(!exists(notesDir, "issues", "286706.md"));

      // 5. Existing entries are protected unless overwrite=true
      const clash = await call("log_entry", { type: "bug", id: "2", title: "Clash", summary_issue: "x", solution: "y" });
      assert.equal(clash.isError, true);
      assert.ok(read(notesDir, "issues", "2.md").includes("Second / piped"));
      await call("log_entry", { type: "bug", id: "2", title: "Replaced", summary_issue: "x", solution: "y", overwrite: true });
      assert.ok(read(notesDir, "issues", "2.md").includes("Replaced"));

      // 6. Ids cannot escape the issues folder
      await call("log_entry", { type: "bug", id: "../../evil", title: "Evil", summary_issue: "x", solution: "y" });
      assert.ok(!exists(tmpRoot, "evil.md"));
      assert.ok(exists(notesDir, "issues", "evil.md"));

      // INDEX.md has one row per entry
      const index = read(notesDir, "INDEX.md");
      for (const id of ["1", "2", "3", "286705"]) {
        assert.ok(index.includes(`| \`${id}\` |`), `INDEX missing ${id}`);
      }
      assert.equal(index.split("| `2` |").length - 1, 1, "overwrite must not duplicate the INDEX row");
      assert.ok(index.includes("| Decision |"));

      // Reading it back
      const entry1 = text(await call("get_entry", { id: "1" }));
      assert.ok(entry1.includes("First fix") && entry1.includes("Attached SQL Patch"));
      assert.ok(text(await call("get_entry", { id: "#286705" })).includes("Pick the queue library"));
      assert.ok(text(await call("search_memory", { query: "Fixed cleanly", category: "issues" })).includes("1.md"));
      assert.ok(text(await call("search_memory", { query: "SELECT 1", category: "patches" })).includes("1_patch.sql"));
      assert.ok(text(await call("lookup_error", { error_query: "Stack Traces" })).includes("errors.md"));
      assert.ok(text(await call("get_relationships", {})).includes("System Architecture"));
    } finally {
      await client.close();
    }
  });

  it("builds the Book Reader home, issue tables, nav, and Mermaid blocks", (t) => {
    const py = detectPython();
    if (!py) {
      t.skip("Python 3 interpreter not available in PATH");
      return;
    }

    execFileSync(py, [path.join(notesDir, ".viewer", "sync.py")], { stdio: "pipe" });

    const docs = path.join(notesDir, ".viewer", "docs");
    const home = read(docs, "index.md");
    assert.ok(home.includes("## Logged Entries"));
    assert.ok(home.includes('=== "All (5)"'), "home should list all 5 entries in tabs");
    assert.ok(home.includes('=== "Decision (1)"'));
    assert.ok(home.includes("[1](issues/1.md)"));
    assert.ok(home.indexOf("[1](issues/1.md)") < home.indexOf("[286705](issues/286705.md)"), "ids sorted numerically");

    assert.ok(exists(docs, "issues", "1.md"));
    assert.ok(exists(docs, "issues", "index.md"));
    assert.ok(read(docs, "patches", "index.md").includes("1_patch.sql"));
    assert.ok(exists(docs, "how-to-use.md"));
    assert.ok(read(docs, "issues", "1.md").includes("../patches/1_patch.sql.md"), "patch link points at the book page");

    const mkdocsYml = read(notesDir, ".viewer", "mkdocs.yml");
    assert.ok(mkdocsYml.includes("dev_addr: 127.0.0.1:8000"));
    assert.ok(mkdocsYml.includes("Issues: issues/index.md"));
    assert.ok(!mkdocsYml.includes("INDEX.md"));
    assert.equal(read(notesDir, ".viewer", "port.txt"), "8000");

    // Sample notes: Mermaid fences become <pre class="mermaid">, queries and playbooks get nav entries
    execFileSync(py, [path.join(demoDir, ".viewer", "sync.py")], { stdio: "pipe" });
    const demoDocs = path.join(demoDir, ".viewer", "docs");
    const arch = read(demoDocs, "architecture.md");
    assert.ok(arch.includes('<pre class="mermaid"><code>'));
    assert.ok(!arch.includes("```mermaid"));
    const demoYml = read(demoDir, ".viewer", "mkdocs.yml");
    assert.ok(demoYml.includes("Queries:") && demoYml.includes("Playbooks:") && demoYml.includes("Patches: patches/index.md"));

    // UTF-8 BOM in codememory.config.json (e.g. PowerShell Set-Content -Encoding utf8)
    const bomDir = path.join(tmpRoot, "bom-notes");
    runInit(["--dir", bomDir, "--clients", "none"]);
    fs.writeFileSync(
      path.join(bomDir, "codememory.config.json"),
      "\uFEFF" + JSON.stringify({ name: "bom-test", viewerPort: 8004, lastAutoId: 7 }, null, 2),
      "utf-8"
    );
    execFileSync(py, [path.join(bomDir, ".viewer", "sync.py")], { stdio: "pipe" });
    assert.equal(read(bomDir, ".viewer", "port.txt"), "8004");
    assert.match(read(bomDir, ".viewer", "mkdocs.yml"), /site_name:\s*['"]?bom-test['"]?/);
    runInit(["--dir", bomDir, "--clients", "none"]);
    const bomCfg = JSON.parse(read(bomDir, "codememory.config.json").replace(/^\uFEFF/, ""));
    assert.equal(bomCfg.viewerPort, 8004);
    assert.equal(bomCfg.lastAutoId, 7);
  });

  it("prompts in Git Bash MinTTY and prints a clear notice when non-interactive", () => {
    // 1. Non-interactive notice & npx follow-up hint (all OSes)
    const ciCwd = path.join(tmpRoot, "ci-cwd");
    const ciHome = path.join(tmpRoot, "ci-home");
    fs.mkdirSync(ciCwd, { recursive: true });
    const ciOut = execFileSync(process.execPath, [CLI_PATH, "init"], {
      cwd: ciCwd,
      stdio: "pipe",
      encoding: "utf-8",
      env: { ...process.env, CI: "true", CODEMEMORY_HOME: ciHome },
    });
    assert.ok(ciOut.includes("Non-interactive terminal detected"), "Should explain non-interactive fallback");
    assert.ok(exists(ciCwd, "codememory", "codememory.config.json"));
    assert.equal(JSON.parse(read(ciCwd, "codememory", "codememory.config.json")).viewerPort, 8000);

    const noClientOut = execFileSync(process.execPath, [CLI_PATH, "init", "--clients", "none"], {
      cwd: ciCwd,
      stdio: "pipe",
      encoding: "utf-8",
      env: { ...process.env, CI: "true", CODEMEMORY_HOME: ciHome },
    });
    assert.ok(noClientOut.includes("npx @irfansyafie/codememory@latest init --dir"), "Follow-up hint should use npx");

    // 2. Git Bash MinTTY interactive prompts & EOF safety (Windows)
    if (process.platform === "win32") {
      const minttyCwd = path.join(tmpRoot, "mintty-cwd");
      const minttyHome = path.join(tmpRoot, "mintty-home");
      fs.mkdirSync(minttyCwd, { recursive: true });
      fs.mkdirSync(minttyHome, { recursive: true });

      const minttyEnv = { ...process.env };
      delete minttyEnv.CI;
      minttyEnv.TERM_PROGRAM = "mintty";
      minttyEnv.MSYSTEM = "MINGW64";
      minttyEnv.CODEMEMORY_HOME = minttyHome;

      const interactiveOut = execFileSync(process.execPath, [CLI_PATH, "init"], {
        cwd: minttyCwd,
        input: "my-mem\n8009\ny\n1\n2\n",
        encoding: "utf-8",
        env: minttyEnv,
      });
      assert.ok(interactiveOut.includes("Where should we put CodeMemory?"), "MinTTY should run interactive prompts");
      assert.ok(!interactiveOut.includes("Non-interactive terminal detected"), "MinTTY should not print fallback notice");
      assert.equal(JSON.parse(read(minttyCwd, "my-mem", "codememory.config.json")).viewerPort, 8009);
      assert.ok(exists(minttyCwd, "my-mem", "issues", "1.md"), "Sample notes choice should be applied");
      assert.ok(
        exists(minttyHome, ".agents", "skills", "codememory", "SKILL.md"),
        "Antigravity global skill should be installed from interactive choice"
      );

      // Empty EOF stdin in MinTTY must not hang or abort
      const eofCwd = path.join(tmpRoot, "mintty-eof");
      const eofHome = path.join(tmpRoot, "mintty-eof-home");
      fs.mkdirSync(eofCwd, { recursive: true });
      execFileSync(process.execPath, [CLI_PATH, "init"], {
        cwd: eofCwd,
        input: "",
        encoding: "utf-8",
        env: { ...minttyEnv, CODEMEMORY_HOME: eofHome },
      });
      assert.ok(exists(eofCwd, "codememory", "codememory.config.json"));
      assert.equal(JSON.parse(read(eofCwd, "codememory", "codememory.config.json")).viewerPort, 8000);
    }
  });
});
