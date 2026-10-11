import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';

// Build-only tools resolve from the caller's isolated npm prefix, never the repository.
export async function bundlePlugin({root, toolDir, entry, inputs}) {
  const requireTool = createRequire(path.join(path.resolve(toolDir), 'package.json'));
  const esbuild = requireTool('esbuild');
  assert.equal(esbuild.version, '0.25.12');

  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    minify: false,
    sourcemap: false,
    metafile: true,
    write: false
  });

  assert.deepEqual(Object.keys(result.metafile.inputs).sort(), inputs);
  const modules = [...Object.values(result.metafile.inputs), ...Object.values(result.metafile.outputs)];
  for (const module of modules) {
    assert(!module.imports.some(imported => imported.external), 'External runtime import');
  }
  return result;
}
