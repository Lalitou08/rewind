import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as rewind from '../src/engine.js';
import { disconnectAgent, getIntegrationStatus, integrateAgent } from '../src/integrations.js';
import { listProjects, registerProject, removeProject } from '../src/registry.js';
import { createAppServer } from '../src/server.js';

function makeTempDir(prefix = 'rewind-app-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('engine: init, agent-tagged save, deduplication, and dirty count', () => {
  const root = makeTempDir();
  try {
    const r = rewind.init(root);
    assert.equal(r.created, true);
    assert.equal(r.gitignoreUpdated, true);

    write(root, 'src/index.js', 'console.log("v1");\n');
    const s1 = rewind.save(root, 'baseline', { agent: 'claude' });
    assert.equal(s1.snapshot.agent, 'claude-code');
    assert.equal(rewind.status(root).dirtyCount, 0);

    const dup = rewind.save(root, 'dup', { agent: 'codex' });
    assert.equal(dup.skipped, true);

    write(root, 'src/index.js', 'console.log("v2");\n');
    assert.equal(rewind.status(root).dirtyCount, 1);

    const s2 = rewind.save(root, 'codex edit', { agent: 'chatgpt' });
    assert.equal(s2.snapshot.agent, 'codex');
    assert.equal(rewind.status(root).objectCount, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engine: diff, dry-run, single-file restore, full restore, and undo-of-undo', () => {
  const root = makeTempDir();
  try {
    write(root, 'a.js', 'a1\n');
    write(root, 'b.js', 'b1\n');
    const { snapshot: s1 } = rewind.save(root, 'safe', { agent: 'claude-code' });

    write(root, 'a.js', 'a-broken\n');
    write(root, 'b.js', 'b-broken\n');
    write(root, 'temp/junk.js', 'junk\n');

    const d = rewind.diff(root, s1.id);
    assert.equal(d.entries.length, 3);

    const dry = rewind.restore(root, s1.id, { dryRun: true });
    assert.deepEqual(dry.restored, ['a.js', 'b.js']);
    assert.deepEqual(dry.deleted, ['temp/junk.js']);

    rewind.restore(root, s1.id, { file: 'a.js' });
    assert.equal(read(root, 'a.js'), 'a1\n');
    assert.equal(read(root, 'b.js'), 'b-broken\n');

    const full = rewind.restore(root, s1.id);
    assert.equal(read(root, 'b.js'), 'b1\n');
    assert.equal(fs.existsSync(path.join(root, 'temp/junk.js')), false);
    assert.ok(full.backupId);

    rewind.restore(root, full.backupId);
    assert.equal(read(root, 'b.js'), 'b-broken\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: restore rejects path traversal outside project root', () => {
  const root = makeTempDir();
  try {
    write(root, 'ok.txt', 'hello');
    const { snapshot } = rewind.save(root, 'init');
    assert.throws(() => {
      rewind.restore(root, snapshot.id, { file: '../outside.txt' });
    }, /Unsafe path/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('integrations: connect, preview, idempotency, and clean disconnect across all 4 agents', () => {
  const root = makeTempDir();
  try {
    write(root, '.claude/settings.json', JSON.stringify({ theme: 'dark', hooks: {} }, null, 2));
    write(root, 'AGENTS.md', '# Custom Rules\nAlways test.\n');

    const first = integrateAgent(root, 'all');
    assert.equal(first.every((a) => a.connected), true);
    assert.ok(first[0].files.some((f) => f.exists && f.preview));

    // Re-sync is idempotent
    integrateAgent(root, 'all');
    const claudeCfg = JSON.parse(read(root, '.claude/settings.json'));
    assert.equal(claudeCfg.theme, 'dark');
    assert.equal(claudeCfg.hooks.UserPromptSubmit.length, 1);

    // Disconnect removes only rewind entries, keeping user config intact
    const after = disconnectAgent(root, 'all');
    assert.equal(after.every((a) => !a.connected), true);
    const claudeAfter = JSON.parse(read(root, '.claude/settings.json'));
    assert.equal(claudeAfter.theme, 'dark');
    assert.match(read(root, 'AGENTS.md'), /Custom Rules/);
    assert.equal(fs.existsSync(path.join(root, '.cursor/rules/rewind.mdc')), false);
    assert.equal(getIntegrationStatus(root).filter((a) => a.connected).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('http server: serves HUD, folder browser, connectors, and full REST workflow', async () => {
  const root = makeTempDir('rewind-http-');
  const regDir = makeTempDir('rewind-reg-');
  const regFile = path.join(regDir, 'projects.json');
  write(root, 'app.js', 'const ok = true;\n');
  fs.mkdirSync(path.join(root, 'subdir'));

  const server = createAppServer({ defaultProject: root, registryFile: regFile });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /Snapshot Timeline/);
    assert.match(html, /AI Coding Agent Connectors/);

    const browse = await (await fetch(`${base}/api/browse?dir=${encodeURIComponent(root)}`)).json();
    assert.equal(browse.entries.length, 1);
    assert.equal(browse.entries[0].name, 'subdir');

    const saved = await (
      await fetch(`${base}/api/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: root, label: 'before edit', agent: 'claude-code' }),
      })
    ).json();
    const snapId = saved.snapshot.id;
    write(root, 'app.js', 'const ok = false;\n');

    const restored = await (
      await fetch(`${base}/api/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: root, id: snapId }),
      })
    ).json();
    assert.equal(read(root, 'app.js'), 'const ok = true;\n');
    assert.ok(restored.backupId);

    const conn = await (
      await fetch(`${base}/api/integrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: root, agent: 'all' }),
      })
    ).json();
    assert.equal(conn.integrations.filter((a) => a.connected).length, 4);

    const disc = await (
      await fetch(`${base}/api/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: root, agent: 'cursor' }),
      })
    ).json();
    assert.equal(disc.integrations.filter((a) => a.connected).length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(regDir, { recursive: true, force: true });
  }
});

import { spawn } from 'node:child_process';
import { verifyIntegrations } from '../src/integrations.js';

test('mcp stdio server: real JSON-RPC initialize, tools/list, save, status, diff, and restore', async () => {
  const dir = makeTempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'export const v = 1;\n', 'utf8');

  const mcpBin = path.resolve('bin/rewind-mcp.js');
  const child = spawn(process.execPath, [mcpBin, '--project', dir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const responses = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
  const waitFor = async (id) => {
    for (let i = 0; i < 60; i += 1) {
      const found = responses.find((r) => r.id === id);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error(`Timed out waiting for MCP response id=${id}`);
  };

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
    const initRes = await waitFor(1);
    assert.equal(initRes.result.serverInfo.name, 'rewind');

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listRes = await waitFor(2);
    const names = listRes.result.tools.map((t) => t.name);
    assert.ok(names.includes('rewind_save'));
    assert.ok(names.includes('rewind_restore'));
    assert.ok(names.includes('rewind_diff'));

    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'rewind_save', arguments: { label: 'mcp initial', agent: 'claude-code' } } });
    const saveRes = await waitFor(3);
    const saved = JSON.parse(saveRes.result.content[0].text);
    assert.equal(saved.skipped, false);
    const snapId = saved.snapshot.id;

    // Modify file and diff via MCP
    fs.writeFileSync(path.join(dir, 'app.js'), 'export const v = 999;\n', 'utf8');
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'rewind_diff', arguments: { id: snapId } } });
    const diffRes = await waitFor(4);
    const diffData = JSON.parse(diffRes.result.content[0].text);
    assert.equal(diffData.entries.length, 1);
    assert.equal(diffData.entries[0].path, 'app.js');

    // Restore via MCP
    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'rewind_restore', arguments: { id: snapId } } });
    await waitFor(5);
    assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'export const v = 1;\n');
  } finally {
    child.kill();
  }
});

test('integrations: wires up real MCP json configs and passes verifyIntegrations', () => {
  const dir = makeTempDir();
  integrateAgent(dir, 'all');
  assert.ok(fs.existsSync(path.join(dir, '.mcp.json')));
  assert.ok(fs.existsSync(path.join(dir, '.cursor', 'mcp.json')));
  assert.ok(fs.existsSync(path.join(dir, '.gemini', 'settings.json')));

  const report = verifyIntegrations(dir);
  assert.equal(report.ok, true);
  assert.equal(report.connectedCount, 4);

  disconnectAgent(dir, 'all');
  assert.equal(fs.existsSync(path.join(dir, '.mcp.json')), false);
  assert.equal(fs.existsSync(path.join(dir, '.cursor', 'mcp.json')), false);
  assert.equal(fs.existsSync(path.join(dir, '.gemini', 'settings.json')), false);
});
