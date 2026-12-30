# rewind v0.2.0

**Local desktop-feel time-machine app & CLI for AI coding agents.**

Every square on the GitHub-style timeline is a saved snapshot. When **Claude Code**, **Codex / ChatGPT**, **Cursor**, or **Gemini CLI** breaks your project, open **`rewind`**, click any snapshot square, preview the exact line diff, and **rewind in one click** — with zero git history pollution and an automatic safety backup so you can even undo an undo.

- **Works everywhere:** macOS, Windows, and Linux (one-click launchers + optional Electron `.dmg` / `.exe` / `.AppImage` wrapper).
- **100% local & offline-first:** Binds strictly to `127.0.0.1`, stores deduplicated SHA-256 blobs inside `.rewind/` (auto-ignored by `.gitignore`).
- **Zero core runtime dependencies:** Pure Node.js 18+ built-ins.
- **4 top AI coding agents built-in:** Claude Code, Codex / ChatGPT, Cursor, and Gemini CLI.

## Quickstart

### Option A — One-click launcher (no install needed)
- **macOS:** double-click `installers/Launch-Rewind.command`
- **Windows:** double-click `installers/Launch-Rewind.bat`
- **Linux:** run `./installers/launch-rewind.sh` (or install `installers/rewind.desktop`)

### Option B — CLI (`rewind`)
```bash
npm link
cd /path/to/your-project
rewind app              # opens the visual desktop dashboard
rewind integrate all    # connects Claude Code, Codex, Cursor, and Gemini CLI
```

### Option C — Native desktop installer (optional Electron wrapper)
```bash
cd desktop
npm install
npm start               # native window
npm run build:mac       # .dmg
npm run build:win       # .exe
npm run build:linux     # .AppImage
```

## CLI Commands

| Command | Description |
| --- | --- |
| `rewind app [--port N]` | Open the local visual dashboard (alias: `rewind ui`) |
| `rewind init` | Initialize `.rewind/` and add it to `.gitignore` |
| `rewind save [label...] [--agent NAME]` | Save a deduplicated snapshot |
| `rewind list [--limit N] [--json]` | List snapshot timeline with agent tags |
| `rewind diff [id] [file] [--json]` | Preview line-by-line changes vs snapshot |
| `rewind restore <id> [file] [--dry-run]` | Roll back a single file or entire project (auto-backs up first) |
| `rewind integrate [claude-code\|codex\|cursor\|gemini-cli\|all]` | Safely connect AI coding agents |
| `rewind prune [--keep N]` | Delete old snapshots and garbage-collect unused blobs |
| `rewind status` | Show snapshot count, unique objects, disk usage, and dirty files |

## Security & Reliability

- Strictly binds local HTTP UI to `127.0.0.1` (never exposed to the network).
- Skips symlinks when scanning and rejects path-traversal (`../`) paths during restore.
- Validates SHA-256 object hashes before reading blobs.
- Every restore writes an automatic safety backup first so you can undo any rewind.
- Non-destructive agent integration: safely merges into existing `.claude/settings.json` and uses managed comment blocks inside `AGENTS.md` / `GEMINI.md`.

## Testing

```bash
npm run check
npm test
```

## License

[MIT](LICENSE) — unofficial open-source project, not affiliated with Anthropic, OpenAI, Cursor, or Google.
