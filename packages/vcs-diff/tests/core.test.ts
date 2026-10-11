import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../lib/config.ts';
import { validate } from '../lib/model.ts';
import { compose, tree, changedRows, snapshots, present, sourceAnchor, anchorOffset, codeText, fitCell, selectedCode } from '../lib/ui.ts';
import { job } from '../lib/run.ts';
const presets = path.resolve(import.meta.dirname, '../presets');
function expression(file: string): any {
  return new Function('load', '"use strict";return (' + fs.readFileSync(file, 'utf8') + '\n)')((child: string) => expression(path.resolve(path.dirname(file), child)));
}

function run(op: any, cwd: string, kind: any) {
  return validate(kind, op.parse(execFileSync(op.command, op.args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024
  })));
}

function loader(dir: string) {
  return {
    getPluginConfig: () =>({
      adapterConfig: 'config.js'
    }),
    getConfigDir: () => dir,
    pathIsAbsolute: path.isAbsolute,
    pathJoin: path.join,
    pathDirname: path.dirname,
    localPath: (p: string) => p,
    readFile: (p: string) => fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null
  } as any;
}

test('trusted expressions preserve closures/inline lambdas, relative load, namespace/reload and syntax errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-config-'));
  try {
    fs.writeFileSync(path.join(dir, 'preset.js'), '(()=>{let suffix="closure";return {name:"Preset",capabilities:{sources:["unstaged"],history:false,content:false,blame:false},diff:()=>({command:"printf",args:[suffix],parse:s=>({files:[]})})}})()');
    fs.writeFileSync(path.join(dir, 'config.js'), '({adapters:[load("./preset.js")]})');
    assert.deepEqual(loadConfig(loader(dir))[0].diff({
    } as any).args, ['closure']);
    fs.writeFileSync(path.join(dir, 'config.js'), '({adapters:[{...load("./preset.js"),name:"Edited inline",diff:({source})=>({command:"printf",args:[source],parse:s=>({files:[]})})}]})');
    const a = loadConfig(loader(dir))[0];
    assert.equal(a.name, 'Edited inline');
    assert.equal(a.diff({
      source: 'staged'
    } as any).args[0], 'staged');
    fs.writeFileSync(path.join(dir, 'config.js'), '({');
    assert.throws(() => loadConfig(loader(dir)), SyntaxError);
    fs.writeFileSync(path.join(dir, 'config.js'), 'load("./config.js")');
    assert.throws(() => loadConfig(loader(dir)), /Cyclic/);
    assert.throws(() => loadConfig({
      ...loader(dir),
      getPluginConfig: () =>({
      })
    }), /adapterConfig/);
    for (const preset of ['git.js', 'arc.js']) {
      fs.writeFileSync(path.join(dir, 'config.js'), `({adapters:[load(${JSON.stringify(path.join(presets, preset))})]})`);
      const [adapter] = loadConfig(loader(dir));
      assert.equal(adapter.capabilities.content, true);
      assert.equal(adapter.capabilities.blame, true);
      assert.equal(adapter.capabilities.history, true);
    }
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
});

test('schema rejects unsafe paths, duplicate ids, malformed hunks and labels; empty explicit', () => {
  assert.deepEqual(validate('diff', {
    files: []
  }), {
    files: []
  });
  const f = {
    id: 'x',
    oldPath: null,
    newPath: 'safe',
    status: 'added',
    added: 1,
    deleted: 0,
    binary: false,
    before: null,
    after: {
      path: 'safe',
      revision: 'r'
    },
    hunks: [{
      oldStart: 0,
      oldCount: 0,
      newStart: 0,
      newCount: 1,
      ops: '+'
    }]
  };
  assert.doesNotThrow(() => validate('diff', {
    files: [f]
  }));
  for (const p of ['../x', '/x', 'a/../x', 'a\0b']) assert.throws(() => validate('diff', {
    files: [{
      ...f,
      newPath: p
    }]
  }));
  assert.throws(() => validate('diff', {
    files: [f, f]
  }));
  assert.throws(() => validate('diff', {
    files: [{
      ...f,
      hunks: [{
        ...f.hunks[0],
        ops: '-'
      }]
    }]
  }));
  assert.throws(() => validate('blame', {
    ranges: [{
      startLine: 1,
      endLine: 0,
      label: 'x'
    }]
  }));
  assert.throws(() => validate('history', [{
    revision: 'r',
    label: 'multi\nline'
  }]));
});

