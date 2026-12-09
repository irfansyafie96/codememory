#!/usr/bin/env node

import fs from "fs";
import path from "path";
import os from "os";
import readline from "readline";
import { stdin as input, stdout as output } from "process";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const command = args[0];

// Home folder used for --scope global (overridable so tests never touch the real one)
const HOME_DIR = process.env.CODEMEMORY_HOME ? path.resolve(process.env.CODEMEMORY_HOME) : os.homedir();
const DEFAULT_PORT = 8000;
const MARK_START = "<!-- codememory:start -->";
const MARK_END = "<!-- codememory:end -->";

// Every client below supports the same SKILL.md "Agent Skills" format.
const CLIENTS = [
  {
    id: "antigravity",
    label: "Antigravity",
    projectSkill: [".agents", "skills", "codememory", "SKILL.md"],
    globalSkill: [".agents", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "block", file: "AGENTS.md" },
  },
  {
    id: "claude",
    label: "Claude Code",
    projectSkill: [".claude", "skills", "codememory", "SKILL.md"],
    globalSkill: [".claude", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "block", file: "CLAUDE.md" },
  },
  {
    id: "cursor",
    label: "Cursor",
    projectSkill: [".cursor", "skills", "codememory", "SKILL.md"],
    globalSkill: [".cursor", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "mdc", file: ".cursor/rules/codememory.mdc" },
  },
  {
    id: "codex",
    label: "OpenAI Codex CLI",
    projectSkill: [".agents", "skills", "codememory", "SKILL.md"],
    globalSkill: [".codex", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "block", file: "AGENTS.md" },
  },
  {
    id: "opencode",
    label: "OpenCode",
    projectSkill: [".opencode", "skills", "codememory", "SKILL.md"],
    globalSkill: [".config", "opencode", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "block", file: "AGENTS.md" },
  },
  {
    id: "freebuff",
    label: "Freebuff",
    projectSkill: [".agents", "skills", "codememory", "SKILL.md"],
    globalSkill: [".agents", "skills", "codememory", "SKILL.md"],
    pointer: { kind: "block", file: "AGENTS.md" },
  },
];

const CLIENT_ALIASES = {
  gemini: "antigravity",
  "claude-code": "claude",
  claudecode: "claude",
  "codex-cli": "codex",
  openai: "codex",
  "open-code": "opencode",
  codebuff: "freebuff",
};

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith("--") ? args[idx + 1] : null;
}

function hasFlag(flag) {
  return args.includes(flag);
}

function copyTemplate(src, dst) {
  if (fs.existsSync(src) && !fs.existsSync(dst)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function writeIfMissing(dst, content) {
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content, "utf-8");
  }
}

function ensureDirWithGitkeep(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).length === 0) {
    fs.writeFileSync(path.join(dir, ".gitkeep"), "", "utf-8");
  }
}

function parsePort(value) {
  const n = Number(value);
  if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n;
  console.log(`⚠️  Invalid port "${value}" (use 1024-65535). Using ${DEFAULT_PORT}.`);
  return DEFAULT_PORT;
}

function parseClients(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw === "none") return [];
  if (raw === "all") return CLIENTS.map((c) => c.id);
  const ids = [];
  for (const token of raw.split(",").map((t) => t.trim()).filter(Boolean)) {
    const id = CLIENT_ALIASES[token] || token;
    if (CLIENTS.some((c) => c.id === id)) {
      if (!ids.includes(id)) ids.push(id);
    } else {
      console.log(`⚠️  Unknown AI client "${token}" (use: ${CLIENTS.map((c) => c.id).join(", ")}). Skipping.`);
    }
  }
  return ids;
}

function stripCodememoryAncestor(dir) {
  const resolved = path.resolve(dir);
  const { root } = path.parse(resolved);
  const rel = resolved.slice(root.length);
  if (!rel) return resolved;
  const segments = rel.split(path.sep).filter(Boolean);
  const cmIdx = segments.findIndex((seg) => seg.toLowerCase() === ".codememory");
  if (cmIdx === -1) return resolved;
  return cmIdx === 0 ? root : path.join(root, ...segments.slice(0, cmIdx));
}

