import { loadConfig } from './lib/config.ts';
import { job, type Job } from './lib/run.ts';
import { compose, picker, tree, snapshots, changedRows, present, sourceAnchor, anchorOffset, selectedCode, type Presentation, type Anchor, type Stream } from './lib/ui.ts';
import { MAX_TEXT, bytes, path, type Adapter, type Diff, type Source } from './lib/model.ts';
import { BRAND_PALETTE as palette, LOADING_STEP_MS, loadingFrame, MARKER_RGB } from '../_shared/runtime_brand.ts';
import { changedLineIcon } from '../_shared/runtime_icons.ts';
(async function () {
  const editor = getEditor();
  const PICKER = 84621;
  const TREE = 84622;
  const MODE = 'vcs-diff';
  interface Session {
    window: number;
    authority: string;
    cwd: string;
    original: number;
    right: number;
    job: Job;
    adapters: Adapter[];
    adapter: Adapter | null;
    items: {
      key: string;
      label: string;
      disabled?: boolean
    }[];
    selected: number;
    title: string;
    pending: string;
    phase: number;
    timer: number | null;
    floating: boolean;
    explorerOwned: boolean;
    explorerBusy: boolean;
    cleaning: boolean;
    buffers: Set<number>;
    treeSplit: number | null;
    treeBuffer: number | null;
    viewer: number | null;
    diff: Diff | null;
    stream: Stream | null;
    presentation: Presentation | null;
    viewerAnchor: Anchor | null;
    presenting: boolean;
    source: Source | null;
    revision: string | null;
    layout: 'unified' | 'side-by-side';
    file: string | null;
    treeKey: string | null;
    contents: Map<string, [string, string]>;
    selecting: boolean;
    switching: boolean;
    expanded: string[] | null;
    blameBuffer: number | null;
    namespace: string
  }
  let session: Session | null = null;
  const deferred = new Set<Session>();
  const markerNamespace = 'vcs-diff:static-markers';
  const marked = new Set<number>();
  async function markers(currentSession: Session, contents: Map<string, [string, string]>) {
    for (const b of editor.listBuffers()) if (b.window_id === currentSession.window && marked.has(b.id)) {
      editor.clearLineIndicators(b.id, markerNamespace);
      marked.delete(b.id);
    }
    for (const b of editor.listBuffers()) {
      if (b.window_id !== currentSession.window || b.modified || !b.path.startsWith(currentSession.cwd + '/')) continue;
      const fileDiff = currentSession.diff?.files.find(fileDiff => fileDiff.newPath === b.path.slice(currentSession.cwd.length + 1));
      if (!fileDiff || fileDiff.binary) continue;
      const saved = contents.get(fileDiff.id)?.[1];
      if (saved === undefined || b.length > MAX_TEXT) continue;
      const text = await editor.getBufferText(b.id);
      if (!valid(currentSession) || editor.getBufferInfo(b.id)?.modified || text !== saved) continue;
      editor.clearLineIndicators(b.id, markerNamespace);
      marked.add(b.id);
      const lines = text.split('\n').length;
      for (const hunk of fileDiff.hunks) {
        for (const mark of changedRows(hunk)) {
          editor.setLineIndicator(b.id, Math.min(mark.line, lines - 1), markerNamespace,
            changedLineIcon[mark.kind], ...MARKER_RGB, 99);
        }
      }
    }
  }

  function owner(currentSession: Session) {
    return editor.activeWindow() === currentSession.window && editor.getAuthorityLabel() === currentSession.authority;
  }

  function valid(currentSession: Session) {
    return session === currentSession && owner(currentSession) && !currentSession.job.cancelled;
  }

  function focusEditor(currentSession: Session) {
    if (editor.listSplits().some(p => p.splitId === currentSession.right)) editor.focusSplit(currentSession.right);
  }

  async function explorerCommand(name: string) {
    if (!await editor.runCommand(name)) throw new Error("Native Explorer command unavailable: " + name);
    await editor.flush();
  }

  async function hideExplorer(currentSession: Session) {
    // Own restoration before dispatch: cancellation during Focus/Toggle also shows on close.
    currentSession.explorerOwned = true;
    currentSession.explorerBusy = true;
    try {
      await explorerCommand('Focus File Explorer');
      if (!valid(currentSession)) return;
      await explorerCommand('Toggle File Explorer');
      if (!valid(currentSession)) return;
      focusEditor(currentSession);
      await editor.flush();
    } finally {
      currentSession.explorerBusy = false;
      if (!valid(currentSession)) await cleanup();
    }
  }

  function draw(currentSession: Session) {
    if (!valid(currentSession)) return;
    if (currentSession.floating) editor.updateFloatingWidget(PICKER, picker(currentSession.title, currentSession.items, currentSession.selected, currentSession.pending, currentSession.phase));
    if (currentSession.treeBuffer !== null) {
      let comparisonLabel = 'Choose';
      if (currentSession.source) {
        comparisonLabel = currentSession.source;
        if (currentSession.revision) comparisonLabel += ' ' + currentSession.revision.slice(0, 8);
      }
      const comparisonBusy = !!currentSession.pending || currentSession.selecting || currentSession.switching;
      editor.updateWidgetPanel(TREE, tree(currentSession.diff, currentSession.file,
        currentSession.pending, currentSession.phase, currentSession.expanded, comparisonLabel,
        currentSession.treeKey, currentSession.layout, comparisonBusy));
    }
    if (currentSession.pending && currentSession.viewer !== null && !currentSession.stream) editor.setVirtualBufferContent(currentSession.viewer, [{
      text: currentSession.pending + ' ' + loadingFrame(currentSession.phase) + '\n',
      style: {
        fg: palette.accent
      }
    }]);
    if (currentSession.blameBuffer !== null && currentSession.pending) editor.addVirtualTextStyled(currentSession.blameBuffer, currentSession.namespace + 'pending', 0, '  ' + currentSession.pending + ' ' + loadingFrame(currentSession.phase), {
      fg: palette.loadingAccent
    }, false);
  }

  function pending(currentSession: Session, message: string) {
    currentSession.pending = message;
    if (message && currentSession.timer === null) currentSession.timer = editor.setInterval(LOADING_STEP_MS, 'vcs_diff_loading');
    if (!message && currentSession.timer !== null) {
      editor.clearInterval(currentSession.timer);
      currentSession.timer = null;
    }
    if (!message && currentSession.blameBuffer !== null) editor.removeVirtualText(currentSession.blameBuffer, currentSession.namespace + 'pending');
    draw(currentSession);
  }

  async function cleanup() {
    for (const currentSession of deferred) {
      if (!editor.listWindows().some(w => w.id === currentSession.window)) {
        deferred.delete(currentSession);
        continue;
      }
      if (!owner(currentSession) || currentSession.explorerBusy || currentSession.cleaning) continue;
      currentSession.cleaning = true;
      try {
        if (currentSession.floating) {
          editor.unmountFloatingWidget(PICKER);
          currentSession.floating = false;
        }
        if (currentSession.treeBuffer !== null && editor.getBufferInfo(currentSession.treeBuffer)?.window_id === currentSession.window) editor.unmountWidgetPanel(TREE);
        if (currentSession.blameBuffer !== null) editor.removeVirtualTextsByPrefix(currentSession.blameBuffer, currentSession.namespace);
        if (currentSession.treeSplit !== null && editor.listSplits().some(p => p.splitId === currentSession.treeSplit && p.bufferId === currentSession.treeBuffer)) editor.closeSplit(currentSession.treeSplit);
        if (currentSession.viewer !== null && editor.listSplits().some(p => p.splitId === currentSession.right && p.bufferId === currentSession.viewer)) {
          editor.focusSplit(currentSession.right);
          editor.showBuffer(currentSession.original);
        }
        for (const id of currentSession.buffers) if (editor.getBufferInfo(id)?.window_id === currentSession.window) editor.closeBuffer(id, true);
        await editor.flush();
        if (!owner(currentSession)) continue;
        // Remove only owned UI before showing native Explorer; never restore old visibility.
        if (currentSession.explorerOwned) {
          await explorerCommand('Focus File Explorer');
          if (!owner(currentSession)) continue;
          focusEditor(currentSession);
          await editor.flush();
          if (!owner(currentSession)) continue;
          currentSession.explorerOwned = false;
        }
        deferred.delete(currentSession);
      } catch (e) {
        editor.setStatus('VCS Diff cleanup: ' + String(e));
      } finally {
        currentSession.cleaning = false;
      }
    }
  }

  async function close() {
    const currentSession = session;
    if (currentSession) {
      session = null;
      currentSession.job.cancel();
      if (currentSession.timer !== null) {
        editor.clearInterval(currentSession.timer);
        currentSession.timer = null;
      }
      deferred.add(currentSession);
    }
    await cleanup();
  }

  async function fail(currentSession: Session, e: unknown) {
    if (!valid(currentSession)) return;
    pending(currentSession, '');
    if (currentSession.explorerOwned) {
      await close();
      if (owner(currentSession) && session === null) editor.setStatus('VCS Diff: ' + String(e));
      return;
    }
    if (currentSession.viewer !== null && !currentSession.stream) editor.setVirtualBufferContent(currentSession.viewer, [{
      text: 'Error: ' + String(e) + '\n'
    }]);
    editor.setStatus('VCS Diff: ' + String(e));
    if (currentSession.floating) {
      currentSession.title = 'Error: ' + String(e);
      currentSession.items = [{
        key: 'back',
        label: 'Back to sources'
      }];
      draw(currentSession);
    }
  }

  async function begin(blame = false) {
    await close();
    if ( [...deferred].some(currentSession => owner(currentSession))) throw new Error('VCS Diff cleanup pending; retry after returning to the owner context');
    const adapters = loadConfig(editor);
    const currentSession: Session = {
      window: editor.activeWindow(),
      authority: editor.getAuthorityLabel(),
      cwd: editor.getCwd(),
      original: editor.getActiveBufferId(),
      right: editor.getActiveSplitId(),
      job: job(editor, 15000, (editor.getPluginConfig() as {
        timeoutCommand?: string
      }).timeoutCommand),
      adapters,
      adapter: null,
      items: [],
      selected: 0,
      title: 'Choose adapter',
      pending: '',
      phase: 0,
      timer: null,
      floating: false,
      explorerOwned: false,
      explorerBusy: false,
      cleaning: false,
      buffers: new Set(),
      treeSplit: null,
      treeBuffer: null,
      viewer: null,
      diff: null,
      stream: null,
      presentation: null,
      viewerAnchor: null,
      presenting: false,
      source: null,
      revision: null,
      layout: 'unified',
      file: null,
      treeKey: null,
      contents: new Map(),
      selecting: false,
      switching: false,
      expanded: null,
      blameBuffer: blame ? editor.getActiveBufferId() : null,
      namespace: 'vcs-diff:' + Date.now() + ':'
    };
    session = currentSession;
    if (adapters.length === 1) {
      currentSession.adapter = adapters[0];
      if (blame) {
        await blameLoad(currentSession);
        return;
      }
      sources(currentSession);
    } else currentSession.items = adapters.map((a, i) => ({
      key: 'adapter:' + i,
      label: a.name
    }));
    mountPicker(currentSession);
  }

  function mountPicker(currentSession: Session) {
    currentSession.floating = editor.mountFloatingWidget(PICKER, picker(currentSession.title, currentSession.items, currentSession.selected, '', currentSession.phase), 65, 60, false, false, 'VCS Diff', true, false, MODE);
    if (!currentSession.floating) throw new Error('Cannot mount VCS picker');
    draw(currentSession);
  }

  function changeComparison() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession) || currentSession.viewer === null || currentSession.pending || currentSession.selecting || currentSession.switching || currentSession.presenting || currentSession.floating) return;
    sources(currentSession);
    mountPicker(currentSession);
  }

  function sources(currentSession: Session) {
    currentSession.title = currentSession.adapter!.name + ' · Diff source';
    currentSession.selected = 0;
    currentSession.items = ( [{
      key: 'unstaged',
      label: 'Unstaged · index → disk'
    }, {
      key: 'staged',
      label: 'Staged · HEAD → index'
    }, {
      key: 'commit',
      label: 'Enter commit · first parent'
    }, {
      key: 'history',
      label: 'Choose history · first parent'
    }, ...(currentSession.adapter!.capabilities.sources.includes('branch-index') ? [{
      key: 'branch-index',
      label: 'Branch + index · merge-base(base, HEAD) → index'
    }]: [])]).map(i => ({
      ...i,
      disabled: i.key === 'history' ? (!currentSession.adapter!.capabilities.history || !currentSession.adapter!.capabilities.sources.includes('commit')) : !currentSession.adapter!.capabilities.sources.includes(i.key as Source)
    }));
    draw(currentSession);
    if (currentSession.floating) editor.widgetMutate(PICKER, {
      kind: 'setSelectedIndex',
      widgetKey: 'choices',
      index: 0
    });
  }

  async function choose() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession) || currentSession.pending || currentSession.selecting || currentSession.switching || currentSession.presenting) return;
    const item = currentSession.items[currentSession.selected];
    if (!item || item.disabled) {
      editor.setStatus('Operation unavailable in this adapter');
      return;
    }
    currentSession.switching = true;
    try {
      if (item.key.startsWith('adapter:')) {
        currentSession.adapter = currentSession.adapters[Number(item.key.slice(8))];
        if (currentSession.blameBuffer !== null) {
          editor.unmountFloatingWidget(PICKER);
          currentSession.floating = false;
          await blameLoad(currentSession);
        } else sources(currentSession);
        return;
      }
      if (item.key === 'back') {
        sources(currentSession);
        return;
      }
      if (item.key === 'history') {
        pending(currentSession, 'Loading history');
        const commits = await currentSession.job.run('history', () => currentSession.adapter!.history! ({
          cwd: currentSession.cwd,
          limit: 100
        }), currentSession.cwd);
        if (!valid(currentSession)) return;
        pending(currentSession, '');
        currentSession.title = 'History · first parent';
        currentSession.items = commits.map(c => ({
          key: 'revision:' + c.revision,
          label: c.label
        }));
        currentSession.selected = 0;
        if (!currentSession.items.length) currentSession.title = 'No commits';
        draw(currentSession);
        if (currentSession.items.length) editor.widgetMutate(PICKER, {
          kind: 'setSelectedIndex',
          widgetKey: 'choices',
          index: 0
        });
        return;
      }
      let source = item.key as Source;
      let revision: string | null = null;
      if (item.key.startsWith('revision:')) {
        source = 'commit';
        revision = item.key.slice(9);
      } else if (source === 'commit') {
        pending(currentSession, 'Commit revision');
        revision = await editor.prompt('Commit revision', '');
        if (!valid(currentSession)) return;
        pending(currentSession, '');
        if (revision === null) return;
      }
      if (source === 'branch-index') {
        pending(currentSession, 'Branch base');
        revision = await editor.prompt('Branch base · merge-base(base, HEAD) → index', currentSession.revision && currentSession.source === 'branch-index' ? currentSession.revision : currentSession.adapter!.capabilities.defaultBase || '');
        if (!valid(currentSession)) return;
        pending(currentSession, '');
        if (revision === null) return;
      }
      await showDiff(currentSession, source, revision);
    } catch (e) {
      await fail(currentSession, e);
    } finally {
      currentSession.switching = false;
      draw(currentSession);
    }
  }

  async function own(currentSession: Session, options: CreateVirtualBufferOptions) {
    const r = await editor.createVirtualBuffer({
      ...options,
      readOnly: true,
      editingDisabled: true,
      mode: MODE
    });
    currentSession.buffers.add(r.bufferId);
    if (!valid(currentSession)) {
      editor.closeBuffer(r.bufferId, true);
      throw new Error('Cancelled');
    }
    return r.bufferId;
  }

  async function showDiff(currentSession: Session, source: Source, revision: string | null) {
    const previous = currentSession.diff?.files.find(fileDiff => fileDiff.id === currentSession.file);
    const selectedPath = previous?.newPath || previous?.oldPath;
    pending(currentSession, 'Loading diff');
    // Validate the entire patch before allocating viewer rows or native buffers.
    const diff = await currentSession.job.run('diff', () => currentSession.adapter!.diff({
      cwd: currentSession.cwd,
      source,
      revision
    }), currentSession.cwd);
    if (!valid(currentSession)) return;
    if (currentSession.viewer === null) {
      await hideExplorer(currentSession);
      if (!valid(currentSession)) return;
      const before = (editor.getConfig() as {
        file_explorer?: {
          side?: string
        }
      }).file_explorer?.side !== 'right';
      // Keep the picker visible until the owned viewer/tree exist.
      editor.focusSplit(currentSession.right);
      currentSession.viewer = await own(currentSession, {
        name: 'VCS Diff',
        entries: [{
          text: 'Loading diff ' + loadingFrame(0) + '\n'
        }],
        showLineNumbers: false,
        highlightCurrentLine: false
      });
      if (!valid(currentSession)) return;
      const left = await editor.createVirtualBufferInSplit({
        name: 'VCS changed files',
        mode: MODE,
        direction: 'vertical',
        before,
        ratio:.25,
        readOnly: true,
        editingDisabled: true,
        scrollable: false
      });
      currentSession.buffers.add(left.bufferId);
      currentSession.treeBuffer = left.bufferId;
      currentSession.treeSplit = left.splitId;
      if (!valid(currentSession)) {
        editor.closeSplit(left.splitId);
        editor.closeBuffer(left.bufferId, true);
        return;
      }
      editor.mountWidgetPanel(TREE, left.bufferId, tree(null, null, currentSession.pending, currentSession.phase, []));
    }
    if (currentSession.floating) {
      editor.unmountFloatingWidget(PICKER);
      currentSession.floating = false;
    }
    // A new comparison reuses owned UI, but never snapshot text from the old refs.
    currentSession.source = source;
    currentSession.revision = revision;
    currentSession.diff = diff;
    currentSession.contents.clear();
    currentSession.stream = null;
    currentSession.presentation = null;
    currentSession.viewerAnchor = null;
    for (const b of editor.listBuffers()) if (b.window_id === currentSession.window && marked.has(b.id)) {
      editor.clearLineIndicators(b.id, markerNamespace);
      marked.delete(b.id);
    }
    currentSession.file = (diff.files.find(fileDiff => (fileDiff.newPath || fileDiff.oldPath) === selectedPath) || diff.files[0])?.id || null;
    currentSession.treeKey = currentSession.file;
    const files = (tree(diff, currentSession.file, '', 0, currentSession.expanded) as any).children.find((c: any) => c.key === 'files');
    const expanded = new Set<string>(files.expandedKeys);
    const chosen = diff.files.find(fileDiff => fileDiff.id === currentSession.file);
    const parts = (chosen?.newPath || chosen?.oldPath || '').split('/');
    for (let i = 1; i < parts.length; i ++) expanded.add('dir:' + parts.slice(0, i).join('/'));
    currentSession.expanded = [...expanded];
    draw(currentSession);
    editor.widgetMutate(TREE, {
      kind: 'setExpandedKeys',
      widgetKey: 'files',
      keys: currentSession.expanded
    });
    showPreview(currentSession);
    if (!diff.files.length) {
      editor.clearNamespace(currentSession.viewer!, currentSession.namespace + 'row');
      editor.setSyntaxRegions(currentSession.viewer!, []);
      editor.setVirtualBufferContent(currentSession.viewer!, [{
        text: 'No changes\n'
      }]);
      pending(currentSession, '');
      return;
    }
    await selectFile(currentSession, currentSession.file!);
  }

  function showPreview(currentSession: Session) {
    // Only an explicit tree action reveals the preview. Queue one batch without an
    // await: there is no later restoration to steal a newer source/panel choice.
    if (!valid(currentSession) || currentSession.viewer === null || editor.getActiveSplitId() !== currentSession.treeSplit || editor.listSplits().find(p => p.splitId === currentSession.right)?.bufferId === currentSession.viewer) return;
    editor.focusSplit(currentSession.right);
    editor.showBuffer(currentSession.viewer);
    editor.focusSplit(currentSession.treeSplit!);
  }

  async function selectFile(currentSession: Session, key: string) {
    if (!valid(currentSession) || !currentSession.diff?.files.some(fileDiff => fileDiff.id === key)) return;
    currentSession.file = key;
    currentSession.treeKey = key;
    draw(currentSession);
    const files = (tree(currentSession.diff, key, '', 0, currentSession.expanded) as any).children.find((c: any) => c.key === 'files');
    editor.widgetMutate(TREE, {
      kind: 'setSelectedIndex',
      widgetKey: 'files',
      index: files.itemKeys.indexOf(key)
    });
    if (currentSession.selecting) return;
    currentSession.selecting = true;
    try {
      while (valid(currentSession)) {
        const selected = currentSession.file!;
        const fileDiff = currentSession.diff!.files.find(fileDiff => fileDiff.id === selected)!;
        if (fileDiff.hunks.some(h => h.lines === undefined) && currentSession.adapter!.capabilities.content) {
          pending(currentSession, 'Loading ' + (fileDiff.newPath || fileDiff.oldPath));
          try {
            await snapshots(currentSession.diff!, async ref => {
              if (currentSession.file !== selected) throw new Error('Selection changed');
              const c = await currentSession.job.run('content', () => currentSession.adapter!.content! ({
                cwd: currentSession.cwd,
                ...ref
              }), currentSession.cwd);
              if (!valid(currentSession)) throw new Error('Cancelled');
              if (currentSession.file !== selected) throw new Error('Selection changed');
              return c.text;
            }, selected, currentSession.contents);
          } catch (e) {
            if (valid(currentSession) && currentSession.file !== selected) continue;
            throw e;
          }
        }
        if (!valid(currentSession)) return;
        if (currentSession.file !== selected) continue;
        currentSession.stream = compose(currentSession.diff!, currentSession.contents, selected);
        // Mark only a snapshot explicitly available from legacy selected-file loading.
        if (currentSession.source === 'unstaged') await markers(currentSession, currentSession.contents);
        if (!valid(currentSession)) return;
        if (currentSession.file !== selected) continue;
        // Preview updates the owned buffer without changing the user's current pane.
        await layout(currentSession, {
          file: selected,
          side: 1,
          line: null
        }, false);
        if (!valid(currentSession)) return;
        if (currentSession.file !== selected) continue;
        editor.setSplitScroll(currentSession.right, 0);
        editor.setBufferCursor(currentSession.viewer!, 0);
        await editor.flush();
        if (!valid(currentSession)) return;
        if (currentSession.file !== selected) continue;
        pending(currentSession, '');
        break;
      }
    } finally {
      currentSession.selecting = false;
      draw(currentSession);
    }
  }

  function copyCode() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession) || !currentSession.presentation || editor.getActiveBufferId() !== currentSession.viewer) return;
    const range = editor.getPrimaryCursor()?.selection;
    if (!range) {
      editor.setStatus('Select code in the diff, then Copy Code Lines');
      return;
    }
    try {
      const text = selectedCode(currentSession.presentation, range.start, range.end);
      if (text === null) {
        editor.setStatus('Selection contains no code on this side');
        return;
      }
      editor.copyToClipboard(text);
      editor.setStatus('Copied source lines · starting side · without diff decorations');
    } catch (e) {
      editor.setStatus('VCS Diff: ' + String(e));
    }
  }

  async function openSource() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession) || !currentSession.diff || currentSession.pending) return;
    const inTree = editor.getActiveSplitId() === currentSession.treeSplit;
    if (inTree && !currentSession.diff.files.some(fileDiff => fileDiff.id === currentSession.treeKey)) return;
    if (!inTree && editor.getActiveBufferId() !== currentSession.viewer) return;
    const a = (!inTree && currentSession.presentation ? sourceAnchor(currentSession.presentation, editor.getCursorPosition()) : null) || {
      file: currentSession.file!,
      side: 1 as const,
      line: null
    };
    const fileDiff = currentSession.diff.files.find(fileDiff => fileDiff.id === a.file);
    if (!fileDiff) return;
    const relative = fileDiff.newPath || fileDiff.oldPath!;
    path(relative);
    const filename = editor.pathJoin(currentSession.cwd, relative);
    const existing = editor.findBufferByPath(filename);
    if (existing && editor.getBufferInfo(existing)?.window_id !== currentSession.window) return;
    if (!existing && !editor.fileStat(editor.localPath(filename))) {
      editor.setStatus('Source unavailable in working tree: ' + relative);
      return;
    }
    let line = a.line ?? 0;
    if (a.side === 0) {
      const rows = currentSession.stream?.rows || [];
      const at = rows.findIndex(r => r.old === a.line);
      if (at >= 0) {
        const next = rows.slice(at).find(r => r.next !== null);
        const previous = rows.slice(0, at).reverse().find(r => r.next !== null);
        line = next?.next ?? (previous?.next === undefined || previous.next === null ? 0 : previous.next + 1);
      }
    }
    editor.focusSplit(currentSession.right);
    // Showing an existing buffer preserves its ID and unsaved contents; never reload it.
    if (existing) editor.showBuffer(existing);
    else editor.openFileInSplit(currentSession.right, filename);
    await editor.flush();
    if (!valid(currentSession) || editor.getActiveSplitId() !== currentSession.right) return;
    const id = editor.getActiveBufferId();
    if (editor.getBufferInfo(id)?.path !== filename) return;
    const count = editor.getBufferInfo(id)?.line_count;
    if (count !== null && count !== undefined) line = Math.min(line, Math.max(0, count - 1));
    const offset = await editor.getLineStartPosition(line);
    if (!valid(currentSession) || editor.getActiveSplitId() !== currentSession.right || editor.getActiveBufferId() !== id) return;
    if (offset !== null) {
      editor.setBufferCursor(id, offset);
      editor.scrollBufferToLine(id, line);
    } else editor.setStatus('Source line unavailable: ' + relative);
  }

  function comparison(currentSession: Session) {
    return currentSession.adapter!.name + ' · ' + currentSession.source + (currentSession.revision ? ' · ' + currentSession.revision : '');
  }

  async function navigate(currentSession: Session, anchor: Anchor) {
    if (currentSession.viewer === null || !currentSession.presentation) return;
    editor.setBufferCursor(currentSession.viewer, anchorOffset(currentSession.presentation, anchor));
    await editor.flush();
    currentSession.viewerAnchor = anchor;
  }

  async function layout(currentSession: Session, anchor: Anchor, display = true) {
    if (!currentSession.stream || !valid(currentSession)) return;
    const cols = editor.listSplits().find(p => p.splitId === currentSession.right)?.width || 80;
    // Presentation budget is checked before allocating any native viewer buffer.
    const view = present(currentSession.stream, currentSession.layout, Math.max(19, cols - 2), text => editor.stringWidth(text), comparison(currentSession));
    currentSession.presenting = true;
    try {
      // Reuse the owned buffer: closing a displayed virtual buffer resets native cursor state.
      const id = currentSession.viewer!;
      editor.clearNamespace(id, currentSession.namespace + 'row');
      editor.setVirtualBufferContent(id, view.entries);
      currentSession.presentation = view;
      editor.setLineWrap(id, currentSession.right, false);
      editor.setSyntaxRegions(id, view.regions);
      // debt: native regions cannot isolate two code cells on one physical row in Fresh 0.5.2.
      // Explicit semantic foregrounds also suppress stale unified syntax when reusing the buffer.
      {
        let at = 0;
        for (const e of view.entries) {
          const end = at + bytes(e.text);
          if (e.style?.fg) editor.addOverlay(id, currentSession.namespace + 'row', at, end, {
            fg: e.style.fg
          });
          at = end;
        }
      }
      for (const b of view.backgrounds) editor.addOverlay(id, currentSession.namespace + 'row', b.start, b.end, {
        bg: b.bg,
        extendToLineEnd: b.full
      });
      if (display) {
        editor.focusSplit(currentSession.right);
        editor.showBuffer(id);
      }
      await editor.flush();
      if (!valid(currentSession)) return;
      await navigate(currentSession, anchor);
      editor.setStatus(comparison(currentSession) + ' · ' + currentSession.layout + ' · read-only · Enter: source · Ctrl+Shift+C: copy code lines · Tab: layout · Esc: close');
      draw(currentSession);
    } finally {
      currentSession.presenting = false;
    }
  }

  async function toggle() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession) || currentSession.pending || currentSession.selecting || currentSession.switching || !currentSession.stream || !currentSession.presentation) return;
    try {
      editor.focusSplit(currentSession.right);
      await editor.flush();
      const anchor = (editor.getActiveBufferId() === currentSession.viewer ? sourceAnchor(currentSession.presentation, editor.getCursorPosition()) : currentSession.viewerAnchor) || {
        file: currentSession.file!,
        side: 1 as const,
        line: null
      };
      if (!valid(currentSession)) return;
      currentSession.layout = currentSession.layout === 'unified' ? 'side-by-side' : 'unified';
      await layout(currentSession, anchor);
    } catch (e) {
      await fail(currentSession, e);
    }
  }

  async function blameLoad(currentSession: Session) {
    const id = currentSession.blameBuffer!;
    const info = editor.getBufferInfo(id);
    if (!currentSession.adapter!.capabilities.blame) throw new Error('Blame unavailable');
    if (!info?.path || info.modified || info.length > MAX_TEXT) throw new Error('Blame requires a saved local buffer below 4 MiB');
    const prefix = currentSession.cwd.endsWith('/') ? currentSession.cwd : currentSession.cwd + '/';
    if (!info.path.startsWith(prefix)) throw new Error('Buffer outside cwd');
    const relative = info.path.slice(prefix.length);
    path(relative);
    pending(currentSession, 'Loading blame');
    try {
      const blame = await currentSession.job.run('blame', () => currentSession.adapter!.blame! ({
        cwd: currentSession.cwd,
        path: relative
      }), currentSession.cwd);
      if (!valid(currentSession) || editor.getBufferInfo(id)?.modified) return;
      const text = await editor.getBufferText(id);
      if (!valid(currentSession) || editor.getBufferInfo(id)?.modified) return;
      let offset = 0;
      const lines = text.split('\n');
      const starts: number[] = [];
      for (const line of lines) {
        starts.push(offset);
        offset += unescape(encodeURIComponent(line + '\n')).length;
      }
      for (const r of blame.ranges) {
        if (r.endLine > lines.length) throw new Error('Blame exceeds buffer lines');
        for (let i = r.startLine; i < r.endLine; i ++) editor.addVirtualTextStyled(id, currentSession.namespace + i, starts[i] + unescape(encodeURIComponent(lines[i])).length, '  ' + r.label, {
          fg: palette.secondary
        }, false);
      }
      editor.setStatus('Inline blame · ' + currentSession.adapter!.name + ' · edit removes stale labels');
    } finally {
      if (valid(currentSession)) pending(currentSession, '');
    }
  }
  registerHandler('vcs_diff_open', () => begin().catch (e => editor.setStatus('VCS Diff: ' + String(e))));
  registerHandler('vcs_diff_blame', () => begin(true).catch (e => {
    const currentSession = session;
    if (currentSession) fail(currentSession, e);
    else editor.setStatus('VCS Diff: ' + String(e));
  }));
  registerHandler('vcs_diff_enter', () => session?.floating ? choose() : openSource());
  registerHandler('vcs_diff_source', () => openSource());
  registerHandler('vcs_diff_comparison', () => changeComparison());
  registerHandler('vcs_diff_copy', () => copyCode());
  registerHandler('vcs_diff_close', () => close());
  registerHandler('vcs_diff_layout', () => toggle());
  registerHandler('vcs_diff_loading', () => {
    const currentSession = session;
    if (!currentSession) return;
    if (!valid(currentSession)) {
      close();
      return;
    }
    if (currentSession.pending) {
      currentSession.phase ++;
      draw(currentSession);
    } else pending(currentSession, '');
  });
  registerHandler('vcs_diff_event', async (ev: WidgetEvent) => {
    const currentSession = session;
    if (!currentSession || ![PICKER, TREE].includes(ev.panel_id)) return;
    if (ev.event_type === 'cancel') {
      await close();
      return;
    }
    if (!valid(currentSession)) return;
    try {
      if (ev.panel_id === PICKER && currentSession.floating && ev.widget_key === 'choices' && ['select', 'activate'].includes(ev.event_type)) {
        currentSession.selected = Number(ev.payload.index);
        if (ev.event_type === 'activate') await choose();
      }
      if (ev.panel_id === TREE && ev.widget_key === 'files') {
        if (currentSession.switching) return;
        if (ev.event_type === 'expand') {
          const dirs = new Set<string>();
          for (const fileDiff of currentSession.diff?.files || []) {
            const parts = (fileDiff.newPath || fileDiff.oldPath!).split('/');
            for (let i = 1; i < parts.length; i ++) dirs.add('dir:' + parts.slice(0, i).join('/'));
          }
          const keys = new Set(currentSession.expanded ?? [...dirs]);
          const key = String(ev.payload.key);
          if (ev.payload.expanded) keys.add(key);
          else keys.delete(key);
          currentSession.expanded = [...keys];
          currentSession.treeKey = key;
          draw(currentSession);
          return;
        }
        const key = String(ev.payload.key);
        if ( ['select', 'activate'].includes(ev.event_type)) {
          currentSession.treeKey = key;
          if (currentSession.diff?.files.some(fileDiff => fileDiff.id === key)) {
            showPreview(currentSession);
            if (currentSession.file !== key) await selectFile(currentSession, key);
            if (ev.event_type === 'activate' && valid(currentSession) && currentSession.file === key && !currentSession.selecting) await openSource();
          } else draw(currentSession);
        }
      }
      if (ev.panel_id === TREE && ['click', 'activate'].includes(ev.event_type)) {
        if (ev.widget_key === 'layout') await toggle();
        if (ev.widget_key === 'comparison') changeComparison();
        if (ev.widget_key === 'close') await close();
      }
    } catch (e) {
      await fail(currentSession, e);
    }
  });
  editor.on('widget_event', 'vcs_diff_event');
  registerHandler('vcs_diff_changed', (ev: {
    buffer_id: number
  }) => {
    if (marked.has(ev.buffer_id)) {
      editor.clearLineIndicators(ev.buffer_id, markerNamespace);
      marked.delete(ev.buffer_id);
    }
    const currentSession = session;
    if (currentSession?.blameBuffer === ev.buffer_id) {
      currentSession.job.cancel();
      editor.removeVirtualTextsByPrefix(ev.buffer_id, currentSession.namespace);
      if (currentSession.timer !== null) editor.clearInterval(currentSession.timer);
      currentSession.timer = null;
      currentSession.pending = '';
      editor.setStatus('Inline blame removed: unsaved edits');
    }
  });
  editor.on('after_insert', 'vcs_diff_changed');
  editor.on('after_delete', 'vcs_diff_changed');
  registerHandler('vcs_diff_context', async () => {
    const currentSession = session;
    if (currentSession && !valid(currentSession)) await close();
    else await cleanup();
  });
  editor.on('authority_changed', 'vcs_diff_context');
  editor.on('active_window_changed', 'vcs_diff_context');
  // Fresh 0.5.2 exposes only the active cursor getter; retain the viewer's own moves.
  registerHandler('vcs_diff_cursor', (ev: {
    buffer_id: number;
    new_position: number
  }) => {
    const currentSession = session;
    if (currentSession?.presentation && ev.buffer_id === currentSession.viewer && !currentSession.presenting) currentSession.viewerAnchor = sourceAnchor(currentSession.presentation, ev.new_position);
  });
  editor.on('cursor_moved', 'vcs_diff_cursor');
  registerHandler('vcs_diff_resize', async () => {
    const currentSession = session;
    if (!currentSession) return;
    draw(currentSession);
    if (currentSession.stream && currentSession.presentation && !currentSession.pending) {
      const anchor = (editor.getActiveBufferId() === currentSession.viewer ? sourceAnchor(currentSession.presentation, editor.getCursorPosition()) : currentSession.viewerAnchor) || {
        file: currentSession.file!,
        side: 1 as const,
        line: null
      };
      try {
        await layout(currentSession, anchor, false);
      } catch (e) {
        await fail(currentSession, e);
      }
    }
  });
  editor.on('resize', 'vcs_diff_resize');
  editor.defineMode(MODE, [ ['Enter', 'vcs_diff_enter'], ['C-S-c', 'vcs_diff_copy', 'shortcut'], ['Escape', 'vcs_diff_close', 'shortcut'], ['Tab', 'vcs_diff_layout', 'shortcut']], true, true, false);
  editor.registerCommand('VCS Diff Change Comparison', 'Choose branch + index, unstaged, staged or commit/history in this diff tab', 'vcs_diff_comparison', MODE);
  editor.registerCommand('VCS Diff Copy Code Lines', 'Copy selected source lines from the starting diff side', 'vcs_diff_copy', MODE);
  editor.registerCommand('VCS Diff Open Source', 'Open working-tree source at the diff line; keep unsaved buffers', 'vcs_diff_source', MODE);
  editor.registerCommand('VCS Diff', 'Read-only diff picker', 'vcs_diff_open');
  editor.registerCommand('VCS Inline Blame', 'Adapter labels on saved lines', 'vcs_diff_blame');
})().catch (e => getEditor().setStatus('VCS Diff: ' + String(e)));
