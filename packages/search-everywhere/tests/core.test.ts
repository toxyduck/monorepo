import { test } from "node:test";
import assert from "node:assert/strict";
import { byteToUtf16, utf16ToByte, utf8Length, canonicalPath, normalize, savedLocation, key, validatedRanges, previewMatches } from "../lib/model.ts";
import { rank, demoted, defaultDemotePaths } from "../lib/rank.ts";
import { parseRg, grep, diskResults } from "../lib/providers.ts";
import { initial, replaceResults, enterAction, cancellation, isCurrent } from "../lib/search.ts";
import { rich, spec } from "../lib/ui.ts";
import { BRAND_PALETTE, LOADING_FRAMES, LOADING_STEP_MS, loadingFrame } from "../../_shared/runtime_brand.ts";
import { configure, defaults, validateProvider } from "../lib/config.ts";
const file = {
  kind: "file" as const,
  path: "/root/Foo.kt",
  name: "Foo"
};
test("ordinary band precedes demoted without exclusion; file above equal symbol", () => {
  const symbol = {
    ...file,
    kind: "symbol" as const,
    line: 1,
    col: 1
  };
  const generated = {
    ...file,
    path: "/root/build/Foo.kt"
  };
  const result = rank( [generated, symbol, file], "Foo", defaultDemotePaths, 80);
  assert.deepEqual(result.map(r => r.path + ':' + r.kind), ['/root/Foo.kt:file', '/root/Foo.kt:symbol', '/root/build/Foo.kt:file']);
  assert(demoted('/root/generated/Foo.kt', defaultDemotePaths));
  assert(demoted('/root/.gradle/Foo.kt', defaultDemotePaths));
  assert(!demoted('/root/notbuild/Foo.kt', defaultDemotePaths));
});

test("byte/UTF-16 boundaries include non-BMP; reject half character", () => {
  assert.equal(byteToUtf16('é😀x', 6), 3);
  assert.equal(utf16ToByte('é😀x', 3), 6);
  assert.equal(byteToUtf16('é😀x', 3), null);
  assert.equal(utf16ToByte('é😀x', 2), null);
  assert.equal(byteToUtf16('x', 3), null);
  assert.equal(rich('é😀x', [ [1, 3]]).inlineOverlays![0].end, 6);
  // Native serialization distinguishes absent optional flags from present undefined.
  const syntax = rich('é😀x', [], false, [{
    start: 0,
    end: 7,
    color: 'syntax.function'
  }, {
    start: 0,
    end: 2,
    color: 'syntax.type',
    bold: false,
    italic: true
  }]).inlineOverlays!;
  assert.deepEqual(syntax[0].style, {
    fg: 'syntax.function'
  });
  assert.deepEqual(syntax[1].style, {
    fg: 'syntax.type',
    bold: false,
    italic: true
  });
});

test("UTF-8 length handles empty, ASCII, BMP and non-BMP text", () => {
  assert.equal(utf8Length(''), 0);
  assert.equal(utf8Length('ASCII'), 5);
  assert.equal(utf8Length('é中'), 5);
  assert.equal(utf8Length('😀'), 4);
  assert.equal(utf8Length('é😀x'), 7);
});

test("URI/root/path/location trust boundaries", () => {
  assert.equal(canonicalPath('/root', 'file:///root/a%20b.kt'), '/root/a b.kt');
  for (const path of ['../evil', '/root2/a', 'file://remote/root/a', 'https://x/a', 'a\u0000b', 'file:///root/a%00']) assert.equal(canonicalPath('/root', path), null);
  assert.equal(normalize({
    ...file,
    line: 1
  }, '/root'), null);
  assert.equal(normalize({
    ...file,
    kind: 'symbol'
  }, '/root'), null);
  assert.equal(normalize({
    ...file,
    line: - 1,
    col: 1
  }, '/root'), null);
});

test("custom symbols require saved identifier at exact position", () => {
  const symbol = {
    ...file,
    kind: 'symbol' as const,
    line: 1,
    col: 7
  };
  assert.equal(savedLocation(symbol, 'class Foo {}')?.snippet, 'class Foo {}');
  assert.equal(savedLocation(symbol, 'class Foobar {}'), null);
  assert.equal(savedLocation({
    ...symbol,
    name: 'Unsaved'
  }, 'class Foo {}'), null);
  assert.equal(savedLocation({
    ...symbol,
    line: 90
  }, 'class Foo {}'), null);
});

test("rg parsing literal UTF-8 match, malformed byte data rejected", () => {
  const row = JSON.stringify({
    type: 'match',
    data: {
      path: {
        text: 'Foo.kt'
      },
      lines: {
        text: 'é😀Foo\n'
      },
      line_number: 1,
      submatches: [{
        start: 6,
        end: 9
      }]
    }
  });
  const r = parseRg(row, '/root', 80)[0];
  assert.equal(r.col, 4);
  assert.deepEqual(r.matches?.snippet, [ [3, 6]]);
  assert.throws(() => parseRg('{', '/root', 80));
  assert.throws(() => parseRg(row.replace('"start":6', '"start":3'), '/root', 80));
});

test("Enter opens only a valid selection, never activates grep", () => {
  const s = initial();
  s.query = 'Foo';
  for (const mode of ['everywhere', 'grep'] as const) {
    s.mode = mode;
    for (const state of [{
    }, {
      pending: 1
    }, {
      errors: ['failed']
    }, {
      warnings: ['partial']
    }]) {
      Object.assign(s, {
        pending: 0,
        errors: [],
        warnings: []
      }, state);
      assert.equal(enterAction(s), 'wait');
    }
    s.selected = 'stale';
    assert.equal(enterAction(s), 'wait');
    const other = {
      ...file,
      path: '/root/Other.kt',
      name: 'Other'
    };
    replaceResults(s, [file, other]);
    assert.equal(enterAction(s), 'open');
    s.selected = key(other);
    replaceResults(s, [other, file]);
    assert.equal(s.selected, key(other));
    assert.equal(enterAction(s), 'open');
    s.results = [];
    s.selected = null;
  }
});