function isInsideCodememory(dir) {
  return stripCodememoryAncestor(dir) !== path.resolve(dir);
}

function resolveProjectRoot(cwd = process.cwd(), explicitRoot = null) {
  if (explicitRoot) return stripCodememoryAncestor(explicitRoot);
  const base = stripCodememoryAncestor(cwd);
  let cur = base;
  while (true) {
    if (fs.existsSync(path.join(cur, ".git"))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return base;
}

function detectClients(projectRoot) {
  const has = (...p) => fs.existsSync(path.join(...p));
  return {
    antigravity:
      has(HOME_DIR, ".gemini") ||
      has(HOME_DIR, ".agents") ||
      has(projectRoot, ".agents") ||
      has(projectRoot, "GEMINI.md"),
    claude: has(projectRoot, ".claude") || has(projectRoot, "CLAUDE.md") || has(HOME_DIR, ".claude"),
    cursor: has(projectRoot, ".cursor"),
    codex: has(projectRoot, "AGENTS.md") || has(HOME_DIR, ".codex"),
    opencode:
      has(projectRoot, ".opencode") ||
      has(projectRoot, "opencode.json") ||
      has(projectRoot, "opencode.jsonc") ||
      has(HOME_DIR, ".config", "opencode"),
    freebuff: has(HOME_DIR, ".agents", "mcp.json") || has(projectRoot, ".agents", "mcp.json"),
  };
}

function pointerBody(notesDir) {
  return [
    `This project keeps its engineering memory in CodeMemory (MCP server \`codememory\`, notes in \`${notesDir}\`).`,
    "",
    "* Before fixing a bug or building a feature, search it (`search_memory`, `lookup_error`).",
    "* After the work is verified, PROPOSE what to log and wait for the user's approval before calling `log_entry`.",
    "* Follow the `codememory` skill for formatting rules.",
  ].join("\n");
}

function upsertBlock(file, body) {
  const block = `${MARK_START}\n## CodeMemory\n\n${body}\n${MARK_END}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, block, "utf-8");
    return;
  }
  const text = fs.readFileSync(file, "utf-8");
  if (text.trim().length === 0) {
    fs.writeFileSync(file, block, "utf-8");
    return;
  }
  const start = text.indexOf(MARK_START);
  const end = text.indexOf(MARK_END);
  if (start !== -1 && end !== -1 && end > start) {
    const after = text.slice(end + MARK_END.length).replace(/^\r?\n/, "");
    fs.writeFileSync(file, text.slice(0, start) + block + after, "utf-8");
  } else {
    const sep = text.endsWith("\n\n") || text.endsWith("\r\n\r\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
    fs.writeFileSync(file, text + sep + block, "utf-8");
  }
}

function repairMisplacedFiles(projectRoot, { scope, notesDir }) {
  const actions = [];
  const warnings = [];
  const cmDir = path.join(projectRoot, ".codememory");
  if (!fs.existsSync(cmDir)) return { actions, warnings };

  // 1. Repair misplaced skill at .codememory/.agents/skills/codememory/SKILL.md
  const oldSkill = path.join(cmDir, ".agents", "skills", "codememory", "SKILL.md");
  if (fs.existsSync(oldSkill)) {
    if (scope === "project") {
      const targetSkill = path.join(projectRoot, ".agents", "skills", "codememory", "SKILL.md");
      if (!fs.existsSync(targetSkill)) {
        fs.mkdirSync(path.dirname(targetSkill), { recursive: true });
        fs.copyFileSync(oldSkill, targetSkill);
      }
      fs.unlinkSync(oldSkill);
      actions.push(`Migrated misplaced skill from ${oldSkill} -> ${targetSkill}`);
    } else {
      fs.unlinkSync(oldSkill);
      actions.push(`Removed misplaced skill ${oldSkill} (replaced by global skill)`);
    }

    for (const dir of [
      path.join(cmDir, ".agents", "skills", "codememory"),
      path.join(cmDir, ".agents", "skills"),
      path.join(cmDir, ".agents"),
    ]) {
      try {
        if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
          fs.rmdirSync(dir);
        }
      } catch {}
    }

    const oldSkillsRoot = path.join(cmDir, ".agents", "skills");
    if (fs.existsSync(oldSkillsRoot) && fs.readdirSync(oldSkillsRoot).length > 0) {
      warnings.push(
        `Warning: Other skills remain in ${oldSkillsRoot} — move them to ${path.join(projectRoot, ".agents", "skills")} so AI agents can discover them.`
      );
    }
  }

  // 2. Repair misplaced rules at .codememory/AGENTS.md
  const oldAgents = path.join(cmDir, "AGENTS.md");
  if (fs.existsSync(oldAgents)) {
    const text = fs.readFileSync(oldAgents, "utf-8");
    const start = text.indexOf(MARK_START);
    const end = text.indexOf(MARK_END);
    if (start !== -1 && end !== -1 && end > start) {
      const rootAgents = path.join(projectRoot, "AGENTS.md");
      if (path.resolve(projectRoot) !== path.resolve(HOME_DIR)) {
        upsertBlock(rootAgents, pointerBody(notesDir));
      }
      const remainder = (text.slice(0, start) + text.slice(end + MARK_END.length)).trim();
      if (remainder.length === 0) {
        fs.unlinkSync(oldAgents);
        actions.push(`Migrated CodeMemory rules from ${oldAgents} -> ${rootAgents} and cleaned up old file`);
      } else {
        fs.writeFileSync(oldAgents, remainder + "\n", "utf-8");
        actions.push(`Migrated CodeMemory block from ${oldAgents} -> ${rootAgents}`);
        warnings.push(
          `Warning: Custom content remains in ${oldAgents} (kept intact). Move it to ${rootAgents} so AI agents load it.`
        );
      }
    } else {
      warnings.push(
        `Warning: Found ${oldAgents} without CodeMemory markers — left untouched (AI agents only load ${path.join(projectRoot, "AGENTS.md")}).`
      );
    }
  }

  return { actions, warnings };
}

function installClients(ids, scope, projectRoot, notesDir) {
  const skillSrc = path.join(ROOT_DIR, "skills", "codememory", "SKILL.md");
  const done = new Set();
  const report = [];
  const writeRules = path.resolve(projectRoot) !== path.resolve(HOME_DIR);
  for (const id of ids) {
    const client = CLIENTS.find((c) => c.id === id);
    if (!client) continue;
    const base = scope === "global" ? HOME_DIR : projectRoot;
    const skillDst = path.join(base, ...(scope === "global" ? client.globalSkill : client.projectSkill));
    if (!done.has(skillDst)) {
      fs.mkdirSync(path.dirname(skillDst), { recursive: true });
      fs.copyFileSync(skillSrc, skillDst);
      done.add(skillDst);
      report.push(`${client.label}: skill -> ${skillDst}`);
    }
    if (writeRules) {
      const pointerDst = path.join(projectRoot, ...client.pointer.file.split("/"));
      if (!done.has(pointerDst)) {
        if (client.pointer.kind === "mdc") {
          fs.mkdirSync(path.dirname(pointerDst), { recursive: true });
          fs.writeFileSync(
            pointerDst,
            `---\ndescription: CodeMemory workflow - consult memory before work, propose what to log after\nalwaysApply: true\n---\n\n${pointerBody(notesDir)}\n`,
            "utf-8"
          );
        } else {
          upsertBlock(pointerDst, pointerBody(notesDir));
        }
        done.add(pointerDst);
        report.push(`${client.label}: rules pointer -> ${pointerDst}`);
      }
    }
  }
  return report;
}

function printInitHelp() {
  console.log(`
Usage: codememory init [options]

  With no --dir the command asks questions interactively.
  With --dir it runs fully non-interactive using only the flags below.

  --dir <path>              Notes folder to create (default: <project-root>/codememory)
  --port <number>           Book Reader port, 1024-65535 (default ${DEFAULT_PORT})
  --examples                Include sample demo notes (default: clean skeleton)
  --clients <list>          antigravity,claude,cursor,codex,opencode,freebuff | all | none (default: antigravity)
  --scope <project|global>  Where to install the skill (default: project)
  --global                  Shorthand for --scope global (installs skill to user ~/.agents/skills)
  --project-root <path>     Project root for skills & AGENTS.md (default: nearest .git ancestor, never .codememory)
`);
}

function buildBatScript() {
  return `@echo off
cd /d "%~dp0\\.viewer"

:: 1. Detect Real Python (bypass Microsoft Store 0KB dummy alias)
set "PY_CMD="

:: Check 'py' launcher
py -c "import sys" >nul 2>&1
if %errorlevel% equ 0 set "PY_CMD=py"

:: Check 'python' (verify it can actually execute code, not the WindowsApps dummy)
if "%PY_CMD%"=="" (
    python -c "import sys" >nul 2>&1
    if %errorlevel% equ 0 set "PY_CMD=python"
)

:: Auto-detect common Python installation paths if PATH is missing
if "%PY_CMD%"=="" (
    for /d %%D in ("%LOCALAPPDATA%\\Python\\pythoncore*") do (
        if exist "%%D\\python.exe" set "PY_CMD=%%D\\python.exe"
    )
)
if "%PY_CMD%"=="" (
    for /d %%D in ("%LOCALAPPDATA%\\Programs\\Python\\Python*") do (
        if exist "%%D\\python.exe" set "PY_CMD=%%D\\python.exe"
    )
)
if "%PY_CMD%"=="" (
    for /d %%D in ("C:\\Python*") do (
        if exist "%%D\\python.exe" set "PY_CMD=%%D\\python.exe"
    )
)

if "%PY_CMD%"=="" (
    echo.
    echo ======================================================================
    echo [CodeMemory Error] Real Python was not found in your PATH.
    echo Windows is executing the dummy Microsoft Store shortcut.
    echo.
    echo HOW TO FIX:
    echo 1. Open Windows Settings -^> Apps -^> Advanced app settings -^> App execution aliases
    echo    Turn OFF "App Installer (python.exe)" and "App Installer (python3.exe)"
    echo 2. Re-open terminal or reinstall Python with "[x] Add python.exe to PATH"
    echo ======================================================================
    echo.
    pause
    exit /b 1
)

:: 2. Check if mkdocs is installed, auto-install via "%PY_CMD% -m pip"
"%PY_CMD%" -m mkdocs --version >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo [CodeMemory] 'mkdocs-material' is not installed.
    echo [CodeMemory] Installing documentation dependencies automatically via "%PY_CMD%" -m pip...
    echo.
    set "PYYAML_FORCE_LIBYAML=0"
    "%PY_CMD%" -m pip uninstall -y pyyaml-pure >nul 2>&1
    "%PY_CMD%" -m pip install mkdocs-material
)

:: 3. Sync notes (also writes port.txt + dev_addr from codememory.config.json) and launch viewer
"%PY_CMD%" sync.py
if %errorlevel% neq 0 (
    echo.
    echo [CodeMemory Error] Sync script failed.
    pause
    exit /b 1
)

set "PORT=${DEFAULT_PORT}"
if exist port.txt set /p PORT=<port.txt
start http://localhost:%PORT%
"%PY_CMD%" -m mkdocs serve
if %errorlevel% neq 0 (
    echo.
    echo ======================================================================
    echo [CodeMemory] Viewer encountered an error and stopped.
    echo ======================================================================
    echo.
    pause
)
`;
}

function buildShScript() {
  return `#!/usr/bin/env bash
cd "$(dirname "$0")/.viewer"

# 1. Detect Real Python (filter out WindowsApps dummy stub)
PYTHON_BIN=""

if command -v py > /dev/null 2>&1 && py -c "import sys" > /dev/null 2>&1; then
  PYTHON_BIN="py"
elif command -v python3 > /dev/null 2>&1 && python3 -c "import sys" > /dev/null 2>&1; then
  PYTHON_BIN="python3"
elif command -v python > /dev/null 2>&1 && python -c "import sys" > /dev/null 2>&1; then
  PYTHON_BIN="python"
else
  # Direct scan in Windows AppData (for Git Bash on Windows)
  for cand in "$LOCALAPPDATA/Python/pythoncore"*/python.exe "$LOCALAPPDATA/Programs/Python/Python"*/python.exe /c/Python*/python.exe; do
    if [ -f "$cand" ]; then
      PYTHON_BIN="$cand"
      break
    fi
  done
fi

if [ -z "$PYTHON_BIN" ]; then
  echo ""
  echo "======================================================================"
  echo "[CodeMemory Error] Real Python was not found in PATH."
  echo "Windows is intercepting with the dummy Microsoft Store shortcut."
  echo ""
  echo "HOW TO FIX:"
  echo "1. In Windows: Settings -> Apps -> Advanced app settings -> App execution aliases"
  echo "   Turn OFF 'python.exe' and 'python3.exe'."
  echo "2. Re-open terminal or reinstall Python with '[x] Add python.exe to PATH'."
  echo "======================================================================"
  echo ""
  read -p "Press Enter to exit..."
  exit 1
fi

# 2. Check and auto-install mkdocs-material (force pure-Python mode)
export PYYAML_FORCE_LIBYAML=0
if ! "$PYTHON_BIN" -m mkdocs --version &> /dev/null; then
  echo "[CodeMemory] 'mkdocs-material' is not installed."
  echo "[CodeMemory] Installing documentation dependencies automatically via pip..."
  "$PYTHON_BIN" -m pip uninstall -y pyyaml-pure > /dev/null 2>&1
  "$PYTHON_BIN" -m pip install mkdocs-material
fi

# 3. Sync notes (also writes port.txt + dev_addr from codememory.config.json) and launch viewer
"$PYTHON_BIN" sync.py
PORT=${DEFAULT_PORT}
if [ -f port.txt ]; then PORT=$(cat port.txt); fi
if command -v xdg-open > /dev/null; then
  xdg-open "http://localhost:$PORT" &
elif command -v open > /dev/null; then
  open "http://localhost:$PORT" &
elif command -v start > /dev/null; then
  start "http://localhost:$PORT" &
fi
"$PYTHON_BIN" -m mkdocs serve
if [ $? -ne 0 ]; then
  echo ""
  echo "[CodeMemory] Viewer encountered an error and stopped."
  read -p "Press Enter to exit..."
fi
`;
}

function scaffoldNotes(targetDir, includeExamples) {
  const tpl = (name) => path.join(ROOT_DIR, "templates", name);

  if (includeExamples) {
    copyTemplate(tpl("issue-example.md"), path.join(targetDir, "issues", "1.md"));
    copyTemplate(tpl("playbook-example.md"), path.join(targetDir, "playbooks", "example-playbook.md"));
    copyTemplate(tpl("patch-example.sql"), path.join(targetDir, "patches", "1_patch.sql"));
    copyTemplate(tpl("query-example.md"), path.join(targetDir, "queries", "example-queries.md"));
    copyTemplate(tpl("architecture.md"), path.join(targetDir, "architecture.md"));
    copyTemplate(tpl("errors.md"), path.join(targetDir, "errors.md"));
    copyTemplate(tpl("gotchas.md"), path.join(targetDir, "gotchas.md"));
    copyTemplate(tpl("INDEX.md"), path.join(targetDir, "INDEX.md"));
  } else {
    ensureDirWithGitkeep(path.join(targetDir, "issues"));
    ensureDirWithGitkeep(path.join(targetDir, "playbooks"));
    writeIfMissing(
      path.join(targetDir, "architecture.md"),
      `# System Architecture & Code Map\n\n<!-- Document high-level topology, Mermaid flowcharts and ER diagrams, service boundaries, screen-to-service-to-table flows, and multi-table sync rules here. -->\n`
    );
    writeIfMissing(
      path.join(targetDir, "gotchas.md"),
      `# Gotchas & Key Decisions\n\n<!-- Record subtle bugs, environment quirks, rules of thumb, and the reasons behind important design choices here. -->\n`
    );
    writeIfMissing(
      path.join(targetDir, "errors.md"),
      `# Common Errors & Stack Traces\n\n<!-- Record recurring error messages, stack traces, root causes, and verified fixes here. -->\n`
    );
    writeIfMissing(
      path.join(targetDir, "INDEX.md"),
      `# Knowledge Base Index\n\n| ID | Title / Summary | Type | Status / Env | Key Files | Date |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n`
    );
  }

  copyTemplate(tpl("README.md"), path.join(targetDir, "README.md"));
}