test('real temporary Git all four ops: root, first-parent merge, staged/index/disk, rename/delete/binary/Unicode, subdir', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-git-'));
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8'
  }).trim();
  const a = expression(path.join(presets, 'git.js'));
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    fs.mkdirSync(path.join(cwd, 'src'));
    fs.writeFileSync(path.join(cwd, 'src/界 é.txt'), 'one\ntwo\n');
    fs.writeFileSync(path.join(cwd, 'delete.txt'), 'gone\n');
    fs.writeFileSync(path.join(cwd, 'rename.txt'), 'rename\n');
    git('add', '.');
    git('commit', '-qm', 'root');
    const root = git('rev-parse', 'HEAD');
    const rootDiff = run(a.diff({
      cwd,
      source: 'commit',
      revision: root
    }), cwd, 'diff');
    assert(rootDiff.files.every((f: any) => f.before === null));
    fs.writeFileSync(path.join(cwd, 'src/界 é.txt'), 'one\nINDEX\n');
    git('add', 'src/界 é.txt');
    fs.writeFileSync(path.join(cwd, 'src/界 é.txt'), 'one\nDISK\n');
    const staged = run(a.diff({
      cwd,
      source: 'staged',
      revision: null
    }), cwd, 'diff');
    const unstaged = run(a.diff({
      cwd,
      source: 'unstaged',
      revision: null
    }), cwd, 'diff');
    assert.equal(run(a.content({
      cwd,
      ...staged.files[0].after
    }), cwd, 'content').text, 'one\nINDEX\n');
    assert.equal(run(a.content({
      cwd,
      ...unstaged.files[0].after
    }), cwd, 'content').text, 'one\nDISK\n');
    assert.equal(run(a.content({
      cwd,
      ...unstaged.files[0].before
    }), cwd, 'content').text, 'one\nINDEX\n');
    const sub = path.join(cwd, 'src');
    const d = run(a.diff({
      cwd: sub,
      source: 'unstaged',
      revision: null
    }), sub, 'diff');
    assert.equal(d.files[0].newPath, '界 é.txt');
    assert.equal(run(a.content({
      cwd: sub,
      ...d.files[0].before
    }), sub, 'content').text, 'one\nINDEX\n');
    assert(run(a.blame({
      cwd,
      path: 'src/界 é.txt'
    }), cwd, 'blame').ranges.some((r: any) => r.label === 'Uncommitted'));
    git('mv', 'rename.txt', 'renamed.txt');
    git('rm', '-q', 'delete.txt');
    fs.writeFileSync(path.join(cwd, 'binary.bin'), Buffer.from( [0, 1, 2]));
    fs.symlinkSync('src/界 é.txt', path.join(cwd, 'link'));
    git('add', '.');
    const multi = run(a.diff({
      cwd,
      source: 'staged',
      revision: null
    }), cwd, 'diff');
    assert(multi.files.some((f: any) => f.status === 'renamed'));
    assert(multi.files.some((f: any) => f.status === 'deleted'));
    assert(multi.files.some((f: any) => f.binary));
    assert(multi.files.some((f: any) => f.metadata.some((m: string) => m.includes('120000'))));
    const contents = new Map();
    for (const f of multi.files) if (!f.binary) contents.set(f.id, [f.before ? run(a.content({
      cwd,
      ...f.before
    }), cwd, 'content').text: '', f.after ? run(a.content({
      cwd,
      ...f.after
    }), cwd, 'content').text: '']);
    for (const f of multi.files) {
      const stream = compose(multi, new Map(), f.id);
      assert.equal(stream.anchors.size, 1);
      assert(stream.rows.some(r => r.kind === 'fileheader' && r.text.includes(f.newPath || f.oldPath)));
    }
    git('commit', '-qm', 'second');
    fs.unlinkSync(path.join(cwd, 'link'));
    fs.symlinkSync('missing-target', path.join(cwd, 'link'));
    const linkDiff = run(a.diff({
      cwd,
      source: 'unstaged',
      revision: null
    }), cwd, 'diff');
    const link = linkDiff.files.find((f: any) => f.newPath === 'link');
    assert.equal(run(a.content({
      cwd,
      ...link.after
    }), cwd, 'content').text, 'missing-target');
    fs.unlinkSync(path.join(cwd, 'link'));
    fs.symlinkSync('src/界 é.txt', path.join(cwd, 'link'));
    const first = git('rev-parse', 'HEAD');
    git('checkout', '-qb', 'side');
    fs.writeFileSync(path.join(cwd, 'side.txt'), 'side\n');
    git('add', '.');
    git('commit', '-qm', 'side');
    git('checkout', '-q', '-');
    fs.writeFileSync(path.join(cwd, 'main.txt'), 'main\n');
    git('add', '.');
    git('commit', '-qm', 'main');
    git('merge', '--no-ff', '-qm', 'merge', 'side');
    const merge = run(a.diff({
      cwd,
      source: 'commit',
      revision: 'HEAD'
    }), cwd, 'diff');
    assert.deepEqual(merge.files.map((f: any) => f.newPath), ['side.txt']);
    assert(run(a.history({
      cwd,
      limit: 3
    }), cwd, 'history').length === 3);
    assert.doesNotThrow(() => run(a.content({
      cwd,
      path: 'main.txt',
      revision: 'HEAD'
    }), cwd, 'content'));
    assert.equal(run(a.diff({
      cwd,
      source: 'unstaged',
      revision: null
    }), cwd, 'diff').files.length, 0);
    assert(first);
    git('checkout', '-qb', 'conflicting');
    fs.writeFileSync(path.join(cwd, 'main.txt'), 'conflicting\n');
    git('add', '.');
    git('commit', '-qm', 'conflict side');
    git('checkout', '-q', '-');
    fs.writeFileSync(path.join(cwd, 'main.txt'), 'different\n');
    git('add', '.');
    git('commit', '-qm', 'conflict main');
    assert.throws(() => git('merge', '--no-ff', '-m', 'conflict', 'conflicting'));
    const unmerged = run(a.diff({
      cwd,
      source: 'unstaged',
      revision: null
    }), cwd, 'diff');
    assert.equal(unmerged.files[0].status, 'unmerged');
    assert.equal(run(a.content({
      cwd,
      ...unmerged.files[0].before
    }), cwd, 'content').text, 'different\n');
  } finally {
    fs.rmSync(cwd, {
      recursive: true,
      force: true
    });
  }
});

