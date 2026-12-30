import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './store.js';

const DEFAULT_MAX_FILES = 5000;

function loadSimpleGitignore(rootDir) {
  const file = path.join(rootDir, '.gitignore');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'));
}

function matchesPattern(relPosix, pattern) {
  const isDirPattern = pattern.endsWith('/');
  const clean = pattern.replace(/^\//, '').replace(/\/$/, '');

  const escaped = clean
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___GLOBSTAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/___GLOBSTAR___/g, '.*')
    .replace(/\?/g, '[^/]');

  if (pattern.startsWith('/')) {
    const re = new RegExp(`^${escaped}(?:/.*)?$`);
    return re.test(relPosix);
  }

  if (clean.includes('/')) {
    const re = new RegExp(`(?:^|/)${escaped}(?:/.*)?$`);
    return re.test(relPosix);
  }

  const base = path.posix.basename(relPosix);
  if (isDirPattern) {
    const parts = relPosix.split('/');
    const re = new RegExp(`^${escaped}$`);
    return parts.some((part) => re.test(part));
  }

  const re = new RegExp(`^${escaped}$`);
  return re.test(base) || relPosix.split('/').some((part) => re.test(part));
}

export function scanWorkspace(rootDir) {
  const config = loadConfig(rootDir);
  const maxFiles = Number(config.maxFiles) > 0 ? Number(config.maxFiles) : DEFAULT_MAX_FILES;
  const ignoreDirs = new Set(config.ignoreDirs);
  const ignoreFiles = new Set(config.ignoreFiles);
  const gitignorePatterns = loadSimpleGitignore(rootDir);
  const files = [];

  function walk(currentDir) {
    if (files.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');

      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name)) continue;
        if (gitignorePatterns.some((p) => matchesPattern(rel + '/', p))) continue;
        walk(fullPath);
      } else if (entry.isFile()) {
        if (ignoreFiles.has(entry.name)) continue;
        if (gitignorePatterns.some((p) => matchesPattern(rel, p))) continue;
        let stat;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }
        if (stat.size > config.maxFileSizeBytes) continue;
        files.push({ relPath: rel, fullPath, size: stat.size });
      }
    }
  }

  walk(rootDir);
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return files;
}
