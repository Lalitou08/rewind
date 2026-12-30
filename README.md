# rewind

**Local time-machine app, CLI, and MCP server for AI coding agents.**

[![CI](https://github.com/nolanhq/rewind/actions/workflows/ci.yml/badge.svg)](https://github.com/nolanhq/rewind/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-D97757.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-4ADE80.svg)](https://nodejs.org)

`rewind` saves deduplicated micro-snapshots inside `.rewind/` without polluting your Git history. Inspect changes on a contribution-style heatmap colored by AI agent, preview line diffs, and restore any single file or the entire workspace in one click — with an automatic safety backup before every restore (even undo can be undone).

Works across **macOS**, **Windows**, and **Linux** with **zero core dependencies**, **zero cloud**, and a built-in **Model Context Protocol (MCP)** server.

## Supported AI Coding Agents (with real MCP + Hooks)

| Agent | Integration Files | MCP Server |
| --- | --- | --- |
| **Claude Code** | `.claude/settings.json` hook, `.claude/skills/rewind/SKILL.md`, `.mcp.json` | Yes (`rewind-mcp`) |
| **Cursor** | `.cursor/rules/rewind.mdc`, `.cursor/mcp.json` | Yes (`rewind-mcp`) |
| **Gemini CLI** | `GEMINI.md`, `.gemini/skills/rewind/SKILL.md`, `.gemini/settings.json` | Yes (`rewind-mcp`) |
| **Codex / ChatGPT** | Managed block in `AGENTS.md` (CLI + `rewind mcp`) | Yes (`rewind mcp`) |

All integrations merge non-destructively (creating `.bak` backups if existing JSON is malformed) and disconnect cleanly without touching your other settings.

## Quick Start

```bash
git clone https://github.com/nolanhq/rewind.git
cd rewind
npm link

# In any project directory
rewind init
rewind ui
```

Full illustrated installation manual (macOS, Windows, Linux): [`docs/rewind-installation-guide.pdf`](docs/rewind-installation-guide.pdf)

## CLI Commands

```bash
rewind ui [--port N] [--no-open]        # Open local visual HUD
rewind init                             # Initialize .rewind/ and update .gitignore
rewind save "before refactor" --agent claude-code
rewind list [--limit N] [--json]        # Inspect snapshot timeline
rewind diff [id] [file] [--json]        # Diff working tree vs snapshot
rewind restore <id> [file] [--dry-run]  # Restore safely (auto-backs up first)
rewind integrate [agent|all]            # Wire up hooks, rules, and local MCP configs
rewind disconnect [agent|all]           # Cleanly remove rewind config from agent(s)
rewind mcp [--project DIR]              # Run zero-cost local MCP server (stdio JSON-RPC 2.0)
rewind verify [--json]                  # Self-test store, connectors, and MCP tools
rewind prune [--keep N]                 # Remove old snapshots and orphaned blobs
rewind status [--json]                  # Store stats and dirty file count
```

## Built-in MCP Tools (`bin/rewind-mcp.js`)

Run `rewind mcp` (or let `rewind integrate` configure it automatically) to expose 5 real tools over `stdio` JSON-RPC 2.0:

- `rewind_status` — Store stats, dirty files, and connected agent status
- `rewind_save` — Save a labeled deduplicated snapshot
- `rewind_list` — List recent snapshots
- `rewind_diff` — Diff current working tree against any snapshot (or single file)
- `rewind_restore` — Restore a file or entire workspace (with automatic safety backup)

## Verify Locally

```bash
npm run check
npm test
node bin/rewind.js verify
```

Includes unit tests, path-traversal security checks, full HTTP REST workflow tests, connector idempotency & disconnect tests, and a live spawned JSON-RPC 2.0 MCP stdio end-to-end test.

## License

MIT © [Nolan (nolanhq)](https://github.com/nolanhq)