test('Arc recorded read-only schemas normalize separately from Git; not live Arc writes', () => {
  const a = expression(path.join(presets, 'arc.js'));
  const dir = path.join(import.meta.dirname, 'fixtures');
  for (const [kind, file, op] of [ ['history', 'arc-history.json', a.history({
    limit: 1
  })], ['blame', 'arc-blame.json', a.blame({
    path: '.arcignore'
  })], ['diff', 'arc-diff.patch', a.diff({
    source: 'commit',
    revision: '47c1d33914b557f98629a64c904871373e60c983'
  })]] as any[]) {
    assert.doesNotThrow(() => validate(kind, op.parse(fs.readFileSync(path.join(dir, file), 'utf8'))));
  }
});

test('runner validates argv, bounded file-backed read, parser errors, cancellation and deadline', async () => {
  const cwd = '/tmp';
  let kills = 0,
  discard = 0,
  reads = 0;
  let output = '{"files":[]}';
  let args: any[] = [];
  const editor: any = {
    pathIsAbsolute: path.isAbsolute,
    getAuthorityLabel: () => '',
    scratchCreate: () => 'token',
    scratchPath: () => '/tmp/token',
    scratchDiscard: () => {
      discard ++;
    },
    pathJoin: path.join,
    localPath: (p: string) => p,
    fileStat: () =>({
      size: output.length
    }),
    delay: (ms: number) => new Promise(r => setTimeout(r, Math.min(ms, 2))),
    killProcess: () => {
      kills ++;
      return true;
    },
    activeWindow: () => 1,
    openMachine: async () =>({
      readFilePrefixes: async (r: any) => {
        reads ++;
        assert.equal(r[0].maxBytes, 4 * 1024 * 1024 + 1);
        return [{
          text: output
        }];
      },
      close: async () => true
    }),
    spawnProcess: (...v: any[]) => {
      args = v;
      const h: any = Promise.resolve({
        exit_code: 0,
        stderr: '',
        stdout: v[1][0] === '--version' ? 'timeout (GNU coreutils) 9.4\n' : ''
      });
      h.processId = 9;
      h.kill = async () => {
        kills ++;
        return true;
      };
      return h;
    }
  };
  const builder = () =>({
    command: 'printf',
    args: ['%s', 'x'],
    parse: JSON.parse
  });
  assert.deepEqual(await job(editor).run('diff', builder, cwd), {
    files: []
  });
  assert.equal(args[3], '/tmp/token/stdout');
  assert.equal(reads, 1);
  assert.equal(discard, 1);
  assert.deepEqual(args.slice(0, 3), ['timeout', ['--signal=TERM', '--kill-after=1s', '15s', 'printf', '%s', 'x'], cwd]);
  await assert.rejects(job(editor).run('diff', () =>({
    ...builder(),
    args: ['\0']
  }), cwd), /argv/);
  output = '{';
  await assert.rejects(job(editor).run('diff', builder, cwd), SyntaxError);
  const cancelled = job(editor);
  cancelled.cancel();
  await assert.rejects(cancelled.run('diff', builder, cwd), /Cancelled/);
  editor.spawnProcess = () => {
    const h: any = new Promise(r => setTimeout(() => r({
      exit_code: 124,
      stderr: '',
      stdout: ''
    }), 10));
    h.processId = 12;
    h.kill = () => {
      throw new Error('Must not kill timeout supervisor');
    };
    return h;
  };
  await assert.rejects(job(editor, 1).run('diff', builder, cwd), /timed out/);
  await new Promise(r => setTimeout(r, 15));
  const unsupported = {
    ...editor,
    spawnProcess: async () =>({
      exit_code: 0,
      stdout: 'BusyBox timeout',
      stderr: ''
    })
  };
  await assert.rejects(job(unsupported, 15000, 'unsupported-timeout').run('diff', builder, cwd), /GNU coreutils timeout required/);
});

