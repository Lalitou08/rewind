import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REWIND_MCP_BIN = path.resolve(__dirname, '..', 'bin', 'rewind-mcp.js');

const MARKER_START = '<!-- rewind:start -->';
const MARKER_END = '<!-- rewind:end -->';

const SKILL_CONTENT = `---
name: rewind
description: Save instant local snapshots before risky edits and roll back any file or entire workspace without touching git history.
---

# Rewind Safety Net

Prefer the built-in MCP tools when available:
- \`rewind_save\` — snapshot before multi-file edits or refactors
- \`rewind_diff\` — compare workspace against latest or any snapshot
- \`rewind_restore\` — roll back one file or the entire workspace (auto-backs up first!)
- \`rewind_status\` / \`rewind_list\` — inspect store and history

CLI fallback:
1. \`rewind save "before <task>" --agent <agent> --json\`
2. \`rewind diff latest --json\`
3. \`rewind restore <id> [file] --json\`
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

function buildMcpEntry(rootDir) {
  return {
    command: 'node',
    args: [REWIND_MCP_BIN, '--project', path.resolve(rootDir)],
  };
}

function upsertMcpJson(filePath, rootDir) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let data = {};
  if (fs.existsSync(filePath)) {
    try {
      data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      fs.copyFileSync(filePath, `${filePath}.bak`);
      data = {};
    }
  }
  if (!data.mcpServers || typeof data.mcpServers !== 'object') data.mcpServers = {};
  data.mcpServers.rewind = buildMcpEntry(rootDir);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function removeMcpJson(filePath) {
  if (!fs.existsSync(filePath)) return;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (data?.mcpServers && 'rewind' in data.mcpServers) {
      delete data.mcpServers.rewind;
      if (Object.keys(data.mcpServers).length === 0) delete data.mcpServers;
      if (Object.keys(data).length === 0) {
        fs.unlinkSync(filePath);
      } else {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
      }
    }
  } catch {
    // leave unreadable file untouched
  }
}

function hasMcpEntry(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const entry = data?.mcpServers?.rewind;
    return Boolean(entry && typeof entry === 'object' && entry.command);
  } catch {
    return false;
  }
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
    tier: 'MCP + Hook',
    color: '#D97757',
    binary: 'claude',
    detail: 'Auto hook + SKILL.md + live MCP server (.mcp.json)',
    managedFiles: ['.claude/settings.json', '.claude/skills/rewind/SKILL.md', '.mcp.json'],
    mcpFile: '.mcp.json',
  },
  {
    id: 'codex',
    name: 'Codex / ChatGPT',
    tier: 'CLI + MCP',
    color: '#4ADE80',
    binary: 'codex',
    detail: 'Managed block in AGENTS.md (CLI + rewind mcp)',
    managedFiles: ['AGENTS.md'],
    mcpFile: null,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    tier: 'MCP + Rule',
    color: '#60A5FA',
    binary: 'cursor',
    detail: 'Always-on rule + live MCP server (.cursor/mcp.json)',
    managedFiles: ['.cursor/rules/rewind.mdc', '.cursor/mcp.json'],
    mcpFile: '.cursor/mcp.json',
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    tier: 'MCP + Skill',
    color: '#FBBF24',
    binary: 'gemini',
    detail: 'GEMINI.md + SKILL.md + MCP (.gemini/settings.json)',
    managedFiles: ['GEMINI.md', '.gemini/skills/rewind/SKILL.md', '.gemini/settings.json'],
    mcpFile: '.gemini/settings.json',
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

    const mcpConfigured = agent.mcpFile ? hasMcpEntry(path.join(rootDir, agent.mcpFile)) : connected;
    const cliPath = detectBinary(agent.binary);
    return {
      ...agent,
      connected,
      mcpConfigured,
      mcpServerBin: REWIND_MCP_BIN,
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
        fs.copyFileSync(settingsPath, `${settingsPath}.bak`);
        data = {};
      }
    }
    if (!data.hooks || typeof data.hooks !== 'object') data.hooks = {};
    if (!Array.isArray(data.hooks.UserPromptSubmit)) data.hooks.UserPromptSubmit = [];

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

    upsertMcpJson(path.join(rootDir, '.mcp.json'), rootDir);
  } else if (agentId === 'codex') {
    upsertManagedBlock(
      path.join(rootDir, 'AGENTS.md'),
      `## Safety Snapshots (rewind)\n\nBefore editing multiple files or running risky refactors, always execute:\n\`${resolveRewindCommand()} save "before <short task>" --agent codex\`\n\nMCP server command (optional): \`node "${REWIND_MCP_BIN}" --project "${path.resolve(rootDir)}"\`\n\nIf changes break tests or remove working code, inspect \`rewind diff latest\` and roll back with \`rewind restore <id>\`.`
    );
  } else if (agentId === 'cursor') {
    const rulePath = path.join(rootDir, '.cursor', 'rules', 'rewind.mdc');
    fs.mkdirSync(path.dirname(rulePath), { recursive: true });
    const ruleContent = `---
description: Save local rewind snapshots before multi-file refactors or destructive edits
alwaysApply: true
---

Before editing multiple files or running risky changes, use the \`rewind_save\` MCP tool or run:
\`${resolveRewindCommand()} save "before <short task>" --agent cursor\`

If anything breaks, call \`rewind_diff\` and restore cleanly with \`rewind_restore\`.
`;
    fs.writeFileSync(rulePath, ruleContent, 'utf8');
    upsertMcpJson(path.join(rootDir, '.cursor', 'mcp.json'), rootDir);
  } else if (agentId === 'gemini-cli') {
    upsertManagedBlock(
      path.join(rootDir, 'GEMINI.md'),
      `## Safety Snapshots (rewind)\n\nBefore editing multiple files or running risky refactors, call the \`rewind_save\` MCP tool or run:\n\`${resolveRewindCommand()} save "before <short task>" --agent gemini-cli\`\n\nIf changes break tests or remove working code, inspect \`rewind_diff\` / \`rewind diff latest\` and roll back with \`rewind_restore\`.`
    );
    const skillPath = path.join(rootDir, '.gemini', 'skills', 'rewind', 'SKILL.md');
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, SKILL_CONTENT, 'utf8');
    upsertMcpJson(path.join(rootDir, '.gemini', 'settings.json'), rootDir);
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
    removeMcpJson(path.join(rootDir, '.mcp.json'));
  } else if (agentId === 'codex') {
    removeManagedBlock(path.join(rootDir, 'AGENTS.md'));
  } else if (agentId === 'cursor') {
    const rulePath = path.join(rootDir, '.cursor', 'rules', 'rewind.mdc');
    if (fs.existsSync(rulePath)) fs.unlinkSync(rulePath);
    removeMcpJson(path.join(rootDir, '.cursor', 'mcp.json'));
  } else if (agentId === 'gemini-cli') {
    removeManagedBlock(path.join(rootDir, 'GEMINI.md'));
    const skillPath = path.join(rootDir, '.gemini', 'skills', 'rewind', 'SKILL.md');
    if (fs.existsSync(skillPath)) fs.unlinkSync(skillPath);
    removeMcpJson(path.join(rootDir, '.gemini', 'settings.json'));
  } else {
    throw new Error(`Unknown agent "${agentId}".`);
  }

  return getIntegrationStatus(rootDir);
}

