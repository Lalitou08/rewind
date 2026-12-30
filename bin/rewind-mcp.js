#!/usr/bin/env node
import path from 'node:path';
import { startMcpStdioServer } from '../src/mcp.js';

const args = process.argv.slice(2);
let project = process.env.REWIND_PROJECT || process.cwd();
for (let i = 0; i < args.length; i += 1) {
  if ((args[i] === '--project' || args[i] === '-p') && args[i + 1]) {
    project = path.resolve(args[i + 1]);
    i += 1;
  }
}

startMcpStdioServer({ project });