test('review fixes: one-column rows/anchors, mixed markers, interleaved hierarchy and early snapshot budget', async () => {
  const file = (id: string, p: string) =>({
    id,
    oldPath: p,
    newPath: p,
    status: 'modified',
    added: 1,
    deleted: 1,
    binary: false,
    before: {
      path: p,
      revision: 'before'
    },
    after: {
      path: p,
      revision: 'after'
    },
    hunks: []
  });
  const files = [file('one', 'a/first'), file('two', 'b/second'), file('three', 'a/third')];
  const diff: any = {
    files
  };
  const view: any = tree(diff, 'three', '', 0, null);
  const widget = view.children[1];
  assert.deepEqual(widget.itemKeys, ['dir:a', 'one', 'three', 'dir:b', 'two']);
  assert.equal(widget.nodes[0].text.text, 'a');
  assert.deepEqual(widget.nodes.map((n: any) => n.depth), [0, 1, 1, 0, 1]);
  const h = {
    oldStart: 0,
    oldCount: 5,
    newStart: 0,
    newCount: 4,
    ops: ' -+ - '
  };
  assert.deepEqual(changedRows(h), [{
    line: 1,
    kind: 'modified'
  }, {
    line: 3,
    kind: 'deleted'
  }]);
  files[0].hunks = [h] as any;
  const stream = compose(diff, new Map( [ ['one', ['a\nb\nc\nd\ne\n', 'a\nB\nc\ne\n']]]));
  assert(stream.rows.some(r => r.kind === 'deletion' && r.text === 'b'));
  assert(stream.rows.some(r => r.kind === 'addition' && r.text === 'B'));
  assert(stream.rows.some(r => r.kind === 'deletion' && r.text === 'd'));
  const added = stream.rows.find(r => r.kind === 'addition' && r.text === 'B')!;
  assert.equal(added.old, null);
  assert.equal(added.next, 1);
  assert.equal(stream.anchors.size, 1);
  let calls = 0;
  await assert.rejects(snapshots(diff, async () => {
    calls ++;
    return 'x'.repeat(4 * 1024 * 1024 + 1);
  }), /total content limit/);
  assert.equal(calls, 2);
});

test('real Git quoted UTF8 percent/control paths survive noprefix for diff and show', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-paths-'));
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8'
  });
  const a = expression(path.join(presets, 'git.js'));
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'diff.noprefix', 'true');
    const paths = ['界%20.txt', 'tab\t界.txt', 'line\n界.txt', 'space 界.txt', '😀%ab.txt'];
    for (const p of paths) fs.writeFileSync(path.join(cwd, p), 'before\n');
    git('add', '.');
    git('commit', '-qm', 'root');
    for (const p of paths) fs.writeFileSync(path.join(cwd, p), 'after\n');
    git('add', '.');
    for (const source of ['staged', 'commit']) {
      const d = run(a.diff({
        source,
        revision: source === 'commit' ? 'HEAD' : null
      }), cwd, 'diff');
      assert.deepEqual(new Set(d.files.map((f: any) => f.newPath)), new Set(paths));
      for (const f of d.files) assert(run(a.content({
        ...f.after
      }), cwd, 'content').text);
    }
    const patch = expression(path.join(presets, 'patch.js'));
    assert.throws(() => patch('diff --git "x/wrong" "b/right"\n', 'a', 'b'), /prefix/);
  } finally {
    fs.rmSync(cwd, {
      recursive: true,
      force: true
    });
  }
});

