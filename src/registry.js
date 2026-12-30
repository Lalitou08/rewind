import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REGISTRY_DIR = path.join(os.homedir(), '.rewind-app');
const REGISTRY_FILE = path.join(REGISTRY_DIR, 'projects.json');

function readRawRegistry(registryFile = REGISTRY_FILE) {
  if (!fs.existsSync(registryFile)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeRawRegistry(projects, registryFile = REGISTRY_FILE) {
  fs.mkdirSync(path.dirname(registryFile), { recursive: true });
  const tmp = `${registryFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(projects, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, registryFile);
}

export function listProjects(registryFile = REGISTRY_FILE) {
  return readRawRegistry(registryFile).filter((p) => p && typeof p.path === 'string' && fs.existsSync(p.path));
}

export function registerProject(projectPath, registryFile = REGISTRY_FILE) {
  const resolved = path.resolve(projectPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Directory not found: ${resolved}`);
  }
  const projects = readRawRegistry(registryFile);
  const existing = projects.find((p) => path.resolve(p.path) === resolved);
  const entry = {
    path: resolved,
    name: path.basename(resolved) || resolved,
    lastOpenedAt: new Date().toISOString(),
  };
  const next = existing
    ? [entry, ...projects.filter((p) => path.resolve(p.path) !== resolved)]
    : [entry, ...projects];
  writeRawRegistry(next.slice(0, 30), registryFile);
  return entry;
}

export function removeProject(projectPath, registryFile = REGISTRY_FILE) {
  const resolved = path.resolve(projectPath);
  const next = readRawRegistry(registryFile).filter((p) => path.resolve(p.path) !== resolved);
  writeRawRegistry(next, registryFile);
  return next;
}