test("stale response and preview generation invalidation; cancel called once", () => {
  const s = initial(),
  c = cancellation('/root', 1, 'x', 80);
  let killed = 0;
  c.ctx.onCancel(() => killed ++);
  assert(isCurrent(s, 0, c.ctx));
  s.generation ++;
  assert(!isCurrent(s, 0, c.ctx));
  c.cancel();
  c.cancel();
  assert.equal(killed, 1);
  assert(c.ctx.cancelled);
});

test("unsafe builtin rg is an explicit error, never a whole-output spawn", async () => {
  let spawned = 0;
  const editor = {
    spawnProcess: () => {
      spawned ++;
    }
  } as unknown as EditorAPI;
  await assert.rejects(grep(editor, 'needle', cancellation('/root', 1, 'needle', 80).ctx), /bounded process output/);
  assert.equal(spawned, 0);
});

test("disk adapter drops dirty symbols and ignores provider snippets", async () => {
  const ctx = cancellation('/root', 1, 'Foo', 80).ctx;
  const symbol = {
    ...file,
    kind: 'symbol',
    line: 1,
    col: 7,
    snippet: 'UNSAVED'
  };
  const editor = {
    listBuffers: () =>[],
    openMachine: async () =>({
      readFilePrefixes: async () =>[{
        path: file.path,
        text: 'class Foo {}'
      }],
      close: async () => true
    })
  } as unknown as EditorAPI;
  assert.equal((await diskResults(editor, [symbol], ctx)).results[0].snippet, 'class Foo {}');
  editor.listBuffers = () =>[{
    window_id: 1,
    path: file.path,
    modified: true
  }] as BufferInfo[];
  const dirty = await diskResults(editor, [symbol], ctx);
  assert.deepEqual(dirty.results, []);
  assert(dirty.warnings[0].includes('dirty-file'));
});

test("custom nonliteral semantics, partial reads and prefix ceiling do not become genuine empty", async () => {
  const ctx = cancellation('/root', 1, 'n.*e', 8).ctx;
  const editor = {
    listBuffers: () =>[],
    openMachine: async () =>({
      readFilePrefixes: async () =>[{
        path: '/root/ok.kt',
        text: 'val needle = 1'
      }, {
        path: '/root/denied.kt',
        error: 'Permission denied'
      }, {
        path: '/root/long.kt',
        text: ('x'.repeat(1023) + '\n').repeat(64)
      }],
      close: async () => true
    })
  } as unknown as EditorAPI;
  const candidate = {
    kind: 'content',
    name: 'needle',
    line: 1,
    col: 5
  };
  const disk = await diskResults(editor, [{
    ...candidate,
    path: '/root/ok.kt'
  }, {
    ...candidate,
    path: '/root/denied.kt'
  }, {
    ...candidate,
    path: '/root/long.kt',
    line: 100
  }], ctx);
  assert.equal(disk.results.length, 1);
  assert.equal(disk.results[0].snippet, 'val needle = 1');
  assert(disk.errors[0].includes('Permission denied'));
  assert(disk.warnings.some(w => w.includes('64 KiB')));
  const s = initial();
  s.query = 'n.*e';
  s.errors = disk.errors;
  s.warnings = disk.warnings;
  assert.equal(enterAction(s), 'wait');
});

test("candidate cap is explicit; display cap applies after available candidate ranking", async () => {
  const ctx = cancellation('/root', 1, 'Foo', 2).ctx;
  const editor = {
    listBuffers: () =>[],
    openMachine: async () =>({
      readFilePrefixes: async () =>[{
        path: '/root/a',
        text: 'Foo'
      }, {
        path: '/root/b',
        text: 'Foo'
      }],
      close: async () => true
    })
  } as unknown as EditorAPI;
  const disk = await diskResults(editor, [{
    ...file,
    path: '/root/a'
  }, {
    ...file,
    path: '/root/b'
  }, {
    ...file,
    path: '/root/c'
  }], ctx);
  assert.equal(disk.results.length, 2);
  assert(disk.warnings[0].includes('Candidate cap'));
  assert.equal(rank( [{
    ...file,
    path: '/root/build/Foo.kt'
  }, file], 'Foo', defaultDemotePaths, 1)[0].path, file.path);
});
const listOf = (tree: any) => tree.children.find((c: any) => c.key === 'results');
const headerOf = (tree: any) => tree.children.find((c: any) => c.key === 'results-status').entries[0].text;
test("flat one-row picker preserves configuration guards and native list entry shape", () => {
  const s = initial();
  replaceResults(s, [{
    ...file,
    path: '/root/build/Foo.kt'
  }]);
  const tree = spec(s, defaultDemotePaths, [], 'unsafe', '/root') as any;
  assert(!tree.children.some((c: any) => c.kind === 'labeledSection'));
  assert(!JSON.stringify(tree).includes('SEARCH EVERYWHERE'));
  const list = listOf(tree),
  row = list.items[0];
  assert(! ('itemSpecs' in list));
  assert.equal(list.items.length, s.results.length);
  for (const entry of list.items) {
    assert.equal(typeof entry.text, 'string');
    assert(! ('entries' in entry));
  }
  assert.equal(row.text, '>  Foo.kt:1 · build/ · file · generated');
  assert.deepEqual(row.style, {
    fg: BRAND_PALETTE.selectedFg,
    bg: BRAND_PALETTE.selectedBg
  });
  assert.equal(list.focusable, false);
  assert.deepEqual(list.itemKeys, [s.selected]);
  s.selected = null;
  const normal = listOf(spec(s, defaultDemotePaths, [], '', '/root')).items[0];
  assert.equal(normal.style.fg, BRAND_PALETTE.text);
  assert(!normal.style.bg);
  assert(normal.inlineOverlays.some((o: any) => o.style.fg === BRAND_PALETTE.secondary));
  assert.throws(() => configure(defaults(), {
    maxResults: 999
  }));
  assert.throws(() => configure(defaults(), {
    openShortcut: 'x'
  } as any));
  assert.throws(() => validateProvider({
    name: 'x',
    kind: 'files',
    search: 'bad'
  } as any));
});