test('structured selected-file viewer: local numbers, cell geometry, typed anchors and rendered budget', () => {
  const files = ['one', 'two'].map(id =>({
    id,
    oldPath: id + '.ts',
    newPath: id + '.ts',
    status: 'modified',
    binary: false,
    metadata: ['mode 100644'],
    hunks: [{
      oldStart: 0,
      oldCount: 3,
      newStart: 0,
      newCount: 3,
      ops: ' -+ '
    }]
  }));
  const stream = compose({
    files
  } as any, new Map(files.map(f =>[f.id, ['context\nold\ntail\n', 'context\n界\t😀 long replacement\ntail\n']])));
  assert.deepEqual(stream.rows.filter(r => r.kind === 'context').map(r => r.old), [0, 2]);
  assert.equal(stream.rows.filter(r => r.kind === 'fileheader').length, 1);
  assert.equal(stream.rows.filter(r => r.kind === 'metadata').length, 1);
  const width = (s: string) => Array.from(s).reduce((n, c) => n + (/[^\x00-\x7f]/.test(c) && c !== '…' && c !== '│' && c !== '−' ? 2 : 1), 0);
  assert.equal(codeText('界\tx', width), '界  x');
  assert.equal(width(fitCell('界😀long', 5, width)), 5);
  assert(fitCell('界😀long', 5, width).includes('…'));
  const u = present(stream, 'unified', 80, width, 'Git · staged');
  const side = present(stream, 'side-by-side', 45, width, 'Git · staged');
  assert.equal(side.regions.length, 0);
  assert(u.regions.every(r => r.prefix >= 12));
  assert(!u.entries[0].text.includes('read-only'));
  assert(!side.entries[0].text.includes('Git · staged'));
  const replacement = side.rows.find(r => r.after?.kind === 'addition')!;
  assert.equal(selectedCode(side, replacement.start, replacement.right), 'old\n');
  assert.equal(selectedCode(side, replacement.right, replacement.end), '界\t😀 long replacement\n');
  const addedRow = u.rows.find(r => r.after?.kind === 'addition')!;
  assert.equal(selectedCode(u, addedRow.start, addedRow.end), '界\t😀 long replacement\n');
  assert.equal(selectedCode(u, u.headers.get('one')!, u.rows[0].end), null);
  const sideText = side.entries.map(e => e.text).join('');
  assert(sideText.includes(codeText('界\t😀 long replacement', width)));
  assert(!sideText.includes('…'));
  const codeWidths = sideText.split('\n').filter(s => s.includes(' │ ') && !s.includes('CODE')).map(width);
  assert(codeWidths.every(n => n === codeWidths[0] && n >= 45));
  for (const a of [{
    file: 'one',
    side: 0 as const,
    line: 1
  }, {
    file: 'one',
    side: 1 as const,
    line: 1
  }]) {
    assert.deepEqual(sourceAnchor(u, anchorOffset(u, a)), a);
    assert.deepEqual(sourceAnchor(side, anchorOffset(side, a)), a);
  }
  const second = present(compose({
    files
  } as any, new Map(files.map(f =>[f.id, ['context\nold\ntail\n', 'context\nnew\ntail\n']])), 'two'), 'unified', 80, width, 'Git');
  assert(second.headers.has('two'));
  assert(!second.headers.has('one'));
  assert(!second.entries.some(e => e.text.includes('界')));
  const added = compose({
    files: [{
      ...files[0],
      hunks: [{
        oldStart: 0,
        oldCount: 0,
        newStart: 0,
        newCount: 1,
        ops: '+'
      }]
    }]
  } as any, new Map( [ ['one', ['', 'added\n']]]));
  const p = present(added, 'side-by-side', 45, width, 'Git');
  const row = p.rows.find(r => r.after?.kind === 'addition')!;
  assert.equal(selectedCode(p, row.start, row.end), 'added\n');
  assert.deepEqual(sourceAnchor(p, row.start), {
    file: 'one',
    side: 1,
    line: 0
  });
  assert.deepEqual(sourceAnchor(p, row.right - 1), {
    file: 'one',
    side: 1,
    line: 0
  });
  assert.throws(() => present(added, 'side-by-side', 17000000, width, 'Git'), /rendered text limit/);
});

test('patch payload refuses malformed supplied text; focused separated hunks trim context and preserve CR/blank/noLF', async () => {
  const parser = expression(path.join(presets, 'patch.js'));
  const diff = validate('diff', parser('diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -101,3 +101,3 @@\n keep\r\n-\n+界😀\r\n tail\n@@ -1001 +1001 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n', 'HEAD', 'WORKTREE'));
  const h = diff.files[0].hunks[0];
  assert.deepEqual(h.lines, ['keep\r', '', '界😀\r', 'tail']);
  assert.deepEqual(diff.files[0].hunks[1].noNewline, [0, 1]);
  let calls = 0;
  const cache = await snapshots(diff, async () => {
    calls ++;
    throw new Error('No content');
  });
  assert.equal(calls, 0);
  const stream = compose(diff, cache);
  assert.deepEqual(stream.rows.filter(r => r.kind === 'addition').map(r => r.next), [101, 1000]);
  assert.equal(stream.rows.filter(r => r.kind === 'gap').length, 2);
  assert.equal(stream.rows.filter(r => r.noNewline).length, 2);
  const view = present(stream, 'unified', 80, s => Array.from(s).length, 'Git');
  assert.equal(new Set(view.regions.flatMap(r => r.streams)).size, 4);
  const side = present(stream, 'side-by-side', 80, s => Array.from(s).length, 'Git');
  assert(side.rows.some(r => r.before?.text === 'old' && r.after?.text === 'new'));
  assert(side.entries.some(e => e.text.includes('No newline at end of file · old / new')));
  const cr = side.rows.find(r => r.after?.text === '界😀\r')!,
  noLF = side.rows.find(r => r.after?.text === 'new')!;
  assert.equal(selectedCode(side, cr.right, cr.end), '界😀\r\n');
  assert.equal(selectedCode(side, noLF.right, noLF.end), 'new');
  assert.throws(() => selectedCode(side, cr.right, noLF.end), /one hunk fragment/);
  const f = diff.files[0];
  for (const bad of [{
    ...h,
    lines: []
  }, {
    ...h,
    lines: [1, '', 'x', 'tail']
  }, {
    ...h,
    lines: ['x\ny', '', 'x', 'tail']
  }, {
    ...h,
    noNewline: [99]
  }, {
    ...h,
    noNewline: [1, 1]
  }, {
    ...h,
    lines: ['x'.repeat(4 * 1024 * 1024), '', 'x'.repeat(4 * 1024 * 1024), 'tail']
  }]) assert.throws(() => validate('diff', {
    files: [{
      ...f,
      hunks: [bad]
    }]
  }));
  const huge = {
    ...f,
    hunks: [{
      oldStart: 0,
      newStart: 0,
      oldCount: 2000,
      newCount: 2000,
      ops: ' '.repeat(999) + '-+' + ' '.repeat(1000),
      lines: [...Array(999).fill('unchanged'), 'old', 'new', ...Array(1000).fill('unchanged')]
    }]
  };
  validate('diff', {
    files: [huge]
  });
  const focused = compose({
    files: [huge]
  }, new Map());
  assert.equal(focused.rows.filter(r => r.kind === 'context').length, 6);
  assert(focused.rows.length < 20);
  assert(!focused.rows.at(- 1)?.text.includes('omitted'));
  const legacy = {
    files: [{
      ...f,
      id: 'one',
      hunks: [{
        ...h,
        lines: undefined
      }]
    }, {
      ...f,
      id: 'two',
      hunks: [{
        ...h,
        lines: undefined
      }]
    }]
  };
  let legacyCalls = 0;
  const saved = new Map<string, [string, string]>();
  await snapshots(legacy, async () => {
    legacyCalls ++;
    return 'text';
  }, 'one', saved);
  await snapshots(legacy, async () => {
    legacyCalls ++;
    return 'other';
  }, 'one', saved);
  assert.equal(legacyCalls, 2);
  assert(!saved.has('two'));
  assert(compose(legacy, new Map(), 'two').rows.some(r => r.text.includes('unavailable')));
});

