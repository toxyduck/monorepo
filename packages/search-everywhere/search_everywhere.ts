import { configure, defaults, validateProvider } from "./lib/config.ts";
import type { Config } from "./lib/config.ts";
import { canonicalPath, key, previewMatches, utf16ToByte, type Provider, type SearchResult } from "./lib/model.ts";
import { diskResults, grep } from "./lib/providers.ts";
import { rank } from "./lib/rank.ts";
import { cancellation, enterAction, initial, isCurrent, replaceResults, type State } from "./lib/search.ts";
import { spec } from "./lib/ui.ts";
import { BRAND_PALETTE, LOADING_STEP_MS } from "../_shared/runtime_brand.ts";
const editor = getEditor();
const PANEL = 73621, MODE = "search-everywhere";
const WIDTH_PCT = 78, HEIGHT_PCT = 65;
let config = defaults();
const providers = new Map<string, Provider>();
// Busy remains set until the actual promise settles, including after timeout/cancel.
// Custom providers may be uncancellable; never accumulate calls per provider.
const busy = new Set<string>();
const queued = new Map<string, () => void>();
interface Session {
  state: State;
  windowId: number;
  splitId: number;
  root: string;
  authority: string;
  cancel: (() => void)[];
  preview: TextPropertyEntry[];
  previewToken: number;
  previewBusy: boolean;
  original: SplitSnapshot;
  cursor: number;
  ownedPreview: number | null;
  foreignPreview: boolean;
  mounted: boolean;
  jobs: Set<{
    deadline: number;
    timeout: () => void
  }
  >;
  decorated: Set<number>;
  namespace: string;
  loadingTimer: number | null;
  loadingGeneration: number;
  loadingFrame: number;
  loadingNextAt: number;
}
let session: Session | null = null;
let timer: number | null = null;
let namespaceId = 0;
type DecorationCleanup = Pick<Session, "windowId" | "root" | "authority" | "decorated" | "namespace">;
const pendingDecorations = new Map<string, DecorationCleanup>();
let cleanupTimer: number | null = null;
function retryDecorations(): void {
  for (const cleanup of pendingDecorations.values()) clearDecorations(cleanup);
  if (!pendingDecorations.size && cleanupTimer !== null) {
    editor.clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}

function valid(currentSession: Session): boolean {
  return session === currentSession && editor.activeWindow() === currentSession.windowId && editor.getAuthorityLabel() === currentSession.authority && editor.listWindows().some(w => w.id === currentSession.windowId && w.root === currentSession.root);
}

function geometry(): {
  height: number;
  width: number
} | null {
  const screen = editor.getScreenSize();
  // v0.5.2 centers beside the dock and fits height to content (heightPct is ignored).
  // Reserve the native border; list rows bound the content to 65% of the frame.
  const availableWidth = screen.width -(editor.dockOpen() ? editor.dockCols() : 0);
  const width = Math.min(availableWidth, Math.max(20, Math.floor(availableWidth * WIDTH_PCT / 100))) - 2;
  // Six content rows keep the query, result, safety footer and compact controls visible.
  if (screen.height < 8 || width < 28) return null;
  return {
    height: Math.max(6, Math.floor(screen.height * HEIGHT_PCT / 100) - 2),
    width
  };
}

function clearDecorations(currentSession: DecorationCleanup): void {
  if (!currentSession.decorated.size) return;
  pendingDecorations.set(currentSession.namespace, {
    windowId: currentSession.windowId,
    root: currentSession.root,
    authority: currentSession.authority,
    decorated: currentSession.decorated,
    namespace: currentSession.namespace
  });
  // Do not resolve buffer IDs in another authority or window. Keep only cleanup metadata after close.
  if (editor.getAuthorityLabel() === currentSession.authority) {
    const window = editor.listWindows().find(w => w.id === currentSession.windowId);
    if (!window || window.root !== currentSession.root) currentSession.decorated.clear();
    else if (editor.activeWindow() === currentSession.windowId) {
      for (const id of currentSession.decorated) {
        const buffer = editor.getBufferInfo(id);
        if (buffer && buffer.window_id !== currentSession.windowId) continue;
        if (buffer) {
          editor.clearNamespace(id, currentSession.namespace + ":row");
          editor.clearNamespace(id, currentSession.namespace + ":match");
        }
        currentSession.decorated.delete(id);
      }
    }
  }
  if (!currentSession.decorated.size) pendingDecorations.delete(currentSession.namespace);
  if (pendingDecorations.size && cleanupTimer === null) cleanupTimer = editor.setInterval(100, "search_everywhere_cleanup");
  if (!pendingDecorations.size && cleanupTimer !== null) {
    editor.clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}

async function decorate(currentSession: Session, selectedResult: SearchResult, id: number, alive: () => boolean): Promise<void> {
  const safe = () => alive() && currentSession.state.selected === key(selectedResult) && !dirty(currentSession, selectedResult.path) && editor.getActiveBufferId() === id && editor.getBufferInfo(id)?.path === selectedResult.path;
  if (!safe()) return;
  const start = await editor.getLineStartPosition((selectedResult.line || 1) - 1);
  if (!safe() || start === null) return;
  const end = await editor.getLineEndPosition((selectedResult.line || 1) - 1);
  if (!safe() || end === null || end < start) return;
  // Saved snippets are bounded to 600 UTF-16 units; never read a whole large native line.
  const text = await editor.getBufferText(id, start, Math.min(end, start + 2401));
  if (!safe()) return;
  const line = text.replace(/\r$/, "");
  if (!selectedResult.snippet || line.slice(0, 600) !== selectedResult.snippet) return;
  currentSession.decorated.add(id);
  editor.addOverlay(id, currentSession.namespace + ":row", start, end, {
    bg: BRAND_PALETTE.previewRowBg,
    extendToLineEnd: true
  });
  for (const [a, b] of previewMatches(selectedResult, currentSession.state.query)) {
    const from = utf16ToByte(selectedResult.snippet, a);
    const to = utf16ToByte(selectedResult.snippet, b);
    if (from !== null && to !== null && start + to <= end) editor.addOverlay(id, currentSession.namespace + ":match", start + from, start + to, {
      bg: BRAND_PALETTE.matchBg,
      bold: true
    });
  }
  await editor.flush();
  if (!safe()) clearDecorations(currentSession);
}

function stopLoading(currentSession: Session): void {
  if (currentSession.loadingTimer !== null) editor.clearInterval(currentSession.loadingTimer);
  currentSession.loadingTimer = null;
  currentSession.loadingFrame = 0;
  currentSession.loadingNextAt = 0;
}

function syncLoading(currentSession: Session): void {
  if (!currentSession.mounted || !currentSession.state.pending) {
    stopLoading(currentSession);
    return;
  }
  if (currentSession.loadingTimer !== null && currentSession.loadingGeneration === currentSession.state.generation) return;
  stopLoading(currentSession);
  currentSession.loadingGeneration = currentSession.state.generation;
  currentSession.loadingNextAt = Date.now() + LOADING_STEP_MS;
  currentSession.loadingTimer = editor.setInterval(LOADING_STEP_MS, "search_everywhere_loading");
}

function loadingTick(): void {
  const currentSession = session;
  // Native named callbacks may already be queued after clearInterval. The current
  // owner's deadline also prevents an old tick from advancing a newly reset query.
  if (!currentSession || !currentSession.mounted || currentSession.loadingTimer === null || !valid(currentSession) || !currentSession.state.pending || currentSession.loadingGeneration !== currentSession.state.generation) return;
  const now = Date.now();
  if (now < currentSession.loadingNextAt) return;
  currentSession.loadingNextAt = now + LOADING_STEP_MS;
  currentSession.loadingFrame ++;
  draw(currentSession);
}

function draw(currentSession: Session): void {
  if (!valid(currentSession)) {
    if (session === currentSession) close();
    return;
  }
  syncLoading(currentSession);
  const notice = [...providers.values()].some(p => p.kind === "files") ? "" : "file provider not configured";
  const size = geometry();
  if (!size) {
    close();
    editor.setStatus("Too small: search needs 8 rows / 28 content columns");
    return;
  }
  const {height, width} = size;
  editor.updateFloatingWidget(PANEL, spec(currentSession.state, config.demotePaths, currentSession.preview, notice, currentSession.root, height, currentSession.loadingFrame, width));
}

function invalidate(currentSession: Session): void {
  stopLoading(currentSession);
  currentSession.state.generation ++;
  for (const cancel of currentSession.cancel) cancel();
  currentSession.cancel = [];
  currentSession.jobs.clear();
  currentSession.previewToken ++;
  clearDecorations(currentSession);
}

function dismissOwned(currentSession: Session): void {
  if (editor.activeWindow() !== currentSession.windowId) return;
  if (editor.getAuthorityLabel() !== currentSession.authority) return;
  const previews = editor.listBuffers().filter(b => b.window_id === currentSession.windowId && b.is_preview);
  if (currentSession.ownedPreview !== null && previews.length === 1) {
    const ownsRemainingPreview = previews[0].id === currentSession.ownedPreview;
    if (ownsRemainingPreview) {
      const visibleInOwnedSplit = editor.listSplits().some(p =>
        p.splitId === currentSession.splitId && p.bufferId === currentSession.ownedPreview);
      if (visibleInOwnedSplit) editor.dismissPreview();
    }
  }
  currentSession.ownedPreview = null;
}

function close(keep = false): void {
  const currentSession = session;
  session = null;
  if (currentSession) {
    invalidate(currentSession);
    if (!keep && editor.activeWindow() === currentSession.windowId && editor.getAuthorityLabel() === currentSession.authority) {
      dismissOwned(currentSession);
      if (editor.listSplits().some(p => p.splitId === currentSession.splitId) && editor.getBufferInfo(currentSession.original.bufferId)) {
        editor.setSplitBuffer(currentSession.splitId, currentSession.original.bufferId);
        editor.setBufferCursor(currentSession.original.bufferId, currentSession.cursor);
        editor.setSplitScroll(currentSession.splitId, currentSession.original.viewport.topByte);
      }
    }
  }
  if (timer !== null) editor.clearInterval(timer);
  timer = null;
  if (currentSession?.mounted && editor.activeWindow() === currentSession.windowId && editor.getAuthorityLabel() === currentSession.authority) {
    currentSession.mounted = false;
    editor.unmountFloatingWidget(PANEL);
  }
}

function dirty(currentSession: Session, path: string): boolean {
  return editor.listBuffers().some(b => b.window_id === currentSession.windowId && canonicalPath(currentSession.root, b.path) === canonicalPath(currentSession.root, path) && b.modified);
}

function preview(currentSession: Session): void {
  if (!valid(currentSession)) return;
  const token = ++ currentSession.previewToken;
  clearDecorations(currentSession);
  const selectedResult = currentSession.state.results.find(selectedResult => key(selectedResult) === currentSession.state.selected);
  if (!selectedResult) {
    dismissOwned(currentSession);
    currentSession.preview = [];
    draw(currentSession);
    return;
  }
  if (dirty(currentSession, selectedResult.path)) {
    dismissOwned(currentSession);
    currentSession.preview = [{
      text: "Unsaved edits: native saved preview/location unavailable"
    }];
    draw(currentSession);
    return;
  }
  // debt: preserve foreign transient tabs by declining browse; exact preview-state restoration is needed to browse alongside them.
  if (currentSession.foreignPreview) {
    currentSession.preview = [{
      text: "Existing preview preserved; Enter opens selected file"
    }];
    draw(currentSession);
    return;
  }
  if (currentSession.previewBusy) return;
  currentSession.previewBusy = true;
  runPreview(currentSession, selectedResult, token).catch (e => editor.setStatus(String(e)));
}

async function disposeOrphanPreview(currentSession: Session, created: BufferInfo | undefined): Promise<void> {
  // Esc may restore the pane before ownership is observed. Dispose only a new
  // transient orphan; never restore an old layout after a replacement session opens.
  if (!created) return;
  if (editor.activeWindow() !== currentSession.windowId) return;
  if (editor.getAuthorityLabel() !== currentSession.authority) return;
  const current = editor.getBufferInfo(created.id);
  const replacement = session;
  const selected = replacement && replacement.state.results.find(v => key(v) === replacement.state.selected);
  if (!current?.is_preview) return;
  if (current.modified) return;
  if (current.splits.length) return;
  const displayedInAnySplit = editor.listSplits().some(p => p.bufferId === current.id);
  if (displayedInAnySplit) return;
  if (replacement?.original.bufferId === current.id) return;
  if (selected?.path === current.path) return;
  editor.closeBuffer(current.id);
  await editor.flush();
  const next = session;
  if (next && valid(next)) {
    next.foreignPreview = editor.listBuffers().some(b => b.window_id === next.windowId && b.is_preview && b.id !== next.ownedPreview);
    preview(next);
  }
}

async function runPreview(currentSession: Session, selectedResult: SearchResult, token: number): Promise<void> {
  const alive = () => valid(currentSession) && token === currentSession.previewToken;
  try {
    // Flush before dispatch: stale callbacks must never open after teardown.
    await editor.flush();
    if (!alive()) return;
    if (dirty(currentSession, selectedResult.path)) {
      dismissOwned(currentSession);
      currentSession.preview = [{
        text: "Unsaved edits: preview unavailable"
      }];
      draw(currentSession);
      return;
    }
    if (editor.listBuffers().some(b => b.window_id === currentSession.windowId && b.is_preview && b.id !== currentSession.ownedPreview)) {
      currentSession.foreignPreview = true;
      currentSession.preview = [{
        text: "Existing preview preserved; Enter opens selected file"
      }];
      draw(currentSession);
      return;
    }
    const beforeIds = new Set(editor.listBuffers().map(b => b.id));
    editor.previewFileInSplit(currentSession.splitId, selectedResult.path, selectedResult.line || 1, selectedResult.col || 1);
    await editor.flush();
    const created = editor.listBuffers().find(b => !beforeIds.has(b.id) && b.window_id === currentSession.windowId && b.path === selectedResult.path && b.is_preview);
    const pane = editor.listSplits().find(p => p.splitId === currentSession.splitId);
    const buffer = pane && editor.getBufferInfo(pane.bufferId);
    if (buffer?.path === selectedResult.path && buffer.is_preview) currentSession.ownedPreview = buffer.id;
    if (!alive()) {
      if (session !== currentSession) await disposeOrphanPreview(currentSession, created);
      return;
    }
    if (dirty(currentSession, selectedResult.path)) {
      dismissOwned(currentSession);
      currentSession.preview = [{
        text: "Unsaved edits: preview unavailable"
      }];
    } else {
      currentSession.preview = buffer?.path === selectedResult.path ? [] : [{
        text: "Native file preview failed"
      }];
      if (buffer?.path === selectedResult.path) await decorate(currentSession, selectedResult, buffer.id, alive);
    }
    if (alive()) draw(currentSession);
  } catch (error) {
    if (alive()) {
      clearDecorations(currentSession);
      currentSession.preview = [{
        text: "Preview error: " + String(error)
      }];
      draw(currentSession);
    }
  } finally {
    currentSession.previewBusy = false;
    if (valid(currentSession) && token !== currentSession.previewToken) preview(currentSession);
  }
}

function selectedResults(currentSession: Session, results: SearchResult[]): void {
  const before = currentSession.state.selected;
  replaceResults(currentSession.state, rank(results, currentSession.state.query, config.demotePaths, config.maxResults));
  if (results.length > config.maxResults && !currentSession.state.warnings.includes("Display limited after ranking")) currentSession.state.warnings.push("Display limited after ranking");
  draw(currentSession);
  if (before !== currentSession.state.selected) preview(currentSession);
}

function launch(currentSession: Session, provider: Provider, mergedResults: SearchResult[], jobKey = JSON.stringify( ["provider", provider.name])): void {
  const generation = currentSession.state.generation;
  const cancellationControl = cancellation(currentSession.root, currentSession.windowId, currentSession.state.query, Math.min(800, config.maxResults * 4), message => {
    if (valid(currentSession) && currentSession.state.generation === generation && !cancellationControl.ctx.cancelled) currentSession.state.warnings.push(provider.name + ": " + message);
  }, error => editor.setStatus(provider.name + ": cancellation callback failed: " + String(error)));
  currentSession.cancel.push(cancellationControl.cancel);
  currentSession.state.pending ++;
  let finished = false;
  const job = {
    deadline: Date.now() + config.timeoutMs,
    timeout: () => {
      cancellationControl.cancel();
      finish(undefined, "timeout (cancel requested)");
    }
  };
  currentSession.jobs.add(job);
  function finish(results?: SearchResult[], error?: string): void {
    if (finished) return;
    finished = true;
    currentSession.jobs.delete(job);
    if (!valid(currentSession) || currentSession.state.generation !== generation) return;
    currentSession.state.pending --;
    if (error) currentSession.state.errors.push(provider.name + ": " + error);
    if (results) mergedResults.push(...results);
    selectedResults(currentSession, mergedResults);
  }
  // Keep only the latest queued query while an uncancellable call occupies this provider.
  const start = () => {
    if (!valid(currentSession) || cancellationControl.ctx.cancelled || currentSession.state.generation !== generation) return;
    busy.add(jobKey);
    // Logical finish may happen at timeout; occupancy ends only at real settlement.
    async function execute(): Promise<void> {
      try {
        const values = await provider.search(cancellationControl.ctx.query, cancellationControl.ctx);
        if (!isCurrent(currentSession.state, generation, cancellationControl.ctx) || !valid(currentSession)) return;
        const disk = await diskResults(editor, values, cancellationControl.ctx);
        if (!isCurrent(currentSession.state, generation, cancellationControl.ctx) || !valid(currentSession)) return;
        currentSession.state.errors.push(...disk.errors.map(e => provider.name + ": " + e));
        currentSession.state.warnings.push(...new Set(disk.warnings.map(w => provider.name + ": " + w)));
        finish(disk.results);
      } catch (error) {
        finish(undefined, String(error));
      } finally {
        busy.delete(jobKey);
        if (!finished) finish();
        const next = queued.get(jobKey);
        queued.delete(jobKey);
        if (next) next();
      }
    }
    // Preserve deferred dispatch and catch every detached host callback path.
    Promise.resolve().then(execute).catch (e => editor.setStatus(String(e)));
  };
  cancellationControl.ctx.onCancel(() => {
    if (queued.get(jobKey) === start) queued.delete(jobKey);
  });
  if (busy.has(jobKey)) queued.set(jobKey, start);
  else start();
}

function query(currentSession: Session, runGrep = currentSession.state.mode === "grep"): void {
  if (!valid(currentSession)) {
    close();
    return;
  }
  invalidate(currentSession);
  currentSession.state.pending = 0;
  currentSession.state.errors = [];
  currentSession.state.warnings = [];
  currentSession.state.results = [];
  currentSession.state.selected = null;
  currentSession.preview = [];
  dismissOwned(currentSession);
  const mergedResults: SearchResult[] = [];
  if (currentSession.state.query.trim()) {
    if (runGrep) {
      const override = [...providers.values()].filter(provider => provider.kind === "grep");
      // A registered grep function replaces the entire backend, not only its flags.
      const provider = override[override.length - 1] || {
        name: "builtin-grep",
        kind: "grep" as const,
        search: (q, ctx) => grep(editor, q, ctx)
      };
      launch(currentSession, provider, mergedResults);
    } else if (currentSession.state.mode === "everywhere") {
      for (const provider of providers.values()) if (provider.kind === "files" || provider.kind === "symbols") launch(currentSession, provider, mergedResults);
    }
  }
  draw(currentSession);
}

function setGrep(enabled: boolean): void {
  const currentSession = session;
  if (!currentSession || !valid(currentSession)) {
    close();
    return;
  }
  const mode = enabled ? "grep" : "everywhere";
  if (currentSession.state.mode === mode) return;
  currentSession.state.mode = mode;
  query(currentSession, enabled);
}

function open(): void {
  if (session?.mounted && valid(session)) {
    editor.floatingPanelControl(PANEL, "focus", 0);
    return;
  }
  const size = geometry();
  if (!size) {
    editor.setStatus("Too small: search needs 8 rows / 28 content columns");
    return;
  }
  close();
  const windowId = editor.activeWindow();
  const window = editor.listWindows().find(w => w.id === windowId);
  if (!window || !window.root.startsWith("/")) {
    editor.setStatus("Search Everywhere requires an absolute POSIX project root");
    return;
  }
  const original = editor.listSplits().find(p => p.splitId === editor.getActiveSplitId());
  if (!original) return;
  const currentSession: Session = {
    state: initial(),
    windowId,
    splitId: editor.getActiveSplitId(),
    root: window.root,
    authority: editor.getAuthorityLabel(),
    cancel: [],
    preview: [],
    previewToken: 0,
    previewBusy: false,
    original,
    cursor: editor.getPrimaryCursor()?.position || 0,
    ownedPreview: null,
    foreignPreview: editor.listBuffers().some(b => b.window_id === windowId && b.is_preview),
    mounted: false,
    loadingTimer: null,
    loadingGeneration: 0,
    loadingFrame: 0,
    loadingNextAt: 0,
    jobs: new Set(),
    decorated: new Set(),
    namespace: "search-everywhere:" + Date.now() + ":" + windowId + ":" + ++ namespaceId
  };
  session = currentSession;
  const {height, width} = size;
  currentSession.mounted = editor.mountFloatingWidget(PANEL, spec(currentSession.state, config.demotePaths, [], "file provider not configured", currentSession.root, height, 0, width), WIDTH_PCT, HEIGHT_PCT, false, false, "Search Everywhere", true, false, MODE);
  if (!currentSession.mounted) {
    close();
    return;
  }
  timer = editor.setInterval(100, "search_everywhere_tick");
  draw(currentSession);
}

function enter(): void {
  const currentSession = session;
  if (!currentSession || !valid(currentSession)) {
    close();
    return;
  }
  const action = enterAction(currentSession.state);
  if (action === "open") {
    const selectedResult = currentSession.state.results.find(selectedResult => key(selectedResult) === currentSession.state.selected);
    if (!selectedResult) return;
    const modified = dirty(currentSession, selectedResult.path);
    // Disk coordinates are unsafe in an already dirty native buffer. Don't silently navigate there.
    if (modified && selectedResult.kind !== "file") {
      currentSession.state.errors.push("Selected file has unsaved edits; save before opening a location");
      draw(currentSession);
      return;
    }
    close(true);
    if (modified) editor.openFileInSplit(currentSession.splitId, selectedResult.path);
    else editor.openFileInSplit(currentSession.splitId, selectedResult.path, selectedResult.line || 1, selectedResult.col || 1);
  } else {
    editor.setStatus("Search pending, errored, or empty query; no automatic grep");
    draw(currentSession);
  }
}
registerHandler("search_everywhere_open", open);
registerHandler("search_everywhere_enter", enter);
registerHandler("search_everywhere_toggle_grep", () => setGrep(session?.state.mode !== "grep"));
registerHandler("search_everywhere_close", () => close());
registerHandler("search_everywhere_cleanup", retryDecorations);
registerHandler("search_everywhere_loading", loadingTick);
registerHandler("search_everywhere_tick", () => {
  const currentSession = session;
  if (!currentSession) return;
  if (!valid(currentSession)) {
    close();
    return;
  }
  const selected = currentSession.state.results.find(r => key(r) === currentSession.state.selected);
  if (selected && dirty(currentSession, selected.path) && !currentSession.preview.length) preview(currentSession);
  for (const job of currentSession.jobs) if (Date.now() >= job.deadline) job.timeout();
});
registerHandler("search_everywhere_event", (ev: HookEventMap["widget_event"]) => {
  const currentSession = session;
  if (!currentSession || ev.panel_id !== PANEL || ev.window_id !== currentSession.windowId) return;
  if (!valid(currentSession) || ev.event_type === "cancel") {
    close();
    return;
  }
  if (ev.widget_key === "query" && ev.event_type === "change") {
    currentSession.state.query = String(ev.payload.value || "").slice(0, 512);
    query(currentSession);
  } else if (ev.widget_key === "grep" && ev.event_type === "toggle") {
    setGrep(Boolean(ev.payload.checked));
  } else if (ev.widget_key === "results" && ["select", "activate"].includes(ev.event_type)) {
    const r = currentSession.state.results[Number(ev.payload.index)];
    if (r && (!ev.payload.key || ev.payload.key === key(r))) {
      currentSession.state.selected = key(r);
      preview(currentSession);
      if (ev.event_type === "activate") enter();
    }
  }
});
registerHandler("search_everywhere_authority", close);
registerHandler("search_everywhere_resize", () => {
  const currentSession = session;
  if (currentSession?.mounted && valid(currentSession)) draw(currentSession);
});
editor.on("resize", "search_everywhere_resize");
editor.on("widget_event", "search_everywhere_event");
editor.on("authority_changed", "search_everywhere_authority");
editor.defineMode(MODE, [ ["C-g", "search_everywhere_toggle_grep", "shortcut"], ["Enter", "search_everywhere_enter", "shortcut"], ["Escape", "search_everywhere_close", "shortcut"]], true, true, false);
editor.registerCommand("Search Everywhere", "Custom file/symbol providers and explicit disk grep", "search_everywhere_open");
editor.exportPluginApi("search-everywhere", {
  configure(patch: Partial<Config>) {
    config = configure(config, patch);
    if (session) query(session);
  },
  registerProvider(p: Provider) {
    validateProvider(p);
    providers.set(p.name, p);
    if (session) query(session);
    return () => {
      if (providers.get(p.name) === p) {
        providers.delete(p.name);
        if (session) query(session);
      }
    };
  }
});
