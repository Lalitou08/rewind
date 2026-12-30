---
name: rewind
description: Save instant local micro-snapshots before risky multi-file edits and restore any single file or whole workspace cleanly without touching git history.
---

# Rewind Skill

1. Before multi-file edits, save a snapshot:
   ```bash
   rewind save "before <task>" --agent claude-code --json
   ```
2. If tests fail or edits break code, inspect what changed:
   ```bash
   rewind diff latest --json
   ```
3. Restore cleanly (auto-saves a safety backup first):
   ```bash
   rewind restore <id> [file] --json
   ```
