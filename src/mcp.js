import path from 'node:path';
import readline from 'node:readline';
import * as rewind from './engine.js';
import { getIntegrationStatus } from './integrations.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const MCP_SERVER_INFO = { name: 'rewind', version: '1.1.0' };

export const MCP_TOOLS = [
  {
    name: 'rewind_status',
    description:
      'Inspect the local rewind snapshot store for the project: snapshot count, dirty/unsaved files, disk usage, and connected AI agent status.',
    inputSchema: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          description: 'Optional absolute path to the project directory (defaults to server cwd).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_save',
    description:
      'Save a deduplicated local snapshot inside .rewind/ without polluting Git history. Always call before risky refactors, migrations, or multi-file edits.',
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Short description of what you are about to do (e.g. "before auth refactor").',
        },
        agent: {
          type: 'string',
          description: 'Agent identifier (claude-code, codex, cursor, gemini-cli, manual).',
        },
        force: {
          type: 'boolean',
          description: 'Force saving even when files match the latest snapshot.',
        },
        project: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_list',
    description: 'List recent local rewind snapshots in reverse chronological order.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of snapshots to return (default 20).',
        },
        project: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_diff',
    description:
      'Compare the current working tree against a snapshot (default "latest"), optionally filtered to a single relative file path.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Snapshot id or "latest".',
        },
        file: {
          type: 'string',
          description: 'Optional relative file path inside the project.',
        },
        project: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'rewind_restore',
    description:
      'Restore a single file or the entire workspace to a prior rewind snapshot. Automatically saves a safety backup first so even an undo can be undone.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Snapshot id to restore (or "latest").',
        },
        file: {
          type: 'string',
          description: 'Optional relative file path to restore just one file.',
        },
        dryRun: {
          type: 'boolean',
          description: 'If true, preview what would change without modifying any files.',
        },
        keepExtra: {
          type: 'boolean',
          description: 'If true, do not delete newly created files absent from the target snapshot.',
        },
        project: {
          type: 'string',
          description: 'Optional project directory path.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

function toolJson(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function callMcpTool(name, args = {}, defaultProject = process.cwd()) {
  const project = path.resolve(args.project || defaultProject);
  switch (name) {
    case 'rewind_status': {
      const status = rewind.status(project);
      const integrations = getIntegrationStatus(project).map((a) => ({
        id: a.id,
        connected: a.connected,
        mcpConfigured: a.mcpConfigured,
        cliDetected: a.cliDetected,
      }));
      return toolJson({ project, status, integrations });
    }
    case 'rewind_save': {
      const res = rewind.save(project, args.label || 'mcp snapshot', {
        agent: args.agent || 'mcp',
        force: Boolean(args.force),
      });
      return toolJson(res);
    }
    case 'rewind_list': {
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 200) : 20;
      return toolJson({ project, snapshots: rewind.list(project, limit) });
    }
    case 'rewind_diff': {
      const res = rewind.diff(project, args.id || 'latest', args.file || null);
      return toolJson(res);
    }
    case 'rewind_restore': {
      if (!args.id) return toolJson({ error: 'Snapshot id is required.' }, true);
      const res = rewind.restore(project, String(args.id), {
        file: args.file || null,
        dryRun: Boolean(args.dryRun),
        keepExtra: Boolean(args.keepExtra),
      });
      return toolJson(res);
    }
    default:
      return toolJson({ error: `Unknown tool: ${name}` }, true);
  }
}

export function handleMcpRequest(msg, defaultProject = process.cwd()) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;

  // Notifications have no id and expect no response
  if (id === undefined || id === null) return null;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: MCP_SERVER_INFO,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (method === 'tools/call') {
      const result = callMcpTool(params?.name, params?.arguments || {}, defaultProject);
      return { jsonrpc: '2.0', id, result };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err?.message || 'Internal error' },
    };
  }
}

export function startMcpStdioServer({ project = process.cwd() } = {}) {
  const defaultProject = path.resolve(project);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }) + '\n'
      );
      return;
    }
    const response = handleMcpRequest(msg, defaultProject);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  });
}