function isInteractiveTerminal() {
  if (process.stdin.isTTY) return true;
  // Git Bash / MSYS2 / Cygwin (MinTTY) on Windows uses named pipes instead of a
  // Win32 Console, so Node reports stdin.isTTY as undefined even in an interactive shell.
  if (
    process.platform === "win32" &&
    !process.env.CI &&
    (process.env.TERM_PROGRAM === "mintty" || Boolean(process.env.MSYSTEM))
  ) {
    try {
      const stat = fs.fstatSync(0);
      return !stat.isFile() && !stat.isCharacterDevice();
    } catch {
      return false;
    }
  }
  return false;
}

function createPrompter() {
  const rl = readline.createInterface({ input, output });
  const queue = [];
  let waiter = null;
  let closed = false;
  let aborted = false;

  rl.on("line", (line) => {
    if (rl.terminal) rl.setPrompt("");
    if (waiter) {
      const { resolve } = waiter;
      waiter = null;
      resolve(line);
    } else {
      queue.push(line);
    }
  });

  rl.on("SIGINT", () => {
    aborted = true;
    if (waiter) {
      const { reject } = waiter;
      waiter = null;
      reject(Object.assign(new Error("Aborted"), { code: "ABORT_ERR" }));
    }
    rl.close();
  });

  rl.on("close", () => {
    closed = true;
    if (waiter) {
      const { resolve, reject } = waiter;
      waiter = null;
      if (aborted) reject(Object.assign(new Error("Aborted"), { code: "ABORT_ERR" }));
      else resolve("");
    }
  });

  return {
    ask(prompt) {
      if (aborted) return Promise.reject(Object.assign(new Error("Aborted"), { code: "ABORT_ERR" }));
      if (queue.length > 0) {
        output.write(prompt);
        return Promise.resolve(queue.shift());
      }
      if (closed) return Promise.resolve("");
      return new Promise((resolve, reject) => {
        waiter = { resolve, reject };
        if (rl.terminal) {
          rl.setPrompt(prompt);
          rl.prompt();
        } else {
          output.write(prompt);
        }
      });
    },
    close() {
      rl.close();
    },
  };
}

