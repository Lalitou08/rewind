import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MARKER_START = '<!-- rewind:start -->';
const MARKER_END = '<!-- rewind:end -->';

const SKILL_CONTENT = `---
name: rewind
description: Save instant local snapshots before risky edits and roll back any file or entire workspace without touching git history.
---

# Rewind Safety Net

Before making multi-file edits, refactors, or deletions:
1. Run \`rewind save "before <task>" --agent <agent> --json\`
2. If tests fail or edits go wrong, run \`rewind diff latest --json\`
3. Restore cleanly: \`rewind restore <id> [file] --json\` (auto-saves a safety backup first!)
`;

function detectBinary(binName) {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [binName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out ? out.split(/\r?\n/)[0] : null;
  } catch {
    return null;
  }
}

function resolveRewindCommand() {
  return detectBinary('rewind') || 'rewind';
}

function claudeHookCommand() {
  const bin = resolveRewindCommand();
  if (process.platform === 'win32') {
    return `"${bin}" save "auto: before Claude Code turn" --agent claude-code`;
  }
  return `${bin} save "auto: before Claude Code turn" --agent claude-code >/dev/null 2>&1 || true`;
}

function upsertManagedBlock(filePath, blockText) {
  const fullBlock = `${MARKER_START}\n${blockText.trim()}\n${MARKER_END}\n`;
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, fullBlock, 'utf8');
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = content.slice(0, startIdx);
    const after = content.slice(endIdx + MARKER_END.length).replace(/^\r?\n/, '');
    fs.writeFileSync(filePath, `${before}${fullBlock}${after}`, 'utf8');
  } else {
    const sep = content.endsWith('\n') || content.length === 0 ? '\n' : '\n\n';
    fs.writeFileSync(filePath, `${content}${sep}${fullBlock}`, 'utf8');
  }
}

function removeManagedBlock(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return;
  const next = (content.slice(0, startIdx) + content.slice(endIdx + MARKER_END.length)).trim();
  if (!next) {
    fs.unlinkSync(filePath);
  } else {
    fs.writeFileSync(filePath, next + '\n', 'utf8');
  }
}

function hasManagedBlock(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const content = fs.readFileSync(filePath, 'utf8');
  return content.includes(MARKER_START) && content.includes(MARKER_END);
}

function isClaudeConnected(rootDir) {
  const settingsPath = path.join(rootDir, '.claude', 'settings.json');
  if (!fs.existsSync(settingsPath)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const list = raw?.hooks?.UserPromptSubmit;
    if (!Array.isArray(list)) return false;
    return list.some(
      (group) =>
        Array.isArray(group?.hooks) &&
        group.hooks.some((h) => String(h?.command || '').includes('rewind'))
    );
  } catch {
    return false;
  }
}

function safeReadPreview(filePath, maxChars = 1200) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const txt = fs.readFileSync(filePath, 'utf8');
    return txt.length > maxChars ? txt.slice(0, maxChars) + '\n... (truncated)' : txt;
  } catch {
    return null;
  }
}

export const AGENTS = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    tier: 'Primary',
    color: '#D97757',
    binary: 'claude',
    detail: 'Auto hook (.claude/settings.json) + SKILL.md',
    managedFiles: ['.claude/settings.json', '.claude/skills/rewind/SKILL.md'],
  },
  {
    id: 'codex',
    name: 'Codex / ChatGPT',
    tier: 'Primary',
    color: '#4ADE80',
    binary: 'codex',
    detail: 'Managed block in AGENTS.md',
    managedFiles: ['AGENTS.md'],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    tier: 'Ready',
    color: '#60A5FA',
    binary: 'cursor',
    detail: 'Always-on rule (.cursor/rules/rewind.mdc)',
    managedFiles: ['.cursor/rules/rewind.mdc'],
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    tier: 'Ready',
    color: '#FBBF24',
    binary: 'gemini',
    detail: 'GEMINI.md block + SKILL.md',
    managedFiles: ['GEMINI.md', '.gemini/skills/rewind/SKILL.md'],
  },
];

export function getIntegrationStatus(rootDir) {
  return AGENTS.map((agent) => {
    let connected = false;
    const files = [];

    for (const rel of agent.managedFiles) {
      const full = path.join(rootDir, rel);
      if (fs.existsSync(full)) {
        files.push({ path: rel, exists: true, preview: safeReadPreview(full) });
      } else {
        files.push({ path: rel, exists: false, preview: null });
      }
    }

    if (agent.id === 'claude-code') {
      connected = isClaudeConnected(rootDir);
    } else if (agent.id === 'codex') {
      connected = hasManagedBlock(path.join(rootDir, 'AGENTS.md'));
    } else if (agent.id === 'cursor') {
      connected = fs.existsSync(path.join(rootDir, '.cursor', 'rules', 'rewind.mdc'));
    } else if (agent.id === 'gemini-cli') {
      connected = hasManagedBlock(path.join(rootDir, 'GEMINI.md'));
    }

    const cliPath = detectBinary(agent.binary);
    return {
      ...agent,
      connected,
      cliDetected: Boolean(cliPath),
      cliPath,
      files,
    };
  });
}

