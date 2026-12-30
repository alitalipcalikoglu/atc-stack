// THE exposed MCP tool list: the hand-written tools plus the generated operation tools, and nothing
// else. Nothing here iterates a spec or the catalog; an operation is a tool only because
// tool-policy.mjs names it and src/tools/services/ holds its explicit definition (default deny).
import { toErrorResult } from '../errors.mjs';
import { HAND_TOOLS } from './hand-written.mjs';
import { OPERATION_TOOLS } from './services/index.mjs';

/** @typedef {import('./operation.mjs').ToolDef} ToolDef */

/** @type {ToolDef[]} */
export const TOOLS = [...HAND_TOOLS, ...OPERATION_TOOLS];

/**
 * Read tools a `read` key still cannot call: atc-media gets no key in read-only mode, notify's
 * suppression list and dead events need `admin`, and ratelimit's peek needs `check`.
 * `test/mcp-roles.test.js` in the stack compares this with the services' route roles.
 */
const BEYOND_READ_KEY = new Set([
  'atc-media.files.get', 'atc-media.files.list', 'atc-media.files.signUrls',
  'atc-notify.suppressions.list', 'atc-notify.suppressions.get', 'atc-notify.outbox.listDead',
  'atc-ratelimit.check',
]);

export class ToolSet {
  /**
   * The tools the configured keys can call: all of them, or in read-only mode the reads a `read` key may make.
   * @param {{ readOnly: boolean }} o @returns {ToolDef[]}
   */
  static for({ readOnly }) {
    if (!readOnly) return TOOLS;
    return TOOLS.filter((t) => t.annotations.readOnlyHint && !t.operations.some((op) => BEYOND_READ_KEY.has(op)));
  }
}

/**
 * Wraps a tool's real handler so every real/thrown failure funnels through the one error adapter.
 * @param {ToolDef} tool
 */
export function wrapHandler(tool) {
  return /** @param {Record<string, unknown>} args @param {import('../registry.mjs').ServiceRegistry} registry */ async (args, registry) => {
    try {
      return await tool.handler(args, registry);
    } catch (err) {
      // A generated-client call that returned a real {error, response} pair throws `res` itself
      // (see each handler's `if (res.error) throw res`) so it reaches this single translation point
      // too, alongside genuine thrown Errors (config/transport failures).
      return toErrorResult(tool.name.split('.')[0], err);
    }
  };
}