export function verifyIntegrations(rootDir) {
  const mcpBinExists = fs.existsSync(REWIND_MCP_BIN);
  const statuses = getIntegrationStatus(rootDir);
  const checks = statuses.map((s) => {
    const issues = [];
    if (s.connected) {
      if (s.mcpFile && !s.mcpConfigured) {
        issues.push(`Missing MCP server entry in ${s.mcpFile}`);
      }
      for (const f of s.files) {
        if (!f.exists) {
          issues.push(`Missing file: ${f.path}`);
        } else if (f.path.endsWith('.json')) {
          try {
            JSON.parse(fs.readFileSync(path.join(rootDir, f.path), 'utf8'));
          } catch {
            issues.push(`Invalid JSON in ${f.path}`);
          }
        }
      }
    }
    return {
      id: s.id,
      name: s.name,
      connected: s.connected,
      mcpConfigured: s.mcpConfigured,
      cliDetected: s.cliDetected,
      ok: s.connected && issues.length === 0 && mcpBinExists,
      issues,
    };
  });
  return {
    ok: mcpBinExists && checks.every((c) => !c.connected || c.ok),
    mcpBinExists,
    mcpBinPath: REWIND_MCP_BIN,
    connectedCount: checks.filter((c) => c.connected).length,
    checks,
  };
}
