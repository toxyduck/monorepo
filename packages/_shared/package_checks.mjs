import assert from 'node:assert/strict';

export function assertStandalone(bundleText) {
  assert(!/\b(?:import\s*(?:[({*]|["'])|export\s|require\s*\()|node_modules|\/home\/|node:/.test(bundleText));
}