test('Branch + index is one net project-scoped Git diff, never HEAD→index or disk; read-only failures', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-net-'));
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  const a = expression(path.join(presets, 'git.js'));
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    fs.mkdirSync(path.join(cwd, 'src'));
    for (const p of ['src/same', 'src/undo', 'gone', 'old']) fs.writeFileSync(path.join(cwd, p), 'base\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    git('branch', 'base');
    const base = git('rev-parse', 'HEAD');
    for (const p of ['src/same', 'src/undo']) fs.writeFileSync(path.join(cwd, p), 'committed\n');
    git('add', '.');
    git('commit', '-qm', 'branch');
    fs.writeFileSync(path.join(cwd, 'src/undo'), 'base\n');
    fs.writeFileSync(path.join(cwd, 'src/same'), 'INDEX\n');
    git('mv', 'old', 'new');
    git('rm', '-q', 'gone');
    fs.symlinkSync('src/same', path.join(cwd, 'link'));
    fs.writeFileSync(path.join(cwd, 'binary'), Buffer.from( [0, 1]));
    fs.writeFileSync(path.join(cwd, '界'), '界\r\nnoLF');
    git('add', '.');
    fs.writeFileSync(path.join(cwd, 'src/same'), 'DISK\n');
    fs.writeFileSync(path.join(cwd, 'untracked'), 'excluded');
    fs.writeFileSync(path.join(cwd, '.gitignore'), 'ignored\n');
    fs.writeFileSync(path.join(cwd, 'ignored'), 'excluded');
    const state = () =>[git('rev-parse', 'HEAD'), fs.readFileSync(path.join(cwd, '.git/index')).toString('hex'), git('status', '--porcelain')];
    const before = state();
    const net = run(a.diff({
      source: 'branch-index',
      revision: 'base'
    }), cwd, 'diff');
    assert(!net.files.some((f: any) => f.newPath === 'src/undo'));
    const same = net.files.find((f: any) => f.newPath === 'src/same');
    assert.deepEqual(same.hunks[0].lines, ['base', 'INDEX']);
    assert.equal(same.before.revision, base);
    assert.equal(same.after.revision, 'INDEX');
    assert.deepEqual(run(a.diff({
      source: 'staged'
    }), cwd, 'diff').files.find((f: any) => f.newPath === 'src/same').hunks[0].lines, ['committed', 'INDEX']);
    assert.deepEqual(run(a.diff({
      source: 'unstaged'
    }), cwd, 'diff').files[0].hunks[0].lines, ['INDEX', 'DISK']);
    assert(net.files.some((f: any) => f.status === 'renamed'));
    assert(net.files.some((f: any) => f.status === 'deleted'));
    assert(net.files.some((f: any) => f.binary));
    assert(net.files.some((f: any) => f.newPath === 'link' && f.hunks[0].noNewline.length));
    const unicode = net.files.find((f: any) => f.newPath === '界');
    assert.deepEqual(unicode.hunks[0].lines, ['界\r', 'noLF']);
    assert.deepEqual(unicode.hunks[0].noNewline, [1]);
    assert(!net.files.some((f: any) =>['untracked', 'ignored', '.gitignore'].includes(f.newPath)));
    const scoped = run(a.diff({
      source: 'branch-index',
      revision: 'base'
    }), path.join(cwd, 'src'), 'diff');
    assert.deepEqual(scoped.files.map((f: any) => f.newPath), ['same']);
    for (const revision of ['missing', '@{upstream}']) assert.throws(() => run(a.diff({
      source: 'branch-index',
      revision
    }), cwd, 'diff'), /replace the base/);
    for (const revision of ['', null, '-x', 'x\n', 'x\0']) assert.throws(() => a.diff({
      source: 'branch-index',
      revision
    }), /revision/);
    // Shell metacharacters remain a single ref argument, not executable code.
    assert.throws(() => run(a.diff({
      source: 'branch-index',
      revision: 'base; touch INJECTED'
    }), cwd, 'diff'));
    assert(!fs.existsSync(path.join(cwd, 'INJECTED')));
    assert.deepEqual(state(), before);
    git('checkout', '--orphan', 'orphan');
    git('rm', '-rf', '--cached', '.');
    git('commit', '--allow-empty', '-qm', 'unrelated');
    assert.throws(() => run(a.diff({
      source: 'branch-index',
      revision: 'base'
    }), cwd, 'diff'));
    git('checkout', '-q', '-f', 'base');
    git('checkout', '-qb', 'conflict');
    fs.writeFileSync(path.join(cwd, 'src/same'), 'side\n');
    git('add', '.');
    git('commit', '-qm', 'side');
    git('checkout', '-q', 'base');
    fs.writeFileSync(path.join(cwd, 'src/same'), 'main\n');
    git('add', '.');
    git('commit', '-qm', 'main');
    assert.throws(() => git('merge', 'conflict'));
    const conflicted = state();
    assert.throws(() => run(a.diff({
      source: 'branch-index',
      revision: 'base'
    }), cwd, 'diff'), /Unmerged index/);
    assert.deepEqual(state(), conflicted);
  } finally {
    fs.rmSync(cwd, {
      recursive: true,
      force: true
    });
  }
});