test("native match metadata: exact saved CRLF line, UTF8, clipping and no invented regex", () => {
  const text = 'val é😀needle = 1';
  const r = normalize({
    kind: 'content',
    path: '/root/Foo.kt',
    name: 'Foo',
    line: 1,
    col: 8,
    snippet: text,
    matches: {
      snippet: [ [7, 13], [6, 8], [0, 999]]
    }
  }, '/root')!;
  const saved = savedLocation(r, text + '\r\n')!;
  assert.deepEqual(previewMatches(saved, 'n.*e'), [ [7, 13]]);
  assert.equal(utf16ToByte(text, 7), 10);
  assert.deepEqual(previewMatches({
    ...saved,
    kind: 'file'
  }, 'needle'), [ [7, 13]]);
  assert.deepEqual(savedLocation({
    ...r,
    snippet: 'invented'
  }, text)?.matches?.snippet, []);
  assert.deepEqual(validatedRanges('x'.repeat(600), [ [599, 601]]), []);
  assert.deepEqual(validatedRanges('a\ud800b', [ [1, 2]]), []);
  assert.deepEqual(previewMatches(savedLocation({
    kind: 'symbol',
    path: '/root/Foo.kt',
    name: 'Foo',
    line: 1,
    col: 7
  }, 'class Foo {}')!, 'Foo'), [ [6, 9]]);
});

test("height and dock-width modes retain identity, stable selection and all controls", () => {
  const s = initial();
  replaceResults(s, [{
    ...file,
    path: '/root/long/directory/Foo.kt',
    line: 42,
    col: 7
  }]);
  const selected = s.selected;
  for (const height of [6, 18, 36]) for (const width of [28, 48, 52, 54, 28, 52]) {
    const tree = spec(s, [], [], 'safety', '/root', height, 0, width) as any,
    list = listOf(tree);
    assert(! ('itemSpecs' in list));
    assert.equal(list.items.length, s.results.length);
    assert.equal(list.visibleRows, Math.max(1, height -(height < 9 ? 5 : 6)));
    assert.equal(list.selectedIndex, 0);
    assert.equal(list.itemKeys[0], selected);
    assert.equal(s.selected, selected);
    const entry = list.items[0];
    assert(! ('truncateToChars' in entry));
    assert.equal(entry.text.includes('long/directory/'), width >= 48);
    const locationEntry = tree.children.find((c: any) => c.key === 'selected-location').entries[0];
    assert(! ('truncateToChars' in locationEntry));
    const location = locationEntry.text;
    assert.equal(location, width < 48 ? 'Foo.kt:42:7 · long/directory/Foo.kt:42:7' : 'long/directory/Foo.kt:42:7');
    const controls = height < 9 ? tree.children.at(- 1).children : [tree.children[1], tree.children.at(- 1)];
    assert.equal(controls[0].key, 'grep');
    assert.equal(controls[0].label, 'Grep');
    if (height < 9) {
      assert.equal(controls[1].kind, 'raw');
      assert.equal(controls[1].entries.length, 1);
      assert.equal(controls[1].entries[0].text, ' ↑↓ Ctrl+G ↵ Esc');
      assert.deepEqual(controls[1].entries[0].style, {
        fg: BRAND_PALETTE.accent
      });
    } else assert.deepEqual(controls[1].entries.map((e: any) => e.keys), ['↑/↓', 'Ctrl+G', 'Enter', 'Esc']);
    if (height === 6) {
      assert.equal(tree.children.length, 6);
      assert.equal(tree.children.at(- 1).kind, 'row');
    }
  }
});

test("semantic regions and literal/regex ranges use actual non-BMP, CJK and glyph prefixes", () => {
  const s = initial();
  s.query = 'needle';
  const snippet = 'é😀中needle';
  replaceResults(s, [{
    ...file,
    path: '/root/目录/😀中needle.kt',
    kind: 'symbol',
    name: '😀中needle',
    line: 2,
    col: 1
  }, {
    ...file,
    path: '/root/目录/😀中needle.kt',
    kind: 'content',
    line: 2,
    col: 1,
    snippet,
    matches: {
      snippet: [ [4, 10]]
    }
  }]);
  const rows = () => listOf(spec(s, [], [], '', '/root', 18, 0, 52)).items;
  const symbol = rows()[0];
  assert(symbol.text.startsWith('>  😀中needle · 😀中needle.kt:2'));
  for (const overlay of symbol.inlineOverlays.filter((o: any) => o.style.fg)) assert.equal(overlay.style.fg, BRAND_PALETTE.selectedFg);
  s.selected = null;
  const normal = rows()[0];
  for (const role of [BRAND_PALETTE.icon, BRAND_PALETTE.symbol, BRAND_PALETTE.text, BRAND_PALETTE.secondary]) assert(normal.inlineOverlays.some((o: any) => o.style.fg === role));
  assert(normal.inlineOverlays.some((o: any) => o.style.fg === BRAND_PALETTE.symbol && o.style.bold));
  const checkMatches = (row: any, expected: number) => {
    const bytes = Buffer.from(row.text);
    const spans = row.inlineOverlays.filter((o: any) => o.style.bg === BRAND_PALETTE.matchBg);
    assert.equal(spans.length, expected);
    for (const o of spans) {
      assert.equal(bytes.subarray(o.start, o.end).toString(), 'needle');
      assert(! ('fg' in o.style));
      assert.equal(o.unit, 'byte');
    }
  };
  checkMatches(normal, 2);
  checkMatches(rows()[1], 2);
  s.query = 'n.*e';
  s.selected = key(s.results[1]);
  const regex = rows()[1];
  checkMatches(regex, 1);
  assert.deepEqual(regex.style, {
    fg: BRAND_PALETTE.selectedFg,
    bg: BRAND_PALETTE.selectedBg
  });
  const narrow = listOf(spec(s, [], [], '', '/root', 18, 0, 28)).items[1];
  checkMatches(narrow, 1);
  assert(!narrow.text.includes('目录/'));
  assert(narrow.text.includes(snippet));
});

