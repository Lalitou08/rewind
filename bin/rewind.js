#!/usr/bin/env node
import * as rewind from '../src/engine.js';
import { disconnectAgent, getIntegrationStatus, integrateAgent, verifyIntegrations } from '../src/integrations.js';
import { handleMcpRequest, startMcpStdioServer } from '../src/mcp.js';
import { startApp } from '../src/server.js';

const COLORS = process.stdout.isTTY
  ? {
      reset: '\x1b[0m',
      bold: '\x1b[1m',
      dim: '\x1b[2m',
      green: '\x1b[32m',
      yellow: '\x1b[33m',
      red: '\x1b[31m',
      cyan: '\x1b[36m',
    }
  : {
      reset: '',
      bold: '',
      dim: '',
      green: '',
      yellow: '',
      red: '',
      cyan: '',
    };

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso) {
  return iso.replace('T', ' ').slice(0, 19) + 'Z';
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--keep-extra') flags.keepExtra = true;
    else if (arg === '--force') flags.force = true;
    else if (arg === '--no-open') flags.noOpen = true;
    else if (arg === '--limit' && args[i + 1]) flags.limit = Number(args[++i]);
    else if (arg === '--keep' && args[i + 1]) flags.keep = Number(args[++i]);
    else if (arg === '--port' && args[i + 1]) flags.port = Number(args[++i]);
    else if (arg === '--agent' && args[i + 1]) flags.agent = args[++i];
    else positional.push(arg);
  }
  return { flags, positional };
}

function printHelp() {
  console.log(`
${COLORS.bold}rewind${COLORS.reset} v0.2.0 — Local time-machine app & CLI for AI coding agents

${COLORS.bold}Usage:${COLORS.reset}
  rewind app [--port N] [--no-open]         Open the visual local desktop app (alias: rewind ui)
  rewind init                               Initialize .rewind/ and update .gitignore
  rewind save [label...] [--agent NAME]     Save a deduplicated snapshot
  rewind list [--limit N] [--json]          Show snapshot timeline
  rewind diff [id] [file] [--json]          Compare working tree against snapshot
  rewind restore <id> [file] [options]      Restore a snapshot or single file (auto-backs up first)
  rewind integrate [agent|all] [--json]     Connect Claude Code, Codex, Cursor, or Gemini CLI (+ MCP)
  rewind disconnect [agent|all] [--json]    Cleanly remove rewind hooks/rules/MCP from agent(s)
  rewind mcp [--project DIR]                Start local zero-cost MCP server (stdio JSON-RPC)
  rewind verify [--json]                    Verify store, agent configs, and live MCP tools
  rewind prune [--keep N] [--json]          Remove old snapshots and garbage-collect blobs
  rewind status [--json]                    Show store statistics
  rewind help                               Show this help message

${COLORS.bold}Agents supported:${COLORS.reset}
  claude-code · codex · cursor · gemini-cli · all
`);
}