test('branch capability is optional; default base is validated; Arc envelope rejects malformed output', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-base-config-'));
  try {
    for (const defaultBase of ['trunk', '@{upstream}', undefined]) {
      fs.writeFileSync(path.join(dir, 'config.js'), `({adapters:[{name:'Custom',capabilities:{sources:['branch-index'],defaultBase:${JSON.stringify(defaultBase)},history:false,content:false,blame:false},diff:()=>({})}]})`);
      assert.equal(loadConfig(loader(dir))[0].capabilities.defaultBase, defaultBase);
    }
    for (const bad of ['', 1, null, '-base', 'a\n', 'a\0']) {
      fs.writeFileSync(path.join(dir, 'config.js'), `({adapters:[{name:'Custom',capabilities:{sources:['branch-index'],defaultBase:${JSON.stringify(bad)},history:false,content:false,blame:false},diff:()=>({})}]})`);
      assert.throws(() => loadConfig(loader(dir)));
    }
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
  const a = expression(path.join(presets, 'arc.js')),
  op = a.diff({
    source: 'branch-index',
    revision: 'trunk'
  }),
  hash = 'a'.repeat(40);
  assert.equal(op.command, 'sh');
  assert.equal(op.args.at(- 1), 'trunk');
  assert(!op.args[1].includes('-B'));
  assert(op.args[1].includes('arc status --json -u no -- .'));
  assert(op.args[1].includes('--cached "$base" -- .'));
  assert.deepEqual(op.parse('branch-index ' + hash + '\n'), {
    files: []
  });
  for (const text of ['branch-index short\n', 'branch-index ' + hash + '\nbad patch', 'oops\nbranch-index ' + hash + '\n']) assert.throws(() => op.parse(text));
  const patch = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+index\n';
  const result = validate('diff', op.parse('branch-index ' + hash + '\n' + patch));
  assert.equal(result.files[0].before.revision, hash);
  assert.equal(result.files[0].after.revision, 'INDEX');
  const gitOp = expression(path.join(presets, 'git.js')).diff({
    source: 'branch-index',
    revision: 'base'
  });
  assert.throws(() => gitOp.parse('branch-index ' + hash + '\n* Unmerged path x\n'), /Unmerged/);
  assert.throws(() => gitOp.parse('branch-index short\n'), /envelope/);
});