test("shared pulse leaves header geometry and safety footer stable", () => {
  assert.equal(BRAND_PALETTE.secondary, 'editor.line_number_fg');
  assert.equal(BRAND_PALETTE.symbol, 'syntax.function');
  assert.equal(BRAND_PALETTE.icon, 'syntax.type');
  assert.equal(LOADING_STEP_MS, 180);
  assert.deepEqual(LOADING_FRAMES, ['•··', '·•·', '··•', '·•·']);
  for (const phase of [- 5, - 1, 0, 1, 3, 4, 9]) {
    assert.equal( [...loadingFrame(phase)].length, 3);
    assert.equal(loadingFrame(phase), loadingFrame(phase + 4));
  }
  const s = initial();
  s.pending = 1;
  s.errors = ['Refused'];
  s.warnings = ['partial'];
  const tree = (phase: number) => spec(s, [], [], '', '/root', 18, phase) as any;
  assert.equal(headerOf(tree(0)), 'Results · 0 · Searching •··');
  assert.equal(headerOf(tree(1)), 'Results · 0 · Searching ·•·');
  assert.equal(headerOf(tree(0)).length, headerOf(tree(1)).length);
  const footer = (phase: number) => tree(phase).children.filter((c: any) => c.kind === 'raw').at(- 1).entries[0];
  assert.equal(footer(0).text, 'Refused · Incomplete: partial · 0 results');
  assert.equal(footer(0).text, footer(1).text);
  assert.equal(footer(0).style.fg, BRAND_PALETTE.text);
  replaceResults(s, [file]);
  s.selected = null;
  const safetyTree = spec(s, [], [{
    text: 'Unsaved edits: native saved preview/location unavailable'
  }], 'dirty-file refusal', '/root', 18) as any;
  const safetyFooter = safetyTree.children.filter((c: any) => c.kind === 'raw').at(- 1).entries[0];
  assert.equal(safetyFooter.text, 'dirty-file refusal · Unsaved edits: native saved preview/location unavailable · Refused · Incomplete: partial · 1 results');
  assert.equal(safetyFooter.style.fg, BRAND_PALETTE.text);
  assert(listOf(safetyTree).items[0].inlineOverlays.some((o: any) => o.style.fg === BRAND_PALETTE.secondary));
  s.pending = 0;
  assert.equal(headerOf(tree(2)), 'Results · 1');
});

