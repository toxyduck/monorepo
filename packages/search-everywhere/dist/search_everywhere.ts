(() => {
  // packages/search-everywhere/lib/model.ts
  function utf8Length(text) {
    let byteLength = 0;
    for (const character of text) {
      const codePoint = character.codePointAt(0);
      if (codePoint < 128) byteLength += 1;
      else if (codePoint < 2048) byteLength += 2;
      else if (codePoint < 65536) byteLength += 3;
      else byteLength += 4;
    }
    return byteLength;
  }
  function utf16ToByte(text, offset) {
    if (!Number.isInteger(offset) || offset < 0) return null;
    let byteOffset = 0;
    let utf16Offset = 0;
    for (const character of text) {
      if (utf16Offset === offset) return byteOffset;
      utf16Offset += character.length;
      if (utf16Offset > offset) return null;
      const codePoint = character.codePointAt(0);
      if (codePoint >= 55296 && codePoint <= 57343) return null;
      if (codePoint < 128) byteOffset += 1;
      else if (codePoint < 2048) byteOffset += 2;
      else if (codePoint < 65536) byteOffset += 3;
      else byteOffset += 4;
    }
    return utf16Offset === offset ? byteOffset : null;
  }
  function canonicalPath(root, input) {
    if (!input || /[\x00-\x1f\x7f]/.test(input)) return null;
    if (input.startsWith("file:")) {
      try {
        const m = /^file:\/\/([^/]*)(\/.*)$/.exec(input);
        if (!m || m[1] && m[1] !== "localhost") return null;
        input = decodeURIComponent(m[2]);
      } catch {
        return null;
      }
    } else if (/^[a-zA-Z][\w+.-]*:/.test(input)) return null;
    if (/[\x00-\x1f\x7f]/.test(input) || input.includes("\\")) return null;
    function clean(p2) {
      const parts = [];
      for (const x of p2.split("/")) {
        if (x === "..") parts.pop();
        else if (x && x !== ".") parts.push(x);
      }
      return "/" + parts.join("/");
    }
    if (!root.startsWith("/")) return null;
    const r = clean(root);
    const p = clean(input.startsWith("/") ? input : r + "/" + input);
    return p !== r && (r === "/" || p.startsWith(r + "/")) ? p : null;
  }
  function normalize(value, root) {
    if (!value || typeof value !== "object") return null;
    const r = value;
    if (!["file", "symbol", "content"].includes(r.kind) || typeof r.path !== "string" || typeof r.name !== "string" || !r.name || r.name.length > 512 || /[\x00-\x1f\x7f]/.test(r.name)) return null;
    const path = canonicalPath(root, r.path);
    if (!path || r.line === void 0 !== (r.col === void 0)) return null;
    if (r.line !== void 0 && (!Number.isSafeInteger(r.line) || r.line < 1 || !Number.isSafeInteger(r.col) || r.col < 1)) return null;
    if (r.kind !== "file" && r.line === void 0) return null;
    return {
      kind: r.kind,
      path,
      name: r.name,
      line: r.line,
      col: r.col,
      ...typeof r.snippet === "string" ? {
        snippet: r.snippet,
        matches: r.matches
      } : {}
    };
  }
  function key(r) {
    return JSON.stringify([r.kind, r.path, r.line || 0, r.col || 0, r.name]);
  }
  function matchRanges(text, query2) {
    if (!query2) return [];
    const i = text.toLowerCase().indexOf(query2.toLowerCase());
    if (i >= 0) return [[i, i + query2.length]];
    let cursor = 0;
    const out = [];
    for (const c of query2.toLowerCase()) {
      const j = text.toLowerCase().indexOf(c, cursor);
      if (j < 0) return [];
      out.push([j, j + c.length]);
      cursor = j + c.length;
    }
    return out;
  }
  function savedLocation(r, text) {
    const lines = text.split("\n");
    const line = lines[(r.line || 1) - 1];
    if (line === void 0 || utf16ToByte(line, (r.col || 1) - 1) === null) return null;
    if (r.kind === "symbol") {
      const start = r.col - 1;
      if (line.slice(start, start + r.name.length) !== r.name || /[\p{L}\p{N}_$]/u.test(line[start - 1] || "") || /[\p{L}\p{N}_$]/u.test(line[start + r.name.length] || "")) return null;
    }
    const saved = line.replace(/\r$/, "");
    const snippet = saved.slice(0, 600);
    const ranges = r.snippet === saved ? validatedRanges(snippet, r.matches?.snippet) : [];
    return {
      ...r,
      snippet,
      matches: {
        snippet: ranges
      }
    };
  }
  function validatedRanges(text, ranges) {
    if (!Array.isArray(ranges)) return [];
    return ranges.filter((r) => Array.isArray(r) && r.length === 2 && r[0] < r[1] && r[1] <= text.length && utf16ToByte(text, r[0]) !== null && utf16ToByte(text, r[1]) !== null);
  }
  function previewMatches(r, query2) {
    if (r.kind === "content") return validatedRanges(r.snippet || "", r.matches?.snippet);
    const text = r.snippet || "";
    if (!query2) return [];
    const literal = new RegExp(query2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    return validatedRanges(text, [...text.matchAll(literal)].map((m) => [m.index, m.index + m[0].length]));
  }

  // packages/search-everywhere/lib/rank.ts
  var defaultDemotePaths = ["**/build/**", "**/generated/**", "**/.gradle/**"];
  function demoted(path, patterns) {
    return patterns.some((pattern) => {
      const re = pattern.split("**").map((part) => part.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
      return new RegExp("^" + re + "$").test(path);
    });
  }
  function quality(text, query2) {
    const t = text.toLowerCase();
    const q = query2.toLowerCase();
    if (!q || t === q) return 0;
    if (t.startsWith(q)) return 1;
    if (t.includes(q)) return 2;
    return matchRanges(text, query2).length ? 3 : 4;
  }
  function rank(results, query2, patterns, limit) {
    const unique = /* @__PURE__ */ new Map();
    for (const r of results) unique.set(key(r), {
      ...r,
      matches: {
        name: matchRanges(r.name, query2),
        snippet: r.matches?.snippet || []
      }
    });
    const kind = {
      file: 0,
      symbol: 1,
      content: 2
    };
    return [...unique.values()].sort((a, b) => {
      const demotion = Number(demoted(a.path, patterns)) - Number(demoted(b.path, patterns));
      if (demotion) return demotion;
      const matchQuality = quality(a.kind === "content" ? a.snippet || "" : a.name, query2) - quality(b.kind === "content" ? b.snippet || "" : b.name, query2);
      if (matchQuality) return matchQuality;
      const kindOrder = kind[a.kind] - kind[b.kind];
      if (kindOrder) return kindOrder;
      return key(a).localeCompare(key(b));
    }).slice(0, limit);
  }

  // packages/search-everywhere/lib/config.ts
  function defaults() {
    return {
      demotePaths: [...defaultDemotePaths],
      maxResults: 80,
      timeoutMs: 5e3
    };
  }
  function configure(current, patch) {
    for (const k of Object.keys(patch)) if (!["demotePaths", "maxResults", "timeoutMs"].includes(k)) throw new Error("Unknown setting: " + k);
    const c = {
      ...current,
      ...patch
    };
    if (!Array.isArray(c.demotePaths) || c.demotePaths.length > 32 || c.demotePaths.some((s) => typeof s !== "string" || s.length > 256)) throw new Error("Invalid search paths");
    if (!Number.isInteger(c.maxResults) || c.maxResults < 1 || c.maxResults > 200 || !Number.isInteger(c.timeoutMs) || c.timeoutMs < 100 || c.timeoutMs > 3e4) throw new Error("Invalid search limits");
    return {
      ...c,
      demotePaths: [...c.demotePaths]
    };
  }
  function validateProvider(p) {
    if (!p || typeof p.name !== "string" || !p.name || p.name.length > 128 || !["files", "symbols", "grep"].includes(p.kind) || typeof p.search !== "function") throw new Error("Invalid provider");
  }

  // packages/search-everywhere/lib/providers.ts
  var PREFIX_BYTES = 65536;
  async function grep(_editor, query2, ctx) {
    if (!query2.trim() || ctx.cancelled) return [];
    throw new Error("Builtin rg unavailable: bounded process output is not verified; register a bounded grep provider (PARTIAL)");
  }
  async function diskResults(editor2, values, ctx) {
    if (!Array.isArray(values)) throw new Error("Provider must return SearchResult[]");
    const result = {
      results: [],
      errors: [],
      warnings: []
    };
    if (values.length > ctx.maxResults) result.warnings.push("Candidate cap " + ctx.maxResults + " reached before ranking; coverage incomplete");
    const candidates = [];
    for (const value of values.slice(0, ctx.maxResults)) {
      const r = normalize(value, ctx.root);
      if (r) candidates.push(r);
      else result.warnings.push("Invalid provider result omitted (path/name/location)");
    }
    const dirty2 = new Set(editor2.listBuffers().filter((b) => b.window_id === ctx.windowId && b.modified).map((b) => b.path));
    const paths = [...new Set(candidates.map((r) => r.path))];
    if (!paths.length || ctx.cancelled) return result;
    const machine = await editor2.openMachine({
      kind: "window",
      window: ctx.windowId
    });
    try {
      if (ctx.cancelled) return result;
      const prefixes = await machine.readFilePrefixes(paths.map((path) => ({
        path,
        maxBytes: PREFIX_BYTES
      })));
      if (ctx.cancelled) return result;
      const byPath = new Map(prefixes.map((p) => [p.path, p]));
      const failed = /* @__PURE__ */ new Set();
      for (const r of candidates) {
        if (r.kind === "symbol" && dirty2.has(r.path)) {
          result.warnings.push(r.path + ": dirty-file symbol omitted");
          continue;
        }
        const prefix = byPath.get(r.path);
        if (prefix?.text === void 0) {
          if (!failed.has(r.path)) result.errors.push(r.path + ": " + (prefix?.error || "No disk read result"));
          failed.add(r.path);
          continue;
        }
        const disk = prefix.text;
        const truncated = utf8Length(disk) >= PREFIX_BYTES;
        const bounded = truncated ? disk.slice(0, disk.lastIndexOf("\n") + 1) : disk;
        if (truncated && (r.line || 1) >= bounded.split("\n").length) {
          result.warnings.push(r.path + ":" + r.line + ": location unverified beyond 64 KiB disk prefix (PARTIAL)");
          continue;
        }
        const valid2 = savedLocation(r, bounded);
        if (!valid2) {
          result.warnings.push(r.path + ":" + (r.line || 1) + ": saved position/name not confirmed");
          continue;
        }
        if (bounded.split("\n")[(r.line || 1) - 1].length > 600) result.warnings.push(r.path + ": saved snippet clipped to 600 UTF-16 units");
        result.results.push(valid2);
      }
      return result;
    } finally {
      await machine.close();
    }
  }

  // packages/search-everywhere/lib/search.ts
  function initial() {
    return {
      generation: 0,
      query: "",
      mode: "everywhere",
      pending: 0,
      errors: [],
      warnings: [],
      results: [],
      selected: null
    };
  }
  function replaceResults(s, results) {
    s.results = results;
    if (!results.some((r) => key(r) === s.selected)) s.selected = results[0] ? key(results[0]) : null;
  }
  function enterAction(s) {
    return s.results.some((r) => key(r) === s.selected) ? "open" : "wait";
  }
  function cancellation(root, windowId, query2, maxResults, warn = () => {
  }, reportCancelError = () => {
  }) {
    let cancelled = false;
    const handlers = /* @__PURE__ */ new Set();
    function invoke(fn) {
      try {
        fn();
      } catch (error) {
        try {
          reportCancelError(error);
        } catch {
        }
      }
    }
    return {
      ctx: {
        root,
        windowId,
        query: query2,
        maxResults,
        warn,
        get cancelled() {
          return cancelled;
        },
        onCancel(fn) {
          if (cancelled) invoke(fn);
          else handlers.add(fn);
          return () => handlers.delete(fn);
        }
      },
      cancel() {
        if (cancelled) return;
        cancelled = true;
        const callbacks = [...handlers];
        handlers.clear();
        for (const fn of callbacks) invoke(fn);
      }
    };
  }
  function isCurrent(s, generation, ctx) {
    return s.generation === generation && !ctx.cancelled;
  }

  // packages/_shared/runtime_icons.ts
  function fileIcon(path) {
    const icons = { kt: "\uE634", kts: "\uE634", ts: "\uE628", tsx: "\uE628", js: "\uE60C", json: "\uE60B", py: "\uE606", rs: "\uE7A8", md: "\uE609", sh: "\uE795", yaml: "\uE615", yml: "\uE615" };
    return icons[path.split(".").pop().toLowerCase()] || "\u{F0219}";
  }

  // packages/_shared/runtime_brand.ts
  var BRAND_PALETTE = {
    accent: "ui.help_key_fg",
    text: "ui.popup_text_fg",
    secondary: "editor.line_number_fg",
    symbol: "syntax.function",
    icon: "syntax.type",
    demoted: "editor.line_number_fg",
    selectedBg: "ui.popup_selection_bg",
    selectedFg: "ui.popup_selection_fg",
    previewRowBg: "editor.current_line_bg",
    matchBg: "search.match_bg",
    code: "editor.fg",
    fileHeaderBg: "editor.current_line_bg",
    toolbarBg: "ui.status_bar_bg",
    addBg: "editor.diff_add_bg",
    removeBg: "editor.diff_remove_bg",
    modifyBg: "editor.diff_modify_bg",
    addFg: "ui.file_status_added_fg",
    removeFg: "ui.file_status_deleted_fg",
    fillerBg: "editor.current_line_bg",
    divider: "ui.split_separator_fg",
    loadingAccent: "ui.help_key_fg"
  };
  var LOADING_STEP_MS = 180;
  var LOADING_FRAMES = ["\u2022\xB7\xB7", "\xB7\u2022\xB7", "\xB7\xB7\u2022", "\xB7\u2022\xB7"];
  function loadingFrame(phase) {
    const index = Math.trunc(phase);
    return LOADING_FRAMES[(index % LOADING_FRAMES.length + LOADING_FRAMES.length) % LOADING_FRAMES.length];
  }

  // packages/search-everywhere/lib/ui.ts
  function rich(text, matches = [], grey = false, syntax = []) {
    const inlineOverlays = syntax.map((s) => ({
      start: s.start,
      end: s.end,
      // QuickJS's native bridge maps present undefined values to null; omit absent flags.
      style: {
        fg: s.color,
        ...s.bold === void 0 ? {} : {
          bold: s.bold
        },
        ...s.italic === void 0 ? {} : {
          italic: s.italic
        }
      },
      unit: "byte"
    }));
    for (const [a, b] of matches) {
      const start = utf16ToByte(text, a);
      const end = utf16ToByte(text, b);
      if (start !== null && end !== null) inlineOverlays.push({
        start,
        end,
        style: {
          bold: true,
          bg: BRAND_PALETTE.matchBg
        },
        unit: "byte"
      });
    }
    if (grey && !syntax.length) inlineOverlays.push({
      start: 0,
      end: utf8Length(text),
      style: {
        fg: BRAND_PALETTE.demoted
      },
      unit: "byte"
    });
    return {
      text,
      inlineOverlays,
      ...grey ? {
        style: {
          fg: BRAND_PALETTE.demoted
        }
      } : {}
    };
  }
  function resultRow(s, r, patterns, root, width) {
    const active = key(r) === s.selected;
    const basename = r.path.split("/").pop() || r.path;
    const relative = root && r.path.startsWith(root + "/") ? r.path.slice(root.length + 1) : basename;
    const directory = relative.slice(0, relative.length - basename.length);
    let text = active ? "> " : "  ";
    const regions = [];
    const matches = [];
    const append = (value, fg, bold = false, ranges = []) => {
      const prefix = text.length;
      text += value;
      regions.push({
        start: utf8Length(text.substring(0, prefix)),
        end: utf8Length(text),
        color: active ? BRAND_PALETTE.selectedFg : fg,
        bold
      });
      matches.push(...ranges.map(([a, b]) => [prefix + a, prefix + b]));
    };
    append(fileIcon(r.path) + " ", BRAND_PALETTE.icon);
    if (r.kind === "symbol") {
      append(r.name, BRAND_PALETTE.symbol, true, matchRanges(r.name, s.query));
      append(" \xB7 ", BRAND_PALETTE.secondary);
    }
    const identity = basename + ":" + (r.line || 1);
    append(identity, BRAND_PALETTE.text, true, matchRanges(identity, s.query));
    if (r.kind === "content") {
      append(" \xB7 ", BRAND_PALETTE.secondary);
      append(r.snippet || "[no saved snippet]", BRAND_PALETTE.text, false, previewMatches(r, s.query));
    }
    if (width >= 48) {
      if (directory) append(" \xB7 " + directory, BRAND_PALETTE.secondary);
      if (r.kind === "file") append(" \xB7 file", BRAND_PALETTE.secondary);
    }
    if (demoted(r.path, patterns)) append(" \xB7 generated", BRAND_PALETTE.secondary);
    const entry = rich(text, matches, false, regions);
    entry.style = active ? {
      fg: BRAND_PALETTE.selectedFg,
      bg: BRAND_PALETTE.selectedBg
    } : {
      fg: BRAND_PALETTE.text
    };
    return entry;
  }
  function selectedLocation(s, root, width) {
    const r = s.results.find((r2) => key(r2) === s.selected);
    if (!r) return {
      text: "",
      style: {
        fg: BRAND_PALETTE.secondary
      }
    };
    const basename = r.path.split("/").pop() || r.path;
    const relative = root && r.path.startsWith(root + "/") ? r.path.slice(root.length + 1) : basename;
    const coordinates = ":" + (r.line || 1) + ":" + (r.col || 1);
    return {
      text: (width < 48 ? basename + coordinates + " \xB7 " : "") + relative + coordinates,
      style: {
        fg: BRAND_PALETTE.secondary
      }
    };
  }
  function statusFooter(s, preview2, notice) {
    const safety = [notice, ...preview2.map((p) => p.text), ...s.errors, ...s.warnings.map((w) => "Incomplete: " + w)].filter(Boolean);
    const status = [...safety, s.results.length + " results"].join(" \xB7 ").replace(/[\r\n]/g, " ");
    const footer = rich(status);
    footer.style = {
      fg: BRAND_PALETTE.text
    };
    return footer;
  }
  function spec(s, patterns, preview2, notice, root = "", height = 19, phase = 0, width = 52) {
    const items = s.results.map((r) => resultRow(s, r, patterns, root, width));
    const selected = Math.max(0, s.results.findIndex((r) => key(r) === s.selected));
    const tiny = height < 9;
    const grep2 = {
      kind: "toggle",
      key: "grep",
      label: "Grep",
      checked: s.mode === "grep",
      focused: false
    };
    const hints = {
      kind: "hintBar",
      entries: [{
        keys: "\u2191/\u2193",
        label: width < 48 ? "" : "select"
      }, {
        keys: "Ctrl+G",
        label: width < 48 ? "" : "toggle Grep"
      }, {
        keys: "Enter",
        label: width < 48 ? "" : "open"
      }, {
        keys: "Esc",
        label: width < 48 ? "" : "close"
      }]
    };
    const header = rich("Results \xB7 " + s.results.length + (s.pending ? " \xB7 Searching " + loadingFrame(phase) : ""));
    header.style = {
      fg: BRAND_PALETTE.accent
    };
    return {
      kind: "col",
      children: [{
        kind: "text",
        key: "query",
        label: "Query",
        value: s.query,
        focused: true,
        rows: 1,
        fullWidth: true
      }, ...!tiny ? [grep2] : [], {
        kind: "raw",
        key: "results-status",
        entries: [header]
      }, {
        kind: "list",
        key: "results",
        items,
        itemKeys: s.results.map(key),
        selectedIndex: selected,
        visibleRows: Math.max(1, height - (tiny ? 5 : 6)),
        focusable: false
      }, {
        kind: "raw",
        key: "selected-location",
        entries: [selectedLocation(s, root, width)]
      }, {
        kind: "raw",
        entries: [statusFooter(s, preview2, notice)]
      }, tiny ? {
        kind: "row",
        wrap: false,
        children: [grep2, {
          kind: "raw",
          entries: [{
            text: " \u2191\u2193 Ctrl+G \u21B5 Esc",
            style: {
              fg: BRAND_PALETTE.accent
            }
          }]
        }]
      } : hints]
    };
  }

  // packages/search-everywhere/search_everywhere.ts
  var editor = getEditor();
  var PANEL = 73621;
  var MODE = "search-everywhere";
  var WIDTH_PCT = 78;
  var HEIGHT_PCT = 65;
  var config = defaults();
  var providers = /* @__PURE__ */ new Map();
  var busy = /* @__PURE__ */ new Set();
  var queued = /* @__PURE__ */ new Map();
  var session = null;
  var timer = null;
  var namespaceId = 0;
  var pendingDecorations = /* @__PURE__ */ new Map();
  var cleanupTimer = null;
  function retryDecorations() {
    for (const cleanup of pendingDecorations.values()) clearDecorations(cleanup);
    if (!pendingDecorations.size && cleanupTimer !== null) {
      editor.clearInterval(cleanupTimer);
      cleanupTimer = null;
    }
  }
  function valid(currentSession) {
    return session === currentSession && editor.activeWindow() === currentSession.windowId && editor.getAuthorityLabel() === currentSession.authority && editor.listWindows().some((w) => w.id === currentSession.windowId && w.root === currentSession.root);
  }
  function geometry() {
    const screen = editor.getScreenSize();
    const availableWidth = screen.width - (editor.dockOpen() ? editor.dockCols() : 0);
    const width = Math.min(availableWidth, Math.max(20, Math.floor(availableWidth * WIDTH_PCT / 100))) - 2;
    if (screen.height < 8 || width < 28) return null;
    return {
      height: Math.max(6, Math.floor(screen.height * HEIGHT_PCT / 100) - 2),
      width
    };
  }
  function clearDecorations(currentSession) {
    if (!currentSession.decorated.size) return;
    pendingDecorations.set(currentSession.namespace, {
      windowId: currentSession.windowId,
      root: currentSession.root,
      authority: currentSession.authority,
      decorated: currentSession.decorated,
      namespace: currentSession.namespace
    });
    if (editor.getAuthorityLabel() === currentSession.authority) {
      const window = editor.listWindows().find((w) => w.id === currentSession.windowId);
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
  async function decorate(currentSession, selectedResult, id, alive) {
    const safe = () => alive() && currentSession.state.selected === key(selectedResult) && !dirty(currentSession, selectedResult.path) && editor.getActiveBufferId() === id && editor.getBufferInfo(id)?.path === selectedResult.path;
    if (!safe()) return;
    const start = await editor.getLineStartPosition((selectedResult.line || 1) - 1);
    if (!safe() || start === null) return;
    const end = await editor.getLineEndPosition((selectedResult.line || 1) - 1);
    if (!safe() || end === null || end < start) return;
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
  function stopLoading(currentSession) {
    if (currentSession.loadingTimer !== null) editor.clearInterval(currentSession.loadingTimer);
    currentSession.loadingTimer = null;
    currentSession.loadingFrame = 0;
    currentSession.loadingNextAt = 0;
  }
  function syncLoading(currentSession) {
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
  function loadingTick() {
    const currentSession = session;
    if (!currentSession || !currentSession.mounted || currentSession.loadingTimer === null || !valid(currentSession) || !currentSession.state.pending || currentSession.loadingGeneration !== currentSession.state.generation) return;
    const now = Date.now();
    if (now < currentSession.loadingNextAt) return;
    currentSession.loadingNextAt = now + LOADING_STEP_MS;
    currentSession.loadingFrame++;
    draw(currentSession);
  }
  function draw(currentSession) {
    if (!valid(currentSession)) {
      if (session === currentSession) close();
      return;
    }
    syncLoading(currentSession);
    const notice = [...providers.values()].some((p) => p.kind === "files") ? "" : "file provider not configured";
    const size = geometry();
    if (!size) {
      close();
      editor.setStatus("Too small: search needs 8 rows / 28 content columns");
      return;
    }
    const { height, width } = size;
    editor.updateFloatingWidget(PANEL, spec(currentSession.state, config.demotePaths, currentSession.preview, notice, currentSession.root, height, currentSession.loadingFrame, width));
  }
  function invalidate(currentSession) {
    stopLoading(currentSession);
    currentSession.state.generation++;
    for (const cancel of currentSession.cancel) cancel();
    currentSession.cancel = [];
    currentSession.jobs.clear();
    currentSession.previewToken++;
    clearDecorations(currentSession);
  }
  function dismissOwned(currentSession) {
    if (editor.activeWindow() !== currentSession.windowId) return;
    if (editor.getAuthorityLabel() !== currentSession.authority) return;
    const previews = editor.listBuffers().filter((b) => b.window_id === currentSession.windowId && b.is_preview);
    if (currentSession.ownedPreview !== null && previews.length === 1) {
      const ownsRemainingPreview = previews[0].id === currentSession.ownedPreview;
      if (ownsRemainingPreview) {
        const visibleInOwnedSplit = editor.listSplits().some((p) => p.splitId === currentSession.splitId && p.bufferId === currentSession.ownedPreview);
        if (visibleInOwnedSplit) editor.dismissPreview();
      }
    }
    currentSession.ownedPreview = null;
  }
  function close(keep = false) {
    const currentSession = session;
    session = null;
    if (currentSession) {
      invalidate(currentSession);
      if (!keep && editor.activeWindow() === currentSession.windowId && editor.getAuthorityLabel() === currentSession.authority) {
        dismissOwned(currentSession);
        if (editor.listSplits().some((p) => p.splitId === currentSession.splitId) && editor.getBufferInfo(currentSession.original.bufferId)) {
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
  function dirty(currentSession, path) {
    return editor.listBuffers().some((b) => b.window_id === currentSession.windowId && canonicalPath(currentSession.root, b.path) === canonicalPath(currentSession.root, path) && b.modified);
  }
  function preview(currentSession) {
    if (!valid(currentSession)) return;
    const token = ++currentSession.previewToken;
    clearDecorations(currentSession);
    const selectedResult = currentSession.state.results.find((selectedResult2) => key(selectedResult2) === currentSession.state.selected);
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
    if (currentSession.foreignPreview) {
      currentSession.preview = [{
        text: "Existing preview preserved; Enter opens selected file"
      }];
      draw(currentSession);
      return;
    }
    if (currentSession.previewBusy) return;
    currentSession.previewBusy = true;
    runPreview(currentSession, selectedResult, token).catch((e) => editor.setStatus(String(e)));
  }
  async function disposeOrphanPreview(currentSession, created) {
    if (!created) return;
    if (editor.activeWindow() !== currentSession.windowId) return;
    if (editor.getAuthorityLabel() !== currentSession.authority) return;
    const current = editor.getBufferInfo(created.id);
    const replacement = session;
    const selected = replacement && replacement.state.results.find((v) => key(v) === replacement.state.selected);
    if (!current?.is_preview) return;
    if (current.modified) return;
    if (current.splits.length) return;
    const displayedInAnySplit = editor.listSplits().some((p) => p.bufferId === current.id);
    if (displayedInAnySplit) return;
    if (replacement?.original.bufferId === current.id) return;
    if (selected?.path === current.path) return;
    editor.closeBuffer(current.id);
    await editor.flush();
    const next = session;
    if (next && valid(next)) {
      next.foreignPreview = editor.listBuffers().some((b) => b.window_id === next.windowId && b.is_preview && b.id !== next.ownedPreview);
      preview(next);
    }
  }
  async function runPreview(currentSession, selectedResult, token) {
    const alive = () => valid(currentSession) && token === currentSession.previewToken;
    try {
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
      if (editor.listBuffers().some((b) => b.window_id === currentSession.windowId && b.is_preview && b.id !== currentSession.ownedPreview)) {
        currentSession.foreignPreview = true;
        currentSession.preview = [{
          text: "Existing preview preserved; Enter opens selected file"
        }];
        draw(currentSession);
        return;
      }
      const beforeIds = new Set(editor.listBuffers().map((b) => b.id));
      editor.previewFileInSplit(currentSession.splitId, selectedResult.path, selectedResult.line || 1, selectedResult.col || 1);
      await editor.flush();
      const created = editor.listBuffers().find((b) => !beforeIds.has(b.id) && b.window_id === currentSession.windowId && b.path === selectedResult.path && b.is_preview);
      const pane = editor.listSplits().find((p) => p.splitId === currentSession.splitId);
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
  function selectedResults(currentSession, results) {
    const before = currentSession.state.selected;
    replaceResults(currentSession.state, rank(results, currentSession.state.query, config.demotePaths, config.maxResults));
    if (results.length > config.maxResults && !currentSession.state.warnings.includes("Display limited after ranking")) currentSession.state.warnings.push("Display limited after ranking");
    draw(currentSession);
    if (before !== currentSession.state.selected) preview(currentSession);
  }
  function launch(currentSession, provider, mergedResults, jobKey = JSON.stringify(["provider", provider.name])) {
    const generation = currentSession.state.generation;
    const cancellationControl = cancellation(currentSession.root, currentSession.windowId, currentSession.state.query, Math.min(800, config.maxResults * 4), (message) => {
      if (valid(currentSession) && currentSession.state.generation === generation && !cancellationControl.ctx.cancelled) currentSession.state.warnings.push(provider.name + ": " + message);
    }, (error) => editor.setStatus(provider.name + ": cancellation callback failed: " + String(error)));
    currentSession.cancel.push(cancellationControl.cancel);
    currentSession.state.pending++;
    let finished = false;
    const job = {
      deadline: Date.now() + config.timeoutMs,
      timeout: () => {
        cancellationControl.cancel();
        finish(void 0, "timeout (cancel requested)");
      }
    };
    currentSession.jobs.add(job);
    function finish(results, error) {
      if (finished) return;
      finished = true;
      currentSession.jobs.delete(job);
      if (!valid(currentSession) || currentSession.state.generation !== generation) return;
      currentSession.state.pending--;
      if (error) currentSession.state.errors.push(provider.name + ": " + error);
      if (results) mergedResults.push(...results);
      selectedResults(currentSession, mergedResults);
    }
    const start = () => {
      if (!valid(currentSession) || cancellationControl.ctx.cancelled || currentSession.state.generation !== generation) return;
      busy.add(jobKey);
      async function execute() {
        try {
          const values = await provider.search(cancellationControl.ctx.query, cancellationControl.ctx);
          if (!isCurrent(currentSession.state, generation, cancellationControl.ctx) || !valid(currentSession)) return;
          const disk = await diskResults(editor, values, cancellationControl.ctx);
          if (!isCurrent(currentSession.state, generation, cancellationControl.ctx) || !valid(currentSession)) return;
          currentSession.state.errors.push(...disk.errors.map((e) => provider.name + ": " + e));
          currentSession.state.warnings.push(...new Set(disk.warnings.map((w) => provider.name + ": " + w)));
          finish(disk.results);
        } catch (error) {
          finish(void 0, String(error));
        } finally {
          busy.delete(jobKey);
          if (!finished) finish();
          const next = queued.get(jobKey);
          queued.delete(jobKey);
          if (next) next();
        }
      }
      Promise.resolve().then(execute).catch((e) => editor.setStatus(String(e)));
    };
    cancellationControl.ctx.onCancel(() => {
      if (queued.get(jobKey) === start) queued.delete(jobKey);
    });
    if (busy.has(jobKey)) queued.set(jobKey, start);
    else start();
  }
  function query(currentSession, runGrep = currentSession.state.mode === "grep") {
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
    const mergedResults = [];
    if (currentSession.state.query.trim()) {
      if (runGrep) {
        const override = [...providers.values()].filter((provider2) => provider2.kind === "grep");
        const provider = override[override.length - 1] || {
          name: "builtin-grep",
          kind: "grep",
          search: (q, ctx) => grep(editor, q, ctx)
        };
        launch(currentSession, provider, mergedResults);
      } else if (currentSession.state.mode === "everywhere") {
        for (const provider of providers.values()) if (provider.kind === "files" || provider.kind === "symbols") launch(currentSession, provider, mergedResults);
      }
    }
    draw(currentSession);
  }
  function setGrep(enabled) {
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
  function open() {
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
    const window = editor.listWindows().find((w) => w.id === windowId);
    if (!window || !window.root.startsWith("/")) {
      editor.setStatus("Search Everywhere requires an absolute POSIX project root");
      return;
    }
    const original = editor.listSplits().find((p) => p.splitId === editor.getActiveSplitId());
    if (!original) return;
    const currentSession = {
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
      foreignPreview: editor.listBuffers().some((b) => b.window_id === windowId && b.is_preview),
      mounted: false,
      loadingTimer: null,
      loadingGeneration: 0,
      loadingFrame: 0,
      loadingNextAt: 0,
      jobs: /* @__PURE__ */ new Set(),
      decorated: /* @__PURE__ */ new Set(),
      namespace: "search-everywhere:" + Date.now() + ":" + windowId + ":" + ++namespaceId
    };
    session = currentSession;
    const { height, width } = size;
    currentSession.mounted = editor.mountFloatingWidget(PANEL, spec(currentSession.state, config.demotePaths, [], "file provider not configured", currentSession.root, height, 0, width), WIDTH_PCT, HEIGHT_PCT, false, false, "Search Everywhere", true, false, MODE);
    if (!currentSession.mounted) {
      close();
      return;
    }
    timer = editor.setInterval(100, "search_everywhere_tick");
    draw(currentSession);
  }
  function enter() {
    const currentSession = session;
    if (!currentSession || !valid(currentSession)) {
      close();
      return;
    }
    const action = enterAction(currentSession.state);
    if (action === "open") {
      const selectedResult = currentSession.state.results.find((selectedResult2) => key(selectedResult2) === currentSession.state.selected);
      if (!selectedResult) return;
      const modified = dirty(currentSession, selectedResult.path);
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
    const selected = currentSession.state.results.find((r) => key(r) === currentSession.state.selected);
    if (selected && dirty(currentSession, selected.path) && !currentSession.preview.length) preview(currentSession);
    for (const job of currentSession.jobs) if (Date.now() >= job.deadline) job.timeout();
  });
  registerHandler("search_everywhere_event", (ev) => {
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
  editor.defineMode(MODE, [["C-g", "search_everywhere_toggle_grep", "shortcut"], ["Enter", "search_everywhere_enter", "shortcut"], ["Escape", "search_everywhere_close", "shortcut"]], true, true, false);
  editor.registerCommand("Search Everywhere", "Custom file/symbol providers and explicit disk grep", "search_everywhere_open");
  editor.exportPluginApi("search-everywhere", {
    configure(patch) {
      config = configure(config, patch);
      if (session) query(session);
    },
    registerProvider(p) {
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
})();
