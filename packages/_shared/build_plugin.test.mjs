import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {bundlePlugin} from './build_plugin.mjs';
import {assertStandalone} from './package_checks.mjs';

const toolDir = process.env.ESBUILD_PREFIX;
assert(toolDir, 'Set ESBUILD_PREFIX to the existing isolated esbuild 0.25.12 prefix');

async function fixture(run) {
  const root = await mkdtemp(path.join(tmpdir(), 'plugin-build-policy-'));
  try {
    await writeFile(path.join(root, 'entry.js'), 'globalThis.pluginReady = true;\n');
    await run(root);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

// Checks our build policy with the installed bundler; installs no dependencies.
test('relative prefixes preserve standalone bundling and exact runtime input inventory', async () => {
  await fixture(async root => {
    const result = await bundlePlugin({
      root,
      toolDir: path.relative(process.cwd(), path.resolve(toolDir)),
      entry: 'entry.js',
      inputs: ['entry.js']
    });
    assertStandalone(result.outputFiles[0].text);
    assert.deepEqual(Object.keys(result.metafile.inputs), ['entry.js']);

    await assert.rejects(bundlePlugin({root, toolDir, entry: 'entry.js', inputs: []}),
      /deep-equal/);
  });
});

test('external runtime imports are rejected, including dynamic URL imports', async () => {
  await fixture(async root => {
    await writeFile(path.join(root, 'entry.js'), 'import("https://invalid.example/runtime.js");\n');
    await assert.rejects(bundlePlugin({root, toolDir, entry: 'entry.js', inputs: ['entry.js']}),
      /External runtime import/);
  });
});

test('wrong tool versions are refused before bundling', async () => {
  await fixture(async root => {
    const prefix = path.join(root, 'version-fixture');
    const module = path.join(prefix, 'node_modules/esbuild');
    await mkdir(module, {recursive: true});
    // A labelled version-only test double, not another installed esbuild version.
    await writeFile(path.join(module, 'index.js'), 'module.exports = {version: "wrong-version"};\n');
    await assert.rejects(bundlePlugin({root, toolDir: prefix, entry: 'entry.js', inputs: ['entry.js']}),
      /wrong-version/);
  });
});
