import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as rewind from './engine.js';
import { disconnectAgent, getIntegrationStatus, integrateAgent, verifyIntegrations } from './integrations.js';
import { handleMcpRequest } from './mcp.js';
import { listProjects, registerProject, removeProject } from './registry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_HTML_PATH = path.resolve(__dirname, '..', 'ui', 'index.html');

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

function getGitInfo(projectDir) {
  if (!fs.existsSync(path.join(projectDir, '.git'))) {
    return { isRepo: false, branch: null };
  }
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { isRepo: true, branch: branch || 'HEAD' };
  } catch {
    return { isRepo: true, branch: null };
  }
}

function browseDirectory(dirPath) {
  const target = dirPath ? path.resolve(dirPath) : os.homedir();
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error(`Directory not found: ${target}`);
  }
  const parent = path.dirname(target);
  let entries = [];
  try {
    entries = fs
      .readdirSync(target, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => {
        const full = path.join(target, e.name);
        return {
          name: e.name,
          path: full,
          hasGit: fs.existsSync(path.join(full, '.git')),
          hasRewind: fs.existsSync(path.join(full, '.rewind')),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    entries = [];
  }
  return { current: target, parent: parent !== target ? parent : null, entries };
}

function openAppWindow(url) {
  const platform = process.platform;
  try {
    if (platform === 'darwin') {
      const chrome = spawn('open', ['-na', 'Google Chrome', '--args', `--app=${url}`], {
        detached: true,
        stdio: 'ignore',
      });
      chrome.on('error', () => {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      });
      chrome.unref();
    } else if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Non-fatal
  }
}

export function createAppServer({ defaultProject = process.cwd(), registryFile } = {}) {
  const initial = path.resolve(defaultProject);
  if (fs.existsSync(initial) && fs.statSync(initial).isDirectory()) {
    try {
      registerProject(initial, registryFile);
    } catch {
      // ignore
    }
  }

  function resolveProject(rawPath) {
    const target = rawPath ? path.resolve(String(rawPath)) : initial;
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      throw new Error(`Project directory not found: ${target}`);
    }
    return target;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, app: 'rewind', version: '1.1.0', mcp: true });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/browse') {
        sendJson(res, 200, browseDirectory(reqUrl.searchParams.get('dir')));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, { projects: listProjects(registryFile), active: initial });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const entry = registerProject(body.path, registryFile);
        rewind.init(entry.path);
        sendJson(res, 200, { project: entry, projects: listProjects(registryFile) });
        return;
      }

      if (req.method === 'DELETE' && pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const projects = removeProject(body.path, registryFile);
        sendJson(res, 200, { projects });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const project = resolveProject(reqUrl.searchParams.get('project'));
        const status = rewind.status(project);
        const snapshots = rewind.list(project, 200);
        const integrations = getIntegrationStatus(project);
        const projects = listProjects(registryFile);
        const git = getGitInfo(project);
        sendJson(res, 200, {
          project: { path: project, name: path.basename(project) || project, git },
          status,
          snapshots,
          integrations,
          projects,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/save') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const result = rewind.save(project, body.label || 'manual snapshot', {
          agent: body.agent || 'manual',
          force: Boolean(body.force),
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/diff') {
        const project = resolveProject(reqUrl.searchParams.get('project'));
        const id = reqUrl.searchParams.get('id') || 'latest';
        const file = reqUrl.searchParams.get('file') || null;
        const result = rewind.diff(project, id, file);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/restore') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        if (!body.id) return sendJson(res, 400, { error: 'Snapshot id is required.' });
        const result = rewind.restore(project, body.id, {
          file: body.file || null,
          dryRun: Boolean(body.dryRun),
          keepExtra: Boolean(body.keepExtra),
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/prune') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const keep = Number(body.keep) > 0 ? Number(body.keep) : 50;
        const result = rewind.prune(project, keep);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/integrate') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const integrations = integrateAgent(project, body.agent || 'all');
        sendJson(res, 200, { integrations });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/disconnect') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const integrations = disconnectAgent(project, body.agent || 'all');
        sendJson(res, 200, { integrations });
        return;
      }


      if (req.method === 'POST' && pathname === '/api/verify') {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const verification = verifyIntegrations(project);
        const mcpInit = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, project);
        const mcpTools = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, project);
        sendJson(res, 200, {
          ...verification,
          mcpSelfTest: {
            ok: Boolean(mcpInit?.result?.serverInfo?.name === 'rewind' && Array.isArray(mcpTools?.result?.tools)),
            toolCount: mcpTools?.result?.tools?.length || 0,
            tools: (mcpTools?.result?.tools || []).map((t) => t.name),
          },
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Unexpected error' });
    }
  });

  return server;
}

export function startApp({ project = process.cwd(), port = 4310, open = true } = {}) {
  const server = createAppServer({ defaultProject: project });

  const listenOn = (p) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && p !== 0) {
        listenOn(0);
      } else {
        throw err;
      }
    });
    server.listen(p, '127.0.0.1', () => {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}`;
      console.log(`\nrewind local app running at ${url}`);
      console.log(`Active project: ${path.resolve(project)}`);
      console.log('Press Ctrl+C to stop.\n');
      if (open) openAppWindow(url);
    });
  };

  listenOn(port);
  return server;
}