test("removed symbolLanguages rejects legacy settings; demote paths remain copied", () => {
  const base = defaults();
  assert(!Object.hasOwn(base, 'symbolLanguages'));
  const paths = ['build'];
  const configured = configure(base, {
    demotePaths: paths
  });
  paths.push('generated');
  assert.deepEqual(configured.demotePaths, ['build']);
  const copied = configure(configured, {
  });
  copied.demotePaths.push('out');
  assert.deepEqual(configured.demotePaths, ['build']);
  for (const value of [undefined, [], ['kotlin'], null, 'auto']) assert.throws(() => configure(base, {
    symbolLanguages: value
  } as any), /Unknown setting: symbolLanguages/);
});
// Load the entire entry with its real imported functions and native named handlers.
async function entryFixture() {
  const {
    readFileSync
  } = await
import ( 'node:fs' );
  const {
    stripTypeScriptTypes
  } = await
import ( 'node:module' );
  const {
    runInNewContext
  } = await
import ( 'node:vm' );
  const source = readFileSync(new URL('../search_everywhere.ts', import.meta.url), 'utf8');
  const handlers = new Map<string, (...args: any[]) => any>();
  const intervals = new Map<number, {
    ms: number;
    name: string
  }
  >();
  const calls: any[] = [];
  let now = 1000,
  id = 0,
  windowId = 1,
  authority = 'local',
  api: any,
  widget: any;
  let windows = [{
    id: 1,
    root: '/root'
  }, {
    id: 2,
    root: '/other'
  }];
  let buffers: any[] = [{
    id: 1,
    window_id: 1,
    path: '/root/original.kt',
    modified: false,
    is_preview: false,
    splits: [1]
  }];
  let splits: any[] = [{
    splitId: 1,
    bufferId: 1,
    y: 0,
    height: 18,
    viewport: {
      topByte: 7
    }
  }];
  const editor: any = {
    activeWindow: () => windowId,
    getAuthorityLabel: () => authority,
    listWindows: () => windows,
    listBuffers: () => buffers,
    listSplits: () => splits,
    getActiveSplitId: () => 1,
    getActiveBufferId: () => splits[0].bufferId,
    getBufferInfo: (id: number) => buffers.find(b => b.id === id),
    getPrimaryCursor: () =>({
      position: 3
    }),
    dockOpen: () => false,
    dockCols: () => 52,
    getScreenSize: () =>({
      width: 130,
      height: 36
    }),
    mountFloatingWidget: (...args: any[]) => {
      widget = args[1];
      calls.push( ['mount', ...args]);
      return true;
    },
    updateFloatingWidget: (_id: number, tree: any) => {
      widget = tree;
      calls.push( ['draw']);
    },
    unmountFloatingWidget: () => calls.push( ['unmount']),
    setInterval: (ms: number, name: string) => {
      intervals.set(++ id, {
        ms,
        name
      });
      return id;
    },
    clearInterval: (id: number) => intervals.delete(id),
    setStatus: (text: string) => calls.push( ['status', text]),
    setSplitBuffer: (_split: number, id: number) => {
      splits[0].bufferId = id;
      calls.push( ['restore', id]);
    },
    setBufferCursor: () => {
    },
    setSplitScroll: () => {
    },
    dismissPreview: () => {
    },
    clearNamespace: (id: number, ns: string) => calls.push( ['clear', id, ns]),
    flush: async () => {
    },
    openFileInSplit: (...args: any[]) => calls.push( ['open', ...args]),
    previewFileInSplit: (_split: number, path: string) => {
      buffers.push({
        id: 17,
        window_id: 1,
        path,
        modified: false,
        is_preview: true,
        splits: [1]
      });
      splits[0].bufferId = 17;
    },
    getLineStartPosition: async () => 0,
    getLineEndPosition: async () => 12,
    getBufferText: async () => 'class Foo {}',
    addOverlay: (...args: any[]) => calls.push( ['overlay', ...args]),
    openMachine: async () =>({
      readFilePrefixes: async () =>[{
        path: file.path,
        text: 'class Foo {}'
      }],
      close: async () => true
    }),
    sendLspRequest: (...args: any[]) => {
      calls.push( ['lsp', ...args]);
      throw new Error('Forbidden LSP call');
    },
    on: () => {
    },
    defineMode: (_name: string, bindings: any) => calls.push( ['bindings', bindings]),
    registerCommand: () => {
    },
    exportPluginApi: (_name: string, value: any) => {
      api = value;
    },
  };
  const context = {
    getEditor: () => editor,
    registerHandler: (name: string, fn: any) => handlers.set(name, fn),
    configure,
    defaults,
    validateProvider,
    canonicalPath,
    key,
    previewMatches,
    utf16ToByte,
    diskResults,
    grep,
    rank,
    cancellation,
    enterAction,
    initial,
    isCurrent,
    replaceResults,
    spec,
    BRAND_PALETTE,
    LOADING_STEP_MS,
    Date: {
      now: () => now
    }
  };
  // Imports alone are replaced by the exact modules above; no function-order slices.
  runInNewContext(stripTypeScriptTypes(source.replace(/^import .*;\n/gm, '')), context);
  const invoke = (name: string, ...args: any[]) => {
    assert(handlers.has(name));
    return handlers.get(name)! (...args);
  };
  const change = (value: string) => invoke('search_everywhere_event', {
    panel_id: 73621,
    window_id: 1,
    widget_key: 'query',
    event_type: 'change',
    payload: {
      value
    }
  });
  const settle = async () => {
    for (let i = 0; i < 30; i ++) await Promise.resolve();
  };
  return {
    api,
    editor,
    calls,
    intervals,
    invoke,
    change,
    settle,
    get widget() {
      return widget;
    },
    setNow: (value: number) => {
      now = value;
    },
    setWindow: (value: number) => {
      windowId = value;
    },
    setAuthority: (value: string) => {
      authority = value;
    },
    setWindows: (value: any[]) => {
      windows = value;
    }
  };
}

test("default query/edit/config/Grep never call LSP or fall back to Kotlin with many buffer languages", async () => {
  for (const languages of [ [], ['kotlin'], ['kotlin', 'python', 'rust', 'java', 'go', 'json', 'typescript', 'c', 'cpp', 'ruby']]) {
    const f = await entryFixture(),
    original = f.editor.listBuffers()[0];
    f.editor.listBuffers = () => languages.length ? languages.map((language, i) =>({
      ...original,
      id: i + 1,
      language
    })): [original];
    let machines = 0,
    spawns = 0;
    f.editor.openMachine = async () => {
      machines ++;
      throw new Error('No default backend reads');
    };
    f.editor.spawnProcess = () => {
      spawns ++;
      throw new Error('No automatic process');
    };
    f.invoke('search_everywhere_open');
    f.change('   ');
    await f.settle();
    f.change('Foo');
    await f.settle();
    f.change('Foox');
    await f.settle();
    f.api.configure({
      maxResults: 40
    });
    await f.settle();
    for (const value of [undefined, [], ['kotlin']]) {
      assert.throws(() => f.api.configure({
        symbolLanguages: value
      }), /Unknown setting: symbolLanguages/);
      await f.settle();
    }
    assert.equal(listOf(f.widget).items.length, 0);
    assert(JSON.stringify(f.widget).includes('file provider not configured'));
    f.invoke('search_everywhere_enter');
    await f.settle();
    f.invoke('search_everywhere_toggle_grep');
    await f.settle();
    assert(JSON.stringify(f.widget).includes('bounded process output'));
    f.change('needle');
    await f.settle();
    f.api.configure({
      timeoutMs: 1000
    });
    await f.settle();
    f.invoke('search_everywhere_toggle_grep');
    await f.settle();
    assert.equal(machines, 0);
    assert.equal(spawns, 0);
    assert.equal(f.calls.filter(c => c[0] === 'lsp').length, 0);
    assert.equal(f.calls.filter(c => c[0] === 'open').length, 0);
    f.invoke('search_everywhere_close');
    assert.equal(f.intervals.size, 0);
  }
});

