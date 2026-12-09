# Installing CodeMemory with an AI Coding Assistant

Follow these instructions step-by-step to install and configure **CodeMemory** (`@irfansyafie/codememory`) for the user's current project. These steps work across **Antigravity**, **Claude Code**, **Cursor**, **OpenAI Codex CLI**, **OpenCode**, and **Freebuff / Codebuff**.

---

## Step 1: Detect the Project Root & Your AI Harness

1. **Resolve the true project root:**
   - Run `git rev-parse --show-toplevel` (or use the workspace root folder if the project is not a Git repository).
   - **Never** treat `.codememory/` or a nested subfolder (`src/`, `packages/`, etc.) as the project root.
2. **Identify which AI harness you are running in** (`--clients` value):
   - Antigravity → `antigravity`
   - Claude Code → `claude`
   - Cursor → `cursor`
   - OpenAI Codex CLI → `codex`
   - OpenCode → `opencode`
   - Freebuff / Codebuff → `freebuff`

---

## Step 2: Ask the User Two Quick Questions (with Defaults)

Before running the installer, ask the user (and accept Enter / defaults if they say "use defaults"):

1. **Notes folder location:**
   - `<project-root>/codememory` *(default — visible folder, easy to open `open-book.bat` / `open-book.sh`)*
   - `<project-root>/.codememory` *(hidden dotfolder — keeps repo root clean)*
   - *(Note: If the user already has an existing CodeMemory notes folder they want to connect, point `--dir` at that existing folder instead of creating a duplicate one.)*
2. **Skill installation scope:**
   - **This project** *(default)* — installs into the project root (e.g., `.agents/skills/codememory/SKILL.md`).
   - **Global** (`--global`) — installs into the user's home skills folder (`C:\Users\<user>\.agents\skills\codememory\SKILL.md` on Windows, `~/.agents/skills/codememory/SKILL.md` on macOS/Linux) while still adding the project rules pointer to `<project-root>/AGENTS.md`.

*(Optional: mention `--port <port>` if port `8000` is already in use, and `--examples` if they want sample demo notes to preview the Book Reader.)*

---

## Step 3: Run the CLI Installer Safely

Run the non-interactive command from `<project-root>`.

> **Path quoting rule:** Always wrap paths in double quotes (`"..."`) and **prefer forward slashes** (e.g., `"D:/Projects/my-app/codememory"` or `"./.codememory"`). Unquoted Windows backslashes in Git Bash (`MINGW64`) get stripped by the shell!

```bash
# Project-scoped skill (default):
npx -y @irfansyafie/codememory@latest init --dir "<notes-path>" --clients <client>

# Or with global skill:
npx -y @irfansyafie/codememory@latest init --dir "<notes-path>" --clients <client> --global
```

What `init` automatically does:
- Creates the notes skeleton + Book Reader launchers (`open-book.bat` / `open-book.sh`) in `<notes-path>`.
- Installs `SKILL.md` at the true project root (or user home folder with `--global`) — never inside `.codememory/`.
- Creates or updates `<project-root>/AGENTS.md` (or `CLAUDE.md` / `.cursor/rules/codememory.mdc`) between `<!-- codememory:start -->` and `<!-- codememory:end -->` without touching existing user rules.
- Auto-repairs legacy misplaced `.codememory/AGENTS.md` or `.codememory/.agents/skills/...` files if present.

---

## Step 4: Configure the MCP Server for Your Harness

Use the **absolute path** to `<notes-path>` for `--dir`. **Always merge** the `codememory` entry into the existing config file—never overwrite other configured MCP servers. *(If the config file lives outside your writable workspace and you cannot edit it directly, show the user the exact JSON/TOML block and file path to paste.)*

> **Important:** Configure **your own** harness's MCP file—do not assume you share another tool's config file (for example, **Freebuff** reads `~/.agents/mcp.json` and `.agents/mcp.json`, **not** Antigravity's `~/.gemini/config/mcp_config.json`).

### Antigravity / Claude Desktop
File: `~/.gemini/config/mcp_config.json` (Antigravity) or Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "codememory": {
      "command": "npx",
      "args": [
        "-y",
        "@irfansyafie/codememory@latest",
        "--dir",
        "<absolute-notes-path>"
      ]
    }
  }
}
```

### Claude Code
Run via CLI (preferred):

```bash
claude mcp add codememory -- npx -y @irfansyafie/codememory@latest --dir "<absolute-notes-path>"
```

Or add `"codememory"` under `"mcpServers"` in `.mcp.json` at the project root using the same JSON structure above.

### Cursor
File: `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "codememory": {
      "command": "npx",
      "args": [
        "-y",
        "@irfansyafie/codememory@latest",
        "--dir",
        "<absolute-notes-path>"
      ]
    }
  }
}
```

### OpenAI Codex CLI
File: `~/.codex/config.toml`:

```toml
[mcp_servers.codememory]
command = "npx"
args = ["-y", "@irfansyafie/codememory@latest", "--dir", "<absolute-notes-path>"]
```

### OpenCode
File: `opencode.json` (project root or `~/.config/opencode/opencode.json`):

```json
{
  "mcp": {
    "codememory": {
      "type": "local",
      "command": [
        "npx",
        "-y",
        "@irfansyafie/codememory@latest",
        "--dir",
        "<absolute-notes-path>"
      ],
      "enabled": true
    }
  }
}
```

### Freebuff / Codebuff
File: `~/.agents/mcp.json` (user/global) or `<project-root>/.agents/mcp.json` (project):

```json
{
  "mcpServers": {
    "codememory": {
      "type": "stdio",
      "command": "npx",
      "args": [
        "-y",
        "@irfansyafie/codememory@latest",
        "--dir",
        "<absolute-notes-path>"
      ],
      "env": {}
    }
  }
}
```

*(On Windows, if direct `"npx"` fails to spawn from the Freebuff/Codebuff desktop app, use `"command": "cmd.exe"` with `"args": ["/c", "npx", "-y", "@irfansyafie/codememory@latest", "--dir", "<absolute-notes-path>"]`. If manually edited `.agents/mcp.json` entries don't load after a restart, add or approve the server directly in Freebuff's MCP settings UI.)*

> **Windows tip:** If a GUI app fails to spawn `"npx"`, replace `"npx"` with `"npx.cmd"` (or `"cmd.exe"` + `"/c", "npx"` for Freebuff).

---

## Step 5: Verify & Hand Off

1. Confirm these exist on disk:
   - `<notes-path>/codememory.config.json`
   - The `codememory` skill (`SKILL.md`) in the expected project-root or global skills folder (and **not** inside `.codememory/.agents/`).
   - `<project-root>/AGENTS.md` (or `CLAUDE.md` / `.cursor/rules/codememory.mdc`) containing the `<!-- codememory:start -->` block with any pre-existing rules intact.
2. Tell the user:
   - Reload/restart their AI client (or MCP servers) if needed so the `codememory` MCP tools appear.
   - How to open the Book Reader (`open-book.bat` on Windows or `./open-book.sh` on macOS/Linux inside `<notes-path>`).
   - They can test it right away by asking: *"Check CodeMemory before I fix this."*