export function integrateAgent(rootDir, agentId) {
  if (agentId === 'all') {
    for (const a of AGENTS) integrateAgent(rootDir, a.id);
    return getIntegrationStatus(rootDir);
  }

  if (agentId === 'claude-code') {
    const settingsPath = path.join(rootDir, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    let data = {};
    if (fs.existsSync(settingsPath)) {
      try {
        data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      } catch {
        // Backup corrupt file instead of crashing
        fs.copyFileSync(settingsPath, `${settingsPath}.bak`);
        data = {};
      }
    }
    if (!data.hooks || typeof data.hooks !== 'object') data.hooks = {};
    if (!Array.isArray(data.hooks.UserPromptSubmit)) data.hooks.UserPromptSubmit = [];

    // Remove older rewind hook entries before inserting fresh one
    data.hooks.UserPromptSubmit = data.hooks.UserPromptSubmit.filter(
      (group) =>
        !(Array.isArray(group?.hooks) && group.hooks.some((h) => String(h?.command || '').includes('rewind')))
    );
    data.hooks.UserPromptSubmit.push({
      hooks: [{ type: 'command', command: claudeHookCommand() }],
    });

    fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2) + '\n', 'utf8');

    const skillPath = path.join(rootDir, '.claude', 'skills', 'rewind', 'SKILL.md');
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, SKILL_CONTENT, 'utf8');
  } else if (agentId === 'codex') {
    upsertManagedBlock(
      path.join(rootDir, 'AGENTS.md'),
      `## Safety Snapshots (rewind)\n\nBefore editing multiple files or running risky refactors, always execute:\n\`${resolveRewindCommand()} save "before <short task>" --agent codex\`\n\nIf changes break tests or remove working code, inspect \`rewind diff latest\` and roll back with \`rewind restore <id>\`.`
    );
  } else if (agentId === 'cursor') {
    const rulePath = path.join(rootDir, '.cursor', 'rules', 'rewind.mdc');
    fs.mkdirSync(path.dirname(rulePath), { recursive: true });
    const ruleContent = `---
description: Save local rewind snapshots before multi-file refactors or destructive edits
alwaysApply: true
---

Before editing multiple files or running risky changes, run:
\`${resolveRewindCommand()} save "before <short task>" --agent cursor\`

If anything breaks, inspect \`rewind diff latest\` and restore cleanly with \`rewind restore <id>\`.
`;
    fs.writeFileSync(rulePath, ruleContent, 'utf8');
  } else if (agentId === 'gemini-cli') {
    upsertManagedBlock(
      path.join(rootDir, 'GEMINI.md'),
      `## Safety Snapshots (rewind)\n\nBefore editing multiple files or running risky refactors, always execute:\n\`${resolveRewindCommand()} save "before <short task>" --agent gemini-cli\`\n\nIf changes break tests or remove working code, inspect \`rewind diff latest\` and roll back with \`rewind restore <id>\`.`
    );
    const skillPath = path.join(rootDir, '.gemini', 'skills', 'rewind', 'SKILL.md');
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, SKILL_CONTENT, 'utf8');
  } else {
    throw new Error(`Unknown agent "${agentId}". Use: claude-code, codex, cursor, gemini-cli, or all.`);
  }

  return getIntegrationStatus(rootDir);
}

export function disconnectAgent(rootDir, agentId) {
  if (agentId === 'all') {
    for (const a of AGENTS) disconnectAgent(rootDir, a.id);
    return getIntegrationStatus(rootDir);
  }

  if (agentId === 'claude-code') {
    const settingsPath = path.join(rootDir, '.claude', 'settings.json');
    if (fs.existsSync(settingsPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        if (Array.isArray(data?.hooks?.UserPromptSubmit)) {
          data.hooks.UserPromptSubmit = data.hooks.UserPromptSubmit.filter(
            (group) =>
              !(Array.isArray(group?.hooks) && group.hooks.some((h) => String(h?.command || '').includes('rewind')))
          );
          if (data.hooks.UserPromptSubmit.length === 0) delete data.hooks.UserPromptSubmit;
          if (Object.keys(data.hooks).length === 0) delete data.hooks;
          fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
        }
      } catch {
        // leave unreadable file untouched
      }
    }
    const skillPath = path.join(rootDir, '.claude', 'skills', 'rewind', 'SKILL.md');
    if (fs.existsSync(skillPath)) fs.unlinkSync(skillPath);
  } else if (agentId === 'codex') {
    removeManagedBlock(path.join(rootDir, 'AGENTS.md'));
  } else if (agentId === 'cursor') {
    const rulePath = path.join(rootDir, '.cursor', 'rules', 'rewind.mdc');
    if (fs.existsSync(rulePath)) fs.unlinkSync(rulePath);
  } else if (agentId === 'gemini-cli') {
    removeManagedBlock(path.join(rootDir, 'GEMINI.md'));
    const skillPath = path.join(rootDir, '.gemini', 'skills', 'rewind', 'SKILL.md');
    if (fs.existsSync(skillPath)) fs.unlinkSync(skillPath);
  } else {
    throw new Error(`Unknown agent "${agentId}".`);
  }

  return getIntegrationStatus(rootDir);
}