function main() {
  const [command = 'help', ...rest] = process.argv.slice(2);
  const { flags, positional } = parseFlags(rest);
  const cwd = process.cwd();

  switch (command) {
    case 'app':
    case 'ui': {
      const port = Number.isFinite(flags.port) && flags.port > 0 ? flags.port : 4310;
      startApp({ project: cwd, port, open: !flags.noOpen });
      break;
    }

    case 'init': {
      const res = rewind.init(cwd);
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          res.created
            ? `${COLORS.green}OK${COLORS.reset} Initialized .rewind/ snapshot store.`
            : `${COLORS.dim}--${COLORS.reset} .rewind/ is already initialized.`
        );
        if (res.gitignoreUpdated) console.log(`${COLORS.green}OK${COLORS.reset} Added .rewind/ to .gitignore.`);
      }
      break;
    }

    case 'save': {
      const label = positional.join(' ') || 'manual snapshot';
      const res = rewind.save(cwd, label, { force: flags.force, agent: flags.agent });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.skipped) {
        console.log(`${COLORS.dim}--${COLORS.reset} No changes since last snapshot (${COLORS.cyan}${res.snapshot.id}${COLORS.reset}).`);
      } else {
        const s = res.snapshot.summary;
        console.log(
          `${COLORS.green}OK${COLORS.reset} Saved ${COLORS.cyan}${res.snapshot.id}${COLORS.reset} [${res.snapshot.agent}] — "${res.snapshot.label}" ` +
            `${COLORS.dim}(+${s.added} ~${s.modified} -${s.deleted}, ${res.snapshot.fileCount} files)${COLORS.reset}`
        );
      }
      break;
    }

    case 'list':
    case 'ls': {
      const limit = Number.isFinite(flags.limit) && flags.limit > 0 ? flags.limit : 20;
      const items = rewind.list(cwd, limit);
      if (flags.json) {
        console.log(JSON.stringify(items, null, 2));
        break;
      }
      if (items.length === 0) {
        console.log(`${COLORS.dim}No snapshots yet. Run "rewind save <label>" or "rewind app".${COLORS.reset}`);
        break;
      }
      console.log(`${COLORS.bold}ID        AGENT        TIMESTAMP             CHANGES        LABEL${COLORS.reset}`);
      for (const item of items) {
        const s = item.summary;
        const changes = `+${s.added} ~${s.modified} -${s.deleted}`.padEnd(14);
        const ag = String(item.agent || 'manual').padEnd(12);
        console.log(
          `${COLORS.cyan}${item.id}${COLORS.reset}  ${ag} ${COLORS.dim}${formatTime(item.timestamp)}${COLORS.reset}  ${changes} ${item.label}`
        );
      }
      break;
    }

    case 'diff': {
      const ref = positional[0] || 'latest';
      const targetFile = positional[1] || null;
      const res = rewind.diff(cwd, ref, targetFile);
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
        break;
      }
      console.log(
        `${COLORS.bold}Diff against ${COLORS.cyan}${res.snapshot.id}${COLORS.reset} ${COLORS.dim}("${res.snapshot.label}")${COLORS.reset}`
      );
      if (res.entries.length === 0) {
        console.log(`${COLORS.green}OK${COLORS.reset} Working tree matches snapshot.`);
        break;
      }
      for (const entry of res.entries) {
        const badge =
          entry.status === 'added'
            ? `${COLORS.green}A${COLORS.reset}`
            : entry.status === 'deleted'
              ? `${COLORS.red}D${COLORS.reset}`
              : `${COLORS.yellow}M${COLORS.reset}`;
        console.log(`\n${badge} ${COLORS.bold}${entry.path}${COLORS.reset}`);
        for (const line of entry.lines) {
          if (line.startsWith('+ ')) console.log(`  ${COLORS.green}${line}${COLORS.reset}`);
          else if (line.startsWith('- ')) console.log(`  ${COLORS.red}${line}${COLORS.reset}`);
          else console.log(`  ${COLORS.dim}${line}${COLORS.reset}`);
        }
      }
      break;
    }

    case 'restore': {
      const ref = positional[0];
      const file = positional[1] || null;
      if (!ref) throw new Error('Usage: rewind restore <id> [file] [--dry-run] [--keep-extra]');
      const res = rewind.restore(cwd, ref, { file, dryRun: flags.dryRun, keepExtra: flags.keepExtra });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
        break;
      }
      if (res.restored.length === 0 && res.deleted.length === 0) {
        console.log(`${COLORS.green}OK${COLORS.reset} Nothing to restore — already matches ${COLORS.cyan}${res.snapshot.id}${COLORS.reset}.`);
        break;
      }
      const verb = res.dryRun ? 'Would restore' : 'Restored';
      console.log(
        `${res.dryRun ? COLORS.yellow + '--' : COLORS.green + 'OK'}${COLORS.reset} ${verb} from ${COLORS.cyan}${res.snapshot.id}${COLORS.reset} ("${res.snapshot.label}"):`
      );
      for (const f of res.restored) console.log(`  <- ${f}`);
      for (const f of res.deleted) console.log(`  x  ${f} ${COLORS.dim}(removed)${COLORS.reset}`);
      if (res.backupId) {
        console.log(
          `${COLORS.dim}Safety backup saved as ${COLORS.cyan}${res.backupId}${COLORS.reset}${COLORS.dim} — run "rewind restore ${res.backupId}" to undo.${COLORS.reset}`
        );
      }
      break;
    }

    case 'integrate': {
      const target = positional[0];
      const result = target ? integrateAgent(cwd, target) : getIntegrationStatus(cwd);
      if (flags.json) {
        console.log(JSON.stringify(result, null, 2));
        break;
      }
      console.log(`${COLORS.bold}AI agent integrations:${COLORS.reset}`);
      for (const a of result) {
        const mark = a.connected ? `${COLORS.green}[connected]${COLORS.reset}` : `${COLORS.dim}[not connected]${COLORS.reset}`;
        console.log(`  ${mark} ${a.name} (${a.id}) — ${COLORS.dim}${a.detail}${COLORS.reset}`);
      }
      break;
    }

    case 'disconnect': {
      const target = positional[0] || 'all';
      const result = disconnectAgent(cwd, target);
      if (flags.json) {
        console.log(JSON.stringify(result, null, 2));
        break;
      }
      console.log(`${COLORS.green}OK${COLORS.reset} Disconnected ${target}.`);
      break;
    }

    case 'mcp': {
      const projIdx = rest.indexOf('--project');
      const project = projIdx !== -1 && rest[projIdx + 1] ? rest[projIdx + 1] : cwd;
      startMcpStdioServer({ project });
      break;
    }

    case 'verify': {
      const verification = verifyIntegrations(cwd);
      const mcpInit = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, cwd);
      const mcpTools = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, cwd);
      const report = {
        ...verification,
        mcpSelfTest: {
          ok: Boolean(mcpInit?.result?.serverInfo?.name === 'rewind' && Array.isArray(mcpTools?.result?.tools)),
          toolCount: mcpTools?.result?.tools?.length || 0,
          tools: (mcpTools?.result?.tools || []).map((t) => t.name),
        },
      };
      if (flags.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`${COLORS.bold}rewind verify${COLORS.reset} — MCP: ${report.mcpSelfTest.ok ? COLORS.green + 'OK' : COLORS.red + 'FAIL'}${COLORS.reset} (${report.mcpSelfTest.toolCount} tools)`);
        for (const c of report.checks) {
          const badge = !c.connected ? `${COLORS.dim}[off]${COLORS.reset}` : (c.ok ? `${COLORS.green}[ok]${COLORS.reset}` : `${COLORS.red}[issue]${COLORS.reset}`);
          console.log(`  ${badge} ${c.name} — MCP:${c.mcpConfigured ? 'yes' : 'no'} CLI:${c.cliDetected ? 'yes' : 'no'}`);
          for (const issue of c.issues) console.log(`      ${COLORS.yellow}! ${issue}${COLORS.reset}`);
        }
      }
      break;
    }

    case 'prune': {
      const keep = Number.isFinite(flags.keep) && flags.keep > 0 ? flags.keep : 50;
      const res = rewind.prune(cwd, keep);
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          `${COLORS.green}OK${COLORS.reset} Pruned ${res.removedSnapshots} snapshot(s), kept ${res.retainedSnapshots}. ` +
            `Freed ${formatBytes(res.freedBytes)} (${res.removedObjects} orphaned object(s)).`
        );
      }
      break;
    }

    case 'status': {
      const res = rewind.status(cwd);
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`${COLORS.bold}rewind status${COLORS.reset}`);
        console.log(`  Snapshots: ${res.snapshotCount}`);
        console.log(`  Objects:   ${res.objectCount} (${formatBytes(res.totalBytes)})`);
        console.log(`  Dirty:     ${res.dirtyCount} file(s) changed`);
        if (res.latest) {
          console.log(`  Latest:    ${COLORS.cyan}${res.latest.id}${COLORS.reset} [${res.latest.agent}] — "${res.latest.label}"`);
        }
      }
      break;
    }

    case 'help':
    case '-h':
    case '--help':
      printHelp();
      break;

    default:
      console.error(`${COLORS.red}Error:${COLORS.reset} Unknown command "${command}". Run "rewind help" for usage.`);
      process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error(`${COLORS.red}Error:${COLORS.reset} ${err.message}`);
  process.exit(1);
}
