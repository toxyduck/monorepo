import { assertStandalone } from '../../_shared/package_checks.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { build, inputs } from '../scripts/build-package.mjs';
test('package is reproducible, self-contained, exact-input and preset-independent', async () => {
  assert(process.env.ESBUILD_PREFIX, 'Set ESBUILD_PREFIX to isolated esbuild 0.25.12');
  const temp = await mkdtemp(path.join(tmpdir(), 'vcs-package-'));
  try {
    for (const name of ['one', 'two']) {
      const meta = await build(process.env.ESBUILD_PREFIX, path.join(temp, name));
      assert.deepEqual(Object.keys(meta.inputs).sort(), inputs);
      assert.deepEqual((await readdir(path.join(temp, name))).sort(), ['GUIDE.md', 'README.md', 'package.json', 'presets', 'vcs_diff.ts']);
      assert.deepEqual((await readdir(path.join(temp, name, 'presets'))).sort(), ['arc.js', 'git.js', 'patch.js']);
    }
    for (const file of ['GUIDE.md', 'README.md', 'package.json', 'vcs_diff.ts', 'presets/git.js', 'presets/arc.js', 'presets/patch.js']) assert.deepEqual(await readFile(path.join(temp, 'one', file)), await readFile(path.join(temp, 'two', file)));
    const bundle = await readFile(path.join(temp, 'one/vcs_diff.ts'), 'utf8');
    assertStandalone(bundle);
    assert(!/command:\s*["'](?:git|arc)["']/.test(bundle), 'VCS-specific commands must not be bundled');
    const handlers = new Map(),
    commands = [],
    events = [];
    runInNewContext(bundle, {
      getEditor: () =>({
        on: (...v) => events.push(v),
        defineMode() {
        },
        registerCommand: (...v) => commands.push(v),
        setStatus: (v) => assert.fail(v)
      }),
      registerHandler: (name, fn) => handlers.set(name, fn)
    });
    assert.deepEqual(commands.map(c => c[0]), ['VCS Diff Change Comparison', 'VCS Diff Copy Code Lines', 'VCS Diff Open Source', 'VCS Diff', 'VCS Inline Blame']);
    for (const c of commands) assert.equal(typeof handlers.get(c[2]), 'function');
    assert(!events.some(e => e[0] === 'mouse_click'), 'No VCS gutter click/preview handler');
    // Exercise the packaged handlers and exact native tree-event shape; this is
    // a host contract test, not native ANSI evidence (the PTY suite owns that).
    const payload = {
      files: ['one', 'two'].map((id, i) =>({
        id,
        oldPath: id + '.ts',
        newPath: id + '.ts',
        status: 'modified',
        added: 1,
        deleted: 1,
        binary: false,
        before: {
          path: id + '.ts',
          revision: 'HEAD'
        },
        after: {
          path: id + '.ts',
          revision: 'WORKTREE'
        },
        hunks: [{
          oldStart: 10 + i * 100,
          oldCount: 1,
          newStart: 10 + i * 100,
          newCount: 1,
          ops: '-+',
          lines: ['old_' + id, 'new_' + id]
        }]
      }))
    };
    const h = new Map(),
    buffers = new Map( [ [1, {
      id: 1,
      path: '/fixture/source.ts',
      window_id: 1,
      modified: false,
      length: 0
    }]]),
    splits = [{
      splitId: 1,
      bufferId: 1,
      width: 80
    }];
    let id = 1,
    active = 1,
    content = '',
    config = '',
    calls = 0,
    mutations = [],
    status = '',
    panel,
    resetScroll = false,
    onResetFlush = null,
    window = 1,
    authority = '',
    explorer = true,
    side = 'left',
    onCommand = null,
    onFlush = null,
    clipboard = null,
    selection = null,
    cursor = 0,
    jumpLine = null,
    onLineRead = null;
    const explorerActions = [];
    const editor = {
      on() {
      },
      defineMode() {
      },
      registerCommand() {
      },
      setStatus: s => {
        status = s;
      },
      activeWindow: () => window,
      getAuthorityLabel: () => authority,
      getCwd: () => '/fixture',
      getActiveBufferId: () => splits.find(s => s.splitId === active).bufferId,
      getActiveSplitId: () => active,
      getConfig: () =>({
        file_explorer: {
          side
        }
      }),
      runCommand: async name => {
        explorerActions.push({
          name,
          window,
          authority
        });
        if (name === 'Focus File Explorer') explorer = true;
        else if (name === 'Toggle File Explorer') explorer = !explorer;
        else return false;
        const inject = onCommand;
        onCommand = null;
        if (inject) await inject(name);
        return true;
      },
      getPluginConfig: () =>({
        adapterConfig: 'config.js'
      }),
      getConfigDir: () => '/config',
      pathIsAbsolute: path.isAbsolute,
      pathJoin: path.join,
      pathDirname: path.dirname,
      localPath: p => p,
      readFile: () => config,
      listWindows: () =>[{
        id: 1
      }, {
        id: 2
      }],
      listBuffers: () =>[...buffers.values()],
      listSplits: () => splits,
      getBufferInfo: n => buffers.get(n),
      getBufferText: async n => buffers.get(n).text || '',
      getCursorPosition: () => cursor,
      getPrimaryCursor: () =>({
        position: cursor,
        selection
      }),
      copyToClipboard: text => {
        clipboard = text;
      },
      findBufferByPath: p =>[...buffers.values()].find(b => b.path === p)?.id || 0,
      getLineStartPosition: async line => {
        jumpLine = line;
        const inject = onLineRead;
        onLineRead = null;
        if (inject) await inject();
        return line * 8;
      },
      scrollBufferToLine() {
      },
      stringWidth: s => Array.from(s).length,
      focusSplit: n => {
        active = n;
      },
      showBuffer: n => {
        splits.find(s => s.splitId === active).bufferId = n;
      },
      flush: async () => {
        const injectFlush = onFlush;
        onFlush = null;
        if (injectFlush) await injectFlush();
        if (resetScroll) {
          resetScroll = false;
          const inject = onResetFlush;
          onResetFlush = null;
          if (inject) await inject();
        }
      },
      setBufferCursor: (n, pos) => {
        buffers.get(n).cursor = pos;
      },
      setSplitScroll() {
        resetScroll = true;
      },
      setLineWrap() {
      },
      setSyntaxRegions() {
      },
      clearNamespace() {
      },
      addOverlay() {
      },
      clearLineIndicators() {
      },
      setVirtualBufferContent: (n, entries) => {
        buffers.get(n).text = entries.map(e => e.text).join('');
      },
      createVirtualBuffer: async opts => {
        const bufferId = ++ id;
        buffers.set(bufferId, {
          id: bufferId,
          window_id: 1,
          name: opts.name,
          path: '',
          text: ''
        });
        splits[0].bufferId = bufferId;
        return {
          bufferId
        };
      },
      createVirtualBufferInSplit: async opts => {
        assert.equal(opts.before, side === 'left');
        assert.equal(explorer, false);
        const bufferId = ++ id;
        buffers.set(bufferId, {
          id: bufferId,
          window_id: 1,
          path: '',
          text: ''
        });
        splits.push({
          splitId: 2,
          bufferId,
          width: 25
        });
        return {
          bufferId,
          splitId: 2
        };
      },
      closeSplit: n => {
        splits.splice(splits.findIndex(s => s.splitId === n), 1);
      },
      closeBuffer: n => buffers.delete(n),
      mountFloatingWidget: () => true,
      updateFloatingWidget() {
      },
      unmountFloatingWidget() {
      },
      mountWidgetPanel() {
      },
      unmountWidgetPanel() {
      },
      updateWidgetPanel: (_, v) => {
        panel = v;
      },
      widgetMutate: (_, v) => {
        mutations.push(v);
      },
      setInterval: () => 1,
      clearInterval() {
      },
      scratchCreate: () => 'token',
      scratchPath: () => '/tmp/token',
      scratchDiscard() {
      },
      fileStat: () =>({
        size: content.length
      }),
      delay: async () => {
      },
      openMachine: async () =>({
        readFilePrefixes: async () =>[{
          text: content
        }],
        close: async () => {
        }
      }),
      spawnProcess: async (_cmd, args) => {
        if (args[0] === '--version') return {
          exit_code: 0,
          stdout: 'timeout (GNU coreutils) 9.4',
          stderr: ''
        };
        calls ++;
        return {
          exit_code: 0,
          stdout: '',
          stderr: ''
        };
      }
    };
    const setConfig = () => {
      content = JSON.stringify(payload);
      config = `({adapters:[{name:'Payload',capabilities:{sources:['unstaged'],history:false,content:true,blame:false},diff:()=>({command:'printf',args:[],parse:JSON.parse}),content:()=>{globalThis.contentCalls++;throw new Error('Unexpected content call')}}]})`;
    };
    setConfig();
    const realm = {
      getEditor: () => editor,
      registerHandler: (name, fn) => h.set(name, fn),
      contentCalls: 0
    };
    runInNewContext(bundle, realm);
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    assert.equal(calls, 1);
    assert.equal(id, 3);
    const viewer = 2,
    text = () => buffers.get(viewer).text;
    assert(text().includes('new_one'));
    assert(!text().includes('new_two'));
    active = 2;
    await h.get('vcs_diff_event')({
      panel_id: 84622,
      widget_key: 'files',
      event_type: 'select',
      payload: {
        index: 1,
        key: 'two',
        via: 'click'
      }
    });
    assert.equal(active, 2, 'Preview must keep tree focus');
    assert(text().includes('two.ts'));
    assert(text().includes('new_two'));
    assert(text().includes('111'));
    assert(!text().includes('old_one'));
    assert.equal(calls, 1);
    assert.equal(mutations.at(- 1).index, 1);
    assert.equal(panel.children.find(c => c.key === 'files').selectedIndex, 1);
    // R1: inject the newer selection only in the final flush after scroll reset,
    // not in layout's earlier flushes. The in-flight handler must render it.
    let injected = 0;
    onResetFlush = async () => {
      injected ++;
      assert(text().includes('new_one'));
      assert.equal(panel.children.find(c => c.key === 'files').selectedIndex, 0);
      await h.get('vcs_diff_event')({
        panel_id: 84622,
        widget_key: 'files',
        event_type: 'select',
        payload: {
          index: 1,
          key: 'two',
          via: 'click'
        }
      });
    };
    await h.get('vcs_diff_event')({
      panel_id: 84622,
      widget_key: 'files',
      event_type: 'select',
      payload: {
        index: 0,
        key: 'one',
        via: 'click'
      }
    });
    assert.equal(injected, 1);
    assert.equal(panel.children.find(c => c.key === 'files').selectedIndex, 1);
    assert(text().includes('two.ts'));
    assert(text().includes('new_two'));
    assert(!text().includes('new_one'));
    assert.equal(calls, 1);
    assert.equal(realm.contentCalls, 0);
    await h.get('vcs_diff_layout')();
    active = 2;
    await h.get('vcs_diff_resize')();
    assert.equal(active, 2);
    assert.equal(calls, 1);
    assert(text().split('\n').some(line => line.includes('new_two') && line.length === 77), 'Use viewer width, not the active tree width');
    // An explicit source switch during a preview await must not be undone.
    onFlush = () => {
      active = 1;
      editor.showBuffer(1);
    };
    await h.get('vcs_diff_event')({
      panel_id: 84622,
      widget_key: 'files',
      event_type: 'select',
      payload: {
        key: 'one'
      }
    });
    assert.equal(active, 1);
    assert.equal(splits[0].bufferId, 1);
    assert(text().includes('new_one'));
    await h.get('vcs_diff_resize')();
    assert.equal(active, 1);
    assert.equal(splits[0].bufferId, 1);
    editor.showBuffer(viewer);
    const codePosition = () => Buffer.byteLength(text().slice(0, text().indexOf('new_one')));
    selection = {
      start: codePosition(),
      end: codePosition() + 7
    };
    await h.get('vcs_diff_copy')();
    assert.equal(clipboard, 'new_one\n');
    active = 2;
    await h.get('vcs_diff_copy')();
    assert.equal(clipboard, 'new_one\n');
    // Existing modified source is shown directly: no open/reload API is invoked.
    Object.assign(buffers.get(1), {
      path: '/fixture/one.ts',
      modified: true,
      text: 'unsaved source',
      line_count: 12
    });
    active = 1;
    cursor = codePosition();
    await h.get('vcs_diff_source')();
    assert.equal(splits[0].bufferId, 1);
    assert.equal(buffers.get(1).text, 'unsaved source');
    assert.equal(buffers.get(1).modified, true);
    assert.equal(jumpLine, 10);
    editor.showBuffer(viewer);
    onLineRead = () => {
      active = 2;
    };
    const oldCursor = buffers.get(1).cursor;
    await h.get('vcs_diff_source')();
    assert.equal(active, 2);
    assert.equal(buffers.get(1).cursor, oldCursor, 'Do not steal focus/caret after the user switches panes');
    active = 2;
    await h.get('vcs_diff_event')({
      panel_id: 84622,
      widget_key: 'files',
      event_type: 'select',
      payload: {
        key: 'two'
      }
    });
    assert.equal(active, 2);
    assert.equal(splits[0].bufferId, viewer, 'A later explicit tree selection reveals its preview');
    assert(text().includes('new_two'));
    assert.equal(buffers.get(1).text, 'unsaved source');
    active = 1;
    editor.showBuffer(viewer);
    // Cancellation at the same await still releases the owned buffers/split.
    onResetFlush = () => h.get('vcs_diff_close')();
    await h.get('vcs_diff_event')({
      panel_id: 84622,
      widget_key: 'files',
      event_type: 'select',
      payload: {
        index: 0,
        key: 'one',
        via: 'click'
      }
    });
    assert.equal(buffers.size, 1);
    assert.equal(splits.length, 1);
    assert.equal(splits[0].bufferId, 1);
    assert.equal(calls, 1);
    assert.equal(realm.contentCalls, 0);
    // P4: four initial states normalize to hidden during diff and shown after close.
    for (const initialSide of ['left', 'right']) for (const shown of [false, true]) {
      side = initialSide;
      explorer = shown;
      setConfig();
      await h.get('vcs_diff_open')();
      await h.get('vcs_diff_enter')();
      assert.equal(explorer, false);
      await h.get('vcs_diff_close')();
      assert.equal(explorer, true);
      assert.equal(splits.length, 1);
      assert.equal(active, 1);
    }
    // Cancellation while either command or its flush is awaiting must not lose restoration.
    for (const point of ['focus', 'toggle', 'focus-flush', 'toggle-flush']) {
      setConfig();
      explorer = false;
      await h.get('vcs_diff_open')();
      const cancel = () => h.get('vcs_diff_close')();
      if (point === 'focus') onCommand = cancel;
      if (point === 'toggle') onCommand = () => {
        onCommand = cancel;
      };
      if (point === 'focus-flush') onCommand = () => {
        onFlush = cancel;
      };
      if (point === 'toggle-flush') onCommand = () => {
        onCommand = () => {
          onFlush = cancel;
        };
      };
      await h.get('vcs_diff_enter')();
      assert.equal(explorer, true, point);
      assert.equal(splits.length, 1);
      assert.equal(buffers.size, 1);
    }
    // Owner changes defer restoration; a new owner session cannot race late cleanup.
    setConfig();
    await h.get('vcs_diff_open')();
    onCommand = async () => {
      window = 2;
      authority = 'remote';
      await h.get('vcs_diff_context')();
    };
    const actions = explorerActions.length;
    await h.get('vcs_diff_enter')();
    assert.equal(explorerActions.length, actions + 1);
    window = 1;
    authority = '';
    await h.get('vcs_diff_context')();
    assert.equal(explorer, true);
    setConfig();
    await h.get('vcs_diff_open')();
    onCommand = async () => {
      await h.get('vcs_diff_close')();
      await h.get('vcs_diff_open')();
      assert.match(status, /cleanup pending/);
    };
    await h.get('vcs_diff_enter')();
    assert.equal(explorer, true);
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    assert.equal(explorer, false);
    await h.get('vcs_diff_close')();
    assert.equal(explorer, true);
    // A failed hide dispatch is an explicit error and removes owned UI.
    const dispatch = editor.runCommand;
    editor.runCommand = async name => name === 'Toggle File Explorer' ? false : dispatch(name);
    setConfig();
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(status, /command unavailable/);
    assert.equal(explorer, true);
    assert.equal(buffers.size, 1);
    editor.runCommand = dispatch;
    payload.files[0].oldPath = payload.files[0].newPath = 'nested/inner/one.ts';
    setConfig();
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    active = 2;
    const previewText = [...buffers.values()].find(b => b.name === 'VCS Diff').text;
    for (const expanded of [false, true, false, true]) {
      await h.get('vcs_diff_event')({
        panel_id: 84622,
        widget_key: 'files',
        event_type: 'expand',
        payload: {
          key: 'dir:nested',
          expanded
        }
      });
      await h.get('vcs_diff_resize')();
      const files = panel.children.find(c => c.key === 'files');
      assert.equal(files.expandedKeys.includes('dir:nested'), expanded);
      assert.equal(files.selectedIndex, 0);
      assert.equal(active, 2);
      await h.get('vcs_diff_event')({
        panel_id: 84622,
        widget_key: 'files',
        event_type: 'activate',
        payload: {
          key: 'dir:nested'
        }
      });
      await h.get('vcs_diff_enter')();
      assert.equal(active, 2);
      assert.equal( [...buffers.values()].find(b => b.name === 'VCS Diff').text, previewText);
    }
    assert(mutations.filter(m => m.kind === 'setSelectedIndex').every(m => m.index >= 0));
    await h.get('vcs_diff_close')();
    // Comparison changes keep owned UI and invalidate same-id legacy snapshots.
    realm.legacyCalls = 0;
    content = '{}';
    config = `({adapters:[{name:'Legacy',capabilities:{sources:['unstaged','staged','commit'],history:false,content:true,blame:false},diff:p=>({command:'printf',args:[],parse:()=>({files:[{id:'same-id',oldPath:'legacy.ts',newPath:'legacy.ts',status:'modified',added:1,deleted:1,binary:false,before:{path:'legacy.ts',revision:p.source+'-before'},after:{path:'legacy.ts',revision:p.source+'-after'},hunks:[{oldStart:0,newStart:0,oldCount:1,newCount:1,ops:'-+'}]}]})}),content:ref=>({command:'printf',args:[],parse:()=>{globalThis.legacyCalls++;return {text:ref.revision+'\\n'};}})}]})`;
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    active = 2;
    const owned = [...buffers.values()].find(b => b.name === 'VCS Diff'),
    geometry = splits.map(s =>[s.splitId, s.bufferId]),
    allocations = id,
    actionsBefore = explorerActions.length;
    assert(owned.text.includes('unstaged-after'));
    assert.equal(realm.legacyCalls, 2);
    await h.get('vcs_diff_layout')();
    assert.equal(realm.legacyCalls, 2);
    active = 2;
    await h.get('vcs_diff_comparison')();
    assert.equal(panel.children.find(c => c.key === 'comparison').disabled, false);
    const dispatchSpawn = editor.spawnProcess,
    delayBefore = editor.delay;
    editor.delay = async () => {
      await new Promise(resolve => setImmediate(resolve));
    };
    let release = null,
    holdNext = true;
    editor.spawnProcess = (...args) => {
      if (holdNext) {
        holdNext = false;
        return new Promise(resolve => {
          release = () => resolve(dispatchSpawn(...args));
        });
      }
      return dispatchSpawn(...args);
    };
    const changing = h.get('vcs_diff_event')({
      panel_id: 84621,
      widget_key: 'choices',
      event_type: 'activate',
      payload: {
        index: 1,
        key: 'staged'
      }
    });
    await new Promise(resolve => setImmediate(resolve));
    const beforeBusy = calls;
    await h.get('vcs_diff_comparison')();
    await h.get('vcs_diff_enter')();
    assert.equal(calls, beforeBusy);
    assert.equal(panel.children.find(c => c.key === 'comparison').disabled, true);
    release();
    await changing;
    assert.equal(calls, beforeBusy + 3);
    assert.equal(realm.legacyCalls, 4);
    assert(owned.text.includes('staged-after'));
    assert(!owned.text.includes('unstaged-after'));
    assert.equal(id, allocations);
    assert.deepEqual(splits.map(s =>[s.splitId, s.bufferId]), geometry);
    assert.equal(explorerActions.length, actionsBefore);
    // A cancelled old comparison cannot replace a newer session's picker/data.
    await h.get('vcs_diff_comparison')();
    holdNext = true;
    const cancelled = h.get('vcs_diff_event')({
      panel_id: 84621,
      widget_key: 'choices',
      event_type: 'activate',
      payload: {
        index: 0,
        key: 'unstaged'
      }
    });
    await new Promise(resolve => setImmediate(resolve));
    await h.get('vcs_diff_close')();
    setConfig();
    await h.get('vcs_diff_open')();
    release();
    await cancelled;
    assert.equal(buffers.size, 1);
    assert.equal(splits.length, 1);
    assert.equal(id, allocations);
    await h.get('vcs_diff_close')();
    editor.spawnProcess = dispatchSpawn;
    editor.delay = delayBefore;
    // New capability is opt-in; base prompt cancellation leaves the old owned diff intact.
    setConfig();
    config = config.replace("sources:['unstaged']", "sources:['unstaged','staged','branch-index'],defaultBase:'@{upstream}'");
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    const netOwned = [...buffers.values()].find(b => b.name === 'VCS Diff'),
    netGeometry = splits.map(s =>[s.splitId, s.bufferId]),
    netAllocations = id,
    netCalls = calls,
    netExplorer = explorerActions.length,
    netText = netOwned.text;
    editor.prompt = async (label, initial) => {
      assert.match(label, /merge-base/);
      assert.equal(initial, '@{upstream}');
      return null;
    };
    await h.get('vcs_diff_comparison')();
    await h.get('vcs_diff_event')({
      panel_id: 84621,
      widget_key: 'choices',
      event_type: 'activate',
      payload: {
        index: 4,
        key: 'branch-index'
      }
    });
    assert.equal(calls, netCalls);
    assert.equal(netOwned.text, netText);
    assert.deepEqual(splits.map(s =>[s.splitId, s.bufferId]), netGeometry);
    editor.prompt = async () => 'edited-base';
    await h.get('vcs_diff_event')({
      panel_id: 84621,
      widget_key: 'choices',
      event_type: 'activate',
      payload: {
        index: 4,
        key: 'branch-index'
      }
    });
    assert.equal(calls, netCalls + 1);
    assert.equal(id, netAllocations);
    assert.equal(explorerActions.length, netExplorer);
    assert.deepEqual(splits.map(s =>[s.splitId, s.bufferId]), netGeometry);
    assert.equal(realm.contentCalls, 0);
    await h.get('vcs_diff_close')();
    payload.files[0].hunks[0].lines = [];
    setConfig();
    const allocated = id;
    await h.get('vcs_diff_open')();
    await h.get('vcs_diff_enter')();
    assert.match(status, /Hunk payload length mismatch/);
    assert.equal(id, allocated, 'Invalid supplied payload must not allocate native buffers');
  } finally {
    await rm(temp, {
      recursive: true,
      force: true
    });
  }
});