async function runInit() {
  if (hasFlag("--help") || hasFlag("-h")) {
    printInitHelp();
    process.exit(0);
  }

  const dirFlag = getArgValue("--dir");
  const globalFlag = hasFlag("--global");
  const interactive = !dirFlag && isInteractiveTerminal();
  const projectRoot = resolveProjectRoot(process.cwd(), getArgValue("--project-root"));
  const prompter = interactive ? createPrompter() : null;

  console.log("\n=======================================================");
  console.log("   🧠 Welcome to CodeMemory Setup");
  console.log("   AI-Native Engineering Memory & Universal MCP Server");
  console.log("=======================================================\n");

  if (!dirFlag && !interactive) {
    console.log("ℹ️  Non-interactive terminal detected — using defaults (run with --help to see flags).");
  }

  // 1. Notes folder
  let targetDir;
  const defaultNotesBase = isInsideCodememory(process.cwd()) ? process.cwd() : projectRoot;
  if (dirFlag) {
    targetDir = path.resolve(dirFlag);
  } else if (interactive) {
    const currentDir = process.cwd();
    const isHome = path.resolve(defaultNotesBase) === path.resolve(os.homedir());

    console.log(`Current directory: ${currentDir}`);
    if (path.resolve(projectRoot) !== path.resolve(currentDir)) {
      console.log(`Project root:      ${projectRoot}`);
    }
    const folderAnswer = await prompter.ask(
      `\n📁 Where should we put CodeMemory?\n   (Enter a folder name like "notes" or "codememory", or "." for current folder)\n   [default: ./codememory]: `
    );
    const folderChoice = folderAnswer.trim();

    if (!folderChoice) {
      targetDir = path.resolve(defaultNotesBase, "codememory");
    } else if (folderChoice === ".") {
      if (isHome) {
        console.log(`\n⚠️  WARNING: You are in your user home folder (${currentDir}).`);
        const confirmHome = await prompter.ask(
          `   Initializing here will create notes folders directly in your home directory.\n   Are you sure? (y/N): `
        );
        if (confirmHome.trim().toLowerCase() !== "y") {
          console.log(`   Safe choice! Defaulting to dedicated folder: ./codememory`);
          targetDir = path.resolve(defaultNotesBase, "codememory");
        } else {
          targetDir = defaultNotesBase;
        }
      } else {
        targetDir = defaultNotesBase;
      }
    } else {
      targetDir = path.resolve(defaultNotesBase, folderChoice);
    }
  } else {
    targetDir = path.resolve(defaultNotesBase, "codememory");
  }

  if (getArgValue("--type")) {
    console.log("ℹ️  --type is no longer needed (CodeMemory v2 uses one unified layout). Ignoring it.");
  }

  // Existing config (re-running init keeps your port and numbering)
  const cfgPath = path.join(targetDir, "codememory.config.json");
  let prevConfig = {};
  try {
    prevConfig = JSON.parse(fs.readFileSync(cfgPath, "utf-8").replace(/^\uFEFF/, ""));
  } catch {}

  // 2. Book Reader port
  let port = Number.isInteger(prevConfig.viewerPort) ? prevConfig.viewerPort : DEFAULT_PORT;
  const portFlag = getArgValue("--port");
  if (portFlag) {
    port = parsePort(portFlag);
  } else if (interactive) {
    const portAnswer = (await prompter.ask(`\n🌐 Book Reader port [${port}]: `)).trim();
    if (portAnswer) port = parsePort(portAnswer);
  }

  // 3. Sample notes
  let includeExamples = hasFlag("--examples");
  if (interactive && !hasFlag("--examples") && !hasFlag("--no-examples")) {
    const exAnswer = await prompter.ask("\n📦 Include sample demo notes to preview the Book Reader? (y/N): ");
    includeExamples = exAnswer.trim().toLowerCase() === "y";
  }

  // 4. AI client skills (detect, then confirm - never silent)
  let clientIds = [];
  let scope = (getArgValue("--scope") || (globalFlag ? "global" : "")).toLowerCase();
  const clientsFlag = getArgValue("--clients");
  if (clientsFlag !== null) {
    clientIds = parseClients(clientsFlag);
  } else if (interactive) {
    const detected = detectClients(projectRoot);
    console.log("\n🤖 Which AI tools do you use? (detected ones are marked)");
    CLIENTS.forEach((c, i) => console.log(`   [${i + 1}] ${c.label}${detected[c.id] ? "  (detected)" : ""}`));
    const ans = (await prompter.ask("   Numbers separated by commas, Enter = detected ones, 'none' to skip: ")).trim().toLowerCase();
    if (ans === "") {
      clientIds = CLIENTS.filter((c) => detected[c.id]).map((c) => c.id);
    } else {
      const tokens = ans
        .split(",")
        .map((s) => s.trim())
        .map((s) => (/^[1-9]$/.test(s) && CLIENTS[Number(s) - 1] ? CLIENTS[Number(s) - 1].id : s));
      clientIds = parseClients(tokens.join(","));
    }
  } else if (!dirFlag || globalFlag) {
    clientIds = ["antigravity"];
  }
  if (clientIds.length > 0 && !["project", "global"].includes(scope)) {
    scope = "project";
    if (interactive) {
      console.log(`\n📍 Where should the skill be installed?`);
      console.log(`   [1] This project (${projectRoot})  (default)`);
      console.log(`   [2] Globally for me (${HOME_DIR})`);
      const scopeAns = (await prompter.ask("   Choose [1-2]: ")).trim();
      if (scopeAns === "2") scope = "global";
    }
  }

  if (prompter) prompter.close();

  console.log(`\n⚙️  Initializing CodeMemory...`);
  console.log(`📂 Target directory: ${targetDir}\n`);

  fs.mkdirSync(targetDir, { recursive: true });

  // 5. Config
  const config = {
    name: prevConfig.name || path.basename(targetDir),
    version: 2,
    createdAt: prevConfig.createdAt || new Date().toISOString(),
    viewerPort: port,
    lastAutoId: Math.max(Number(prevConfig.lastAutoId) || 0, includeExamples ? 1 : 0),
  };
  fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2), "utf-8");

  // 6. Notes skeleton (clean by default)
  scaffoldNotes(targetDir, includeExamples);

  // 7. Viewer assets & launchers (always refreshed to the latest version)
  const viewerDst = path.join(targetDir, ".viewer");
  fs.mkdirSync(viewerDst, { recursive: true });
  fs.copyFileSync(path.join(ROOT_DIR, "viewer", "mkdocs.base.yml"), path.join(viewerDst, "mkdocs.base.yml"));
  fs.copyFileSync(path.join(ROOT_DIR, "viewer", "sync.py"), path.join(viewerDst, "sync.py"));
  fs.writeFileSync(path.join(targetDir, "open-book.bat"), buildBatScript(), "utf-8");
  try {
    fs.writeFileSync(path.join(targetDir, "open-book.sh"), buildShScript(), { encoding: "utf-8", mode: 0o755 });
  } catch {
    fs.writeFileSync(path.join(targetDir, "open-book.sh"), buildShScript(), "utf-8");
  }

  // 8. Repair legacy misplaced files in .codememory/ & install AI skills
  const repair = repairMisplacedFiles(projectRoot, { scope: scope || "project", notesDir: targetDir });
  const installed = clientIds.length > 0 ? installClients(clientIds, scope, projectRoot, targetDir) : [];

  console.log(`✅ [OK] Successfully initialized CodeMemory!`);
  console.log(`\n=======================================================`);
  console.log(`   🎉 What to do next:`);
  console.log(`=======================================================`);
  console.log(`1. 📖 Browse your notes in the interactive Book Reader (http://localhost:${port}):`);
  console.log(`   - Windows: double click 'open-book.bat' in ${path.basename(targetDir)}`);
  console.log(`   - Mac/Linux: run './open-book.sh' (auto-installs viewer dependencies on first run)`);
  console.log(`\n2. 🤖 Connect your AI assistant (MCP):`);
  console.log(`   - For Cursor / Antigravity / Claude Desktop (mcp_config.json):`);
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          codememory: { command: "npx", args: ["-y", "@irfansyafie/codememory@latest", "--dir", targetDir] },
        },
      },
      null,
      2
    )
  );
  console.log(`\n   - For OpenCode (opencode.json):`);
  console.log(
    JSON.stringify(
      {
        mcp: {
          codememory: {
            type: "local",
            command: ["npx", "-y", "@irfansyafie/codememory@latest", "--dir", targetDir],
            enabled: true,
          },
        },
      },
      null,
      2
    )
  );
  console.log(`\n3. 🧩 AI skill & rules:`);
  if (repair.actions.length > 0 || repair.warnings.length > 0) {
    repair.actions.forEach((line) => console.log(`   - ${line}`));
    repair.warnings.forEach((line) => console.log(`   - ⚠️  ${line}`));
  }
  if (installed.length > 0) {
    installed.forEach((line) => console.log(`   - ${line}`));
  } else {
    console.log(`   - None installed. The MCP server already sends the workflow rules to your AI on connect.`);
    console.log(`   - To also install the skill: npx @irfansyafie/codememory@latest init --dir "${targetDir}" --clients all --global`);
  }
  console.log(`\n4. 💡 How logging works:`);
  console.log(`   After a fix or feature, your AI will PROPOSE what to save and wait for your approval.`);
  console.log(`   Try asking: "Check CodeMemory before I fix this" or "What did we learn from the last issue?"\n`);

  process.exit(0);
}

if (command === "init") {
  runInit().catch((err) => {
    if (err && (err.code === "ABORT_ERR" || err.name === "AbortError")) {
      console.log("\nSetup cancelled.");
      process.exit(0);
    }
    console.error("Initialization failed:", err);
    process.exit(1);
  });
} else {
  // Default or 'start': run MCP Server
  const serverScript = path.join(ROOT_DIR, "src", "index.js");
  const child = spawn(process.execPath, [serverScript, ...args], {
    stdio: "inherit",
  });

  child.on("exit", (code) => {
    process.exit(code || 0);
  });
}