test("generic custom symbol and content providers work without LSP", async () => {
  const f = await entryFixture();
  f.editor.listBuffers()[0].language = 'kotlin';
  let symbols = 0,
  greps = 0;
  f.api.registerProvider({
    name: 'ctags-fixture',
    kind: 'symbols',
    search: async () => {
      symbols ++;
      return [{
        ...file,
        kind: 'symbol',
        line: 1,
        col: 7
      }];
    }
  });
  f.api.registerProvider({
    name: 'content-fixture',
    kind: 'grep',
    search: async () => {
      greps ++;
      return [{
        ...file,
        kind: 'content',
        line: 1,
        col: 7
      }];
    }
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  assert.equal(symbols, 1);
  assert.equal(listOf(f.widget).items.length, 1);
  assert.equal(listOf(f.widget).items[0].text, '>  Foo · Foo.kt:1');
  f.invoke('search_everywhere_enter');
  await f.settle();
  assert.deepEqual(f.calls.filter(c => c[0] === 'open').at(- 1), ['open', 1, file.path, 1, 7]);
  f.invoke('search_everywhere_open');
  f.invoke('search_everywhere_toggle_grep');
  f.change('Foo');
  await f.settle();
  assert.equal(greps, 1);
  assert.equal(listOf(f.widget).items.length, 1);
  assert.equal(f.calls.filter(c => c[0] === 'lsp').length, 0);
  f.invoke('search_everywhere_close');
  assert.equal(f.intervals.size, 0);
});

test("closed sessions defer only owned namespaces until matching window and authority return", async () => {
  const f = await entryFixture();
  f.api.registerProvider({
    name: 'files',
    kind: 'files',
    search: async () =>[file]
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  const overlays = f.calls.filter(c => c[0] === 'overlay');
  assert(overlays.length >= 2);
  const namespace = overlays[0][2].replace(/:row$/, '');
  assert.equal(overlays[0].at(- 1).bg, BRAND_PALETTE.previewRowBg);
  assert.equal(overlays[0].at(- 1).extendToLineEnd, true);
  assert(! ('fg' in overlays[0].at(- 1)));
  for (const overlay of overlays.slice(1)) {
    assert.equal(overlay.at(- 1).bg, BRAND_PALETTE.matchBg);
    assert(! ('fg' in overlay.at(- 1)));
    // Native syntax foreground is never repainted.
  }
  f.setWindow(2);
  f.invoke('search_everywhere_close');
  assert(!f.calls.some(c => c[0] === 'clear'));
  assert.equal(f.intervals.size, 1);
  f.setWindow(1);
  f.setAuthority('remote');
  f.setWindows( []);
  f.invoke('search_everywhere_cleanup');
  assert(!f.calls.some(c => c[0] === 'clear'));
  f.setAuthority('local');
  f.setWindows( [{
    id: 1,
    root: '/root'
  }]);
  f.invoke('search_everywhere_cleanup');
  assert.deepEqual(f.calls.filter(c => c[0] === 'clear'), [ ['clear', 17, namespace + ':row'], ['clear', 17, namespace + ':match']]);
  assert.equal(f.intervals.size, 0);
});

test("loader owns pending generation, resets deadlines and never dispatches search or preview", async () => {
  const f = await entryFixture();
  let searches = 0;
  let resolve!: (value: any[]) => void;
  f.api.registerProvider({
    name: 'files',
    kind: 'files',
    search: () => {
      searches ++;
      return new Promise(r => {
        resolve = r;
      });
    }
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  const label = () => headerOf(f.widget);
  const loading = () =>[...f.intervals.values()].filter(i => i.name === 'search_everywhere_loading');
  assert.equal(loading().length, 1);
  assert.equal(loading()[0].ms, 180);
  assert.equal(label(), 'Results · 0 · Searching •··');
  f.invoke('search_everywhere_loading');
  assert.equal(label(), 'Results · 0 · Searching •··');
  f.setNow(1180);
  f.invoke('search_everywhere_loading');
  assert.equal(label(), 'Results · 0 · Searching ·•·');
  f.setNow(1200);
  f.change('Other');
  assert.equal(label(), 'Results · 0 · Searching •··');
  assert.equal(loading().length, 1);
  f.invoke('search_everywhere_loading');
  assert.equal(label(), 'Results · 0 · Searching •··');
  f.setNow(1380);
  f.invoke('search_everywhere_loading');
  assert.equal(label(), 'Results · 0 · Searching ·•·');
  assert.equal(searches, 1);
  assert(!f.calls.some(c => c[0] === 'overlay'));
  resolve( []);
  await f.settle();
  assert.equal(searches, 2);
  resolve( []);
  await f.settle();
  assert.equal(loading().length, 0);
  assert.equal(label(), 'Results · 0');
  f.change('Again');
  await f.settle();
  f.invoke('search_everywhere_close');
  assert.equal(f.intervals.size, 0);
  f.setNow(2000);
  f.invoke('search_everywhere_loading');
  assert.equal(f.intervals.size, 0);
  f.invoke('search_everywhere_open');
  f.change('Next');
  assert.equal(label(), 'Results · 0 · Searching •··');
  f.invoke('search_everywhere_loading');
  assert.equal(label(), 'Results · 0 · Searching •··');
  f.invoke('search_everywhere_close');
});

test("cancellation isolates failures, clears callbacks once and safely handles late registration", () => {
  const errors: unknown[] = [];
  let second = 0;
  const c = cancellation('/root', 1, 'Foo', 80, () => {
  }, error => errors.push(error));
  c.ctx.onCancel(() => {
    throw new Error('first');
  });
  c.ctx.onCancel(() => second ++);
  c.cancel();
  c.cancel();
  assert.equal(second, 1);
  assert.equal(errors.length, 1);
  c.ctx.onCancel(() => {
    throw new Error('late');
  });
  assert.equal(errors.length, 2);
  const badReporter = cancellation('/root', 1, 'Foo', 80, () => {
  }, () => {
    throw new Error('observer');
  });
  badReporter.ctx.onCancel(() => {
    throw new Error('callback');
  });
  assert.doesNotThrow(badReporter.cancel);
});

test("throwing provider cancellation cannot prevent Escape cleanup or timeout logical finish", async () => {
  const f = await entryFixture();
  f.api.configure({
    timeoutMs: 200
  });
  let reject!: (error: Error) => void,
  runs = 0,
  cancelled = 0;
  f.api.registerProvider({
    name: 'files',
    kind: 'files',
    search: (_q: string, ctx: any) => {
      runs ++;
      ctx.onCancel(() => {
        throw new Error('cancel failed');
      });
      ctx.onCancel(() => cancelled ++);
      return new Promise((_resolve, r) => {
        reject = r;
      });
    }
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  f.setNow(1200);
  f.invoke('search_everywhere_tick');
  const footer = f.widget.children.filter((c: any) => c.kind === 'raw').at(- 1).entries[0].text;
  assert(footer.includes('timeout'));
  assert(!footer.includes('Incomplete'));
  assert.equal(cancelled, 1);
  assert.equal(f.intervals.size, 1);
  f.change('Other');
  assert.equal(runs, 1);
  reject(new Error('stale rejection'));
  await f.settle();
  assert.equal(runs, 2);
  f.invoke('search_everywhere_close');
  assert.equal(cancelled, 2);
  assert.equal(f.intervals.size, 0);
  assert(f.calls.some(c => c[0] === 'unmount'));
  assert(f.calls.some(c => c[0] === 'restore' && c[1] === 1));
  assert.equal(f.calls.filter(c => c[0] === 'status' && c[1].includes('cancellation callback failed')).length, 2);
  reject(new Error('closed rejection'));
  await f.settle();
  assert.equal(f.intervals.size, 0);
});

test("centered resize and named controls use bounded content cells without new lifecycle owners", async () => {
  const f = await entryFixture();
  f.editor.openMachine = async () =>({
    readFilePrefixes: async () =>[{
      path: file.path,
      text: 'class Foo {}'
    }, {
      path: '/root/nested/Other.kt',
      text: 'class Other {}'
    }],
    close: async () => true
  });
  f.api.registerProvider({
    name: 'files',
    kind: 'files',
    search: async () =>[file, {
      ...file,
      path: '/root/nested/Other.kt'
    }]
  });
  let screen = {
    width: 130,
    height: 36
  };
  f.editor.getScreenSize = () => screen;
  f.editor.dockOpen = () => true;
  f.editor.dockCols = () => 36;
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  const mount = f.calls.find(c => c[0] === 'mount');
  assert.deepEqual(mount.slice(3, 6), [78, 65, false]);
  const timers = f.intervals.size;
  for (const columns of [76, 101, 130, 76, 130]) {
    screen.width = columns;
    f.invoke('search_everywhere_resize');
    const width = Math.floor((columns - 36) *.78) - 2;
    assert(! ('truncateToChars' in listOf(f.widget).items[0]));
    assert.equal(listOf(f.widget).items[0].text.includes(' · file'), width >= 48);
    assert.equal(f.intervals.size, timers);
  }
  screen = {
    width: 76,
    height: 8
  };
  f.invoke('search_everywhere_resize');
  assert.equal(f.widget.children.length, 6);
  assert.equal(listOf(f.widget).visibleRows, 1);
  const compact = f.widget.children.at(- 1);
  assert.equal(compact.kind, 'row');
  assert.equal(compact.children[0].key, 'grep');
  assert.equal(compact.children[1].kind, 'raw');
  assert.equal(compact.children[1].entries[0].text, ' ↑↓ Ctrl+G ↵ Esc');
  assert.deepEqual(Array.from(f.calls.find(c => c[0] === 'bindings')[1], (b: any) => Array.from(b)), [ ['C-g', 'search_everywhere_toggle_grep', 'shortcut'], ['Enter', 'search_everywhere_enter', 'shortcut'], ['Escape', 'search_everywhere_close', 'shortcut']]);
  const second = listOf(f.widget).itemKeys[1];
  f.invoke('search_everywhere_event', {
    panel_id: 73621,
    window_id: 1,
    widget_key: 'results',
    event_type: 'select',
    payload: {
      index: 1,
      key: second
    }
  });
  await f.settle();
  assert.equal(listOf(f.widget).selectedIndex, 1);
  assert.deepEqual(listOf(f.widget).items[1].style, {
    fg: BRAND_PALETTE.selectedFg,
    bg: BRAND_PALETTE.selectedBg
  });
  assert(!listOf(f.widget).items[0].style.bg);
  f.invoke('search_everywhere_event', {
    panel_id: 73621,
    window_id: 1,
    widget_key: 'grep',
    event_type: 'toggle',
    payload: {
      checked: true
    }
  });
  assert.equal(f.widget.children.at(- 1).children[0].checked, true);
  f.invoke('search_everywhere_event', {
    panel_id: 73621,
    window_id: 1,
    widget_key: 'grep',
    event_type: 'toggle',
    payload: {
      checked: false
    }
  });
  f.change('');
  await f.settle();
  f.invoke('search_everywhere_enter');
  assert(f.calls.some(c => c[0] === 'status' && c[1].includes('empty query')));
  assert(!f.calls.some(c => c[0] === 'unmount'));
  f.invoke('search_everywhere_close');
  assert.equal(f.intervals.size, 0);
  const mounts = f.calls.filter(c => c[0] === 'mount').length;
  screen.height = 7;
  f.invoke('search_everywhere_open');
  assert.equal(f.calls.filter(c => c[0] === 'mount').length, mounts);
  assert(f.calls.at(- 1)[1].includes('needs 8 rows'));
  assert.equal(f.intervals.size, 0);
});

test("explicit grep shares checkbox state, searches edits, invalidates races and cleans Escape", async () => {
  const f = await entryFixture();
  let grepCalls = 0,
  filesCalls = 0,
  cancelled = 0,
  resolve!: (values: any[]) => void;
  f.api.registerProvider({
    name: 'files',
    kind: 'files',
    search: async () => {
      filesCalls ++;
      return [];
    }
  });
  f.api.registerProvider({
    name: 'grep',
    kind: 'grep',
    search: (_q: string, ctx: any) => {
      grepCalls ++;
      ctx.onCancel(() => cancelled ++);
      return new Promise(r => {
        resolve = r;
      });
    }
  });
  const checked = () => f.widget.children[1].checked;
  const checkbox = (value: boolean) => f.invoke('search_everywhere_event', {
    panel_id: 73621,
    window_id: 1,
    widget_key: 'grep',
    event_type: 'toggle',
    payload: {
      checked: value
    }
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  f.invoke('search_everywhere_enter');
  await f.settle();
  assert.equal(grepCalls, 0);
  f.invoke('search_everywhere_toggle_grep');
  await f.settle();
  assert(checked());
  assert.equal(grepCalls, 1);
  checkbox(true);
  await f.settle();
  assert.equal(grepCalls, 1);
  f.invoke('search_everywhere_enter');
  assert.equal(grepCalls, 1);
  f.invoke('search_everywhere_toggle_grep');
  await f.settle();
  assert(!checked());
  assert.equal(filesCalls, 2);
  resolve( [file]);
  await f.settle();
  assert.equal(listOf(f.widget).items.length, 0);
  checkbox(true);
  await f.settle();
  assert.equal(grepCalls, 2);
  f.change('Other');
  await f.settle();
  assert.equal(grepCalls, 2);
  resolve( []);
  await f.settle();
  assert.equal(grepCalls, 3);
  f.invoke('search_everywhere_close');
  resolve( []);
  await f.settle();
  assert.equal(cancelled, 3);
  assert.equal(f.intervals.size, 0);
  f.invoke('search_everywhere_open');
  f.invoke('search_everywhere_toggle_grep');
  await f.settle();
  assert.equal(grepCalls, 3);
  f.invoke('search_everywhere_close');
});

test("Enter does not search for missing, pending, errored or incomplete providers", async () => {
  for (const outcome of ['missing', 'empty', 'pending', 'error', 'incomplete']) {
    const f = await entryFixture();
    let greps = 0;
    f.api.registerProvider({
      name: 'grep',
      kind: 'grep',
      search: async () => {
        greps ++;
        return [];
      }
    });
    if (outcome !== 'missing') f.api.registerProvider({
      name: 'files',
      kind: 'files',
      search: async (_q: string, ctx: any) => {
        if (outcome === 'pending') return new Promise(() => {
        });
        if (outcome === 'error') throw new Error('failed');
        if (outcome === 'incomplete') ctx.warn('partial');
        return [];
      }
    });
    f.invoke('search_everywhere_open');
    f.change('Foo');
    await f.settle();
    f.invoke('search_everywhere_enter');
    await f.settle();
    assert.equal(greps, 0, outcome);
    assert.equal(f.widget.children[1].checked, false);
    f.invoke('search_everywhere_close');
    assert.equal(f.intervals.size, 0);
  }
});

test("Enter opens auto-first or arrow selection and protects dirty saved locations", async () => {
  for (const select of [false, true]) {
    const f = await entryFixture();
    const other = {
      ...file,
      path: '/root/Other.kt',
      name: 'Other'
    };
    f.editor.openMachine = async () =>({
      readFilePrefixes: async () =>[file, other].map(r =>({
        path: r.path,
        text: 'class Foo {}'
      })),
      close: async () => true
    });
    f.api.registerProvider({
      name: 'files',
      kind: 'files',
      search: async () =>[file, other]
    });
    f.invoke('search_everywhere_open');
    f.change('Foo');
    await f.settle();
    if (select) f.invoke('search_everywhere_event', {
      panel_id: 73621,
      window_id: 1,
      widget_key: 'results',
      event_type: 'select',
      payload: {
        index: 1
      }
    });
    await f.settle();
    f.invoke('search_everywhere_enter');
    assert.equal(f.calls.find(c => c[0] === 'open')[2], select ? other.path : file.path);
    assert.equal(f.intervals.size, 0);
  }
  const f = await entryFixture();
  f.api.registerProvider({
    name: 'symbol',
    kind: 'symbols',
    search: async () =>[{
      ...file,
      kind: 'symbol',
      line: 1,
      col: 7
    }]
  });
  f.invoke('search_everywhere_open');
  f.change('Foo');
  await f.settle();
  f.editor.listBuffers().find((b: any) => b.path === file.path).modified = true;
  f.invoke('search_everywhere_enter');
  assert(!f.calls.some(c => c[0] === 'open'));
  f.invoke('search_everywhere_close');
  assert.equal(f.intervals.size, 0);
});
