import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir, writeFile, copyFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {bundlePlugin} from '../../_shared/build_plugin.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const pkg = 'packages/vcs-diff';
export const inputs = [
  `${pkg}/vcs_diff.ts`,
  ...['config', 'model', 'run', 'ui'].map(name => `${pkg}/lib/${name}.ts`),
  'packages/_shared/runtime_brand.ts',
  'packages/_shared/runtime_icons.ts'
].sort();

export async function build(toolDir, dest) {
  const result = await bundlePlugin({root, toolDir, entry: `${pkg}/vcs_diff.ts`, inputs});
  await mkdir(path.join(dest, 'presets'), {recursive: true});
  await writeFile(path.join(dest, 'vcs_diff.ts'), result.outputFiles[0].contents);
  await writeFile(path.join(dest, 'package.json'), JSON.stringify({
    name: 'vcs-diff',
    version: '0.1.0',
    type: 'plugin',
    description: 'VCS-neutral read-only diffs and inline blame',
    author: 'toxyduck',
    license: 'UNLICENSED',
    fresh: {entry: 'vcs_diff.ts', min_version: '0.5.2'}
  }, null, 2) + '\n');

  for (const preset of ['git.js', 'arc.js', 'patch.js']) {
    await copyFile(path.join(root, pkg, 'presets', preset), path.join(dest, 'presets', preset));
  }
  for (const doc of ['README.md', 'GUIDE.md']) {
    await copyFile(path.join(root, pkg, doc), path.join(dest, doc));
  }
  return result.metafile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [toolDir, dest] = process.argv.slice(2);
  assert(toolDir && dest, 'Usage: node build-package.mjs ISOLATED_ESBUILD_PREFIX OUTPUT');
  await build(path.resolve(toolDir), path.resolve(dest));
}