test('Git rejects multiple real merge bases instead of selecting one', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-crisscross-'));
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '--allow-empty', '-qm', 'root');
    const root = git('rev-parse', 'HEAD'),
    tree = git('rev-parse', 'HEAD^{tree}');
    const commit = (label: string, parents: string[]) => git('commit-tree', tree, ...parents.flatMap(p =>['-p', p]), '-m', label);
    const left = commit('left', [root]),
    right = commit('right', [root]),
    head = commit('head', [left, right]),
    base = commit('base', [right, left]);
    git('update-ref', 'refs/heads/base', base);
    git('update-ref', 'HEAD', head);
    assert.equal(git('merge-base', '--all', 'HEAD', 'base').split('\n').length, 2);
    const op = expression(path.join(presets, 'git.js')).diff({
      source: 'branch-index',
      revision: 'base'
    });
    assert.throws(() => run(op, cwd, 'diff'), /exactly one/);
    assert.equal(git('rev-parse', 'HEAD'), head);
  } finally {
    fs.rmSync(cwd, {
      recursive: true,
      force: true
    });
  }
});

test('Arc branch script protocol in a labelled shell mock: four commands, project scope, root/conflict refusal', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-arc-mock-'));
  fs.mkdirSync(path.join(cwd, 'project'));
  const a = expression(path.join(presets, 'arc.js')),
  op = a.diff({
    source: 'branch-index',
    revision: 'trunk'
  }),
  hash = 'b'.repeat(40);
  // Explicit in-process mock, not a PATH shim or invocation of installed Arc.
  const execute = (root: string, status: string, base: string, body: string) => {
    const log = path.join(cwd, 'calls');
    fs.writeFileSync(log, '');
    const script = `arc(){ printf '%s\\n' "$*" >> '${log}'; case "$1" in root) printf '%s\\n' '${root}' ;; status) printf '%s\\n' '${status}' ;; merge-base) printf '%s\\n' '${base}' ;; diff) printf '%s' '${body}' ;; *) return 1 ;; esac; }\n` + op.args[1].replace('exec arc diff', 'arc diff');
    return execFileSync('sh', ['-c', script, 'labelled-arc-mock', 'trunk'], {
      cwd: path.join(cwd, 'project'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  };
  try {
    assert.deepEqual(validate('diff', op.parse(execute(cwd, '{"unmerged":[]}', hash, ''))), {
      files: []
    });
    assert.deepEqual(fs.readFileSync(path.join(cwd, 'calls'), 'utf8').trim().split('\n'), ['root --from-cwd', 'status --json -u no -- .', 'merge-base HEAD trunk', `diff --git --no-color -U 3 --relative=. --cached ${hash} -- .`]);
    assert.throws(() => execute(path.join(cwd, 'project'), '{}', hash, ''), /mount root/);
    assert.equal(fs.readFileSync(path.join(cwd, 'calls'), 'utf8').trim(), 'root --from-cwd');
    assert.throws(() => execute(cwd, '{"unmerged":[{"status": "conflict"}]}', hash, ''), /Unmerged/);
    assert.equal(fs.readFileSync(path.join(cwd, 'calls'), 'utf8').trim().split('\n').length, 2);
    assert.throws(() => execute(cwd, '{}', 'short', ''), /full Arc merge-base/);
  } finally {
    fs.rmSync(cwd, {
      recursive: true,
      force: true
    });
  }
});


test('unequal replacement blocks keep null counterparts, source anchors and exact copied lines', () => {
  for (const [oldCount, newCount] of [[3, 1], [1, 3]]) {
    const oldLines = Array.from({length: oldCount}, (_, i) => `old_${i}\t界\r`);
    const newLines = Array.from({length: newCount}, (_, i) => `new_${i}😀`);
    const diff = {files: [{
      id: 'unequal', oldPath: 'code.ts', newPath: 'code.ts', status: 'modified',
      added: newCount, deleted: oldCount, binary: false, before: null, after: null,
      hunks: [{oldStart: 0, oldCount, newStart: 0, newCount,
        ops: '-'.repeat(oldCount) + '+'.repeat(newCount),
        lines: [...oldLines, ...newLines], noNewline: [oldCount + newCount - 1]}]
    }]};
    const view = present(compose(diff, new Map()), 'side-by-side', 45, text => [...text].length, 'fixture');
    const rows = view.rows.filter(row => row.before?.kind === 'deletion' || row.after?.kind === 'addition');

    assert.equal(rows.length, Math.max(oldCount, newCount));
    assert.deepEqual(rows.map(row => row.before?.old ?? null),
      Array.from({length: rows.length}, (_, i) => i < oldCount ? i : null));
    assert.deepEqual(rows.map(row => row.after?.next ?? null),
      Array.from({length: rows.length}, (_, i) => i < newCount ? i : null));
    assert.equal(selectedCode(view, rows[0].start, rows.at(-1)!.end), oldLines.join('\n') + '\n');
    assert.equal(selectedCode(view, rows[0].right, rows.at(-1)!.end), newLines.join('\n'));
    for (let line = 0; line < newCount; line++) {
      const anchor = {file: 'unequal', side: 1 as const, line};
      assert.deepEqual(sourceAnchor(view, anchorOffset(view, anchor)), anchor);
    }
  }
});
