import { BRAND_PALETTE as palette, loadingFrame } from '../../_shared/runtime_brand.ts';
import { fileIcon, statusIcon } from '../../_shared/runtime_icons.ts';
import { MAX_TEXT, bytes, type Diff, type Hunk } from './model.ts';
export type RowKind = 'context' | 'deletion' | 'addition' | 'fileheader' | 'metadata' | 'hunkheader' | 'gap';
export interface Row {
  kind: RowKind;
  file: string;
  language: string;
  stream: number;
  old: number | null;
  next: number | null;
  text: string;
  noNewline?: boolean
}
export interface Stream {
  rows: Row[];
  anchors: Map<string, number>
}
export interface Anchor {
  file: string;
  side: 0 | 1;
  line: number | null
}
export interface Presentation {
  entries: {
    text: string;
    style?: {
      fg?: string;
      bg?: string;
      bold?: boolean
    }
  }[];
  rows: {
    start: number;
    end: number;
    right: number;
    before: Row | null;
    after: Row | null
  }[];
  headers: Map<string, number>;
  regions: {
    start: number;
    end: number;
    language: string;
    prefix: number;
    streams: number[]
  }[];
  backgrounds: {
    start: number;
    end: number;
    bg: string;
    full: boolean
  }[];
}

export function fileHeader(f: Diff['files'][number]): string {
  const displayPath = (f.newPath || f.oldPath!).replace(/[\r\n]/g, '↵');
  return `FILE ${displayPath} · ${statusIcon[f.status]} +${f.added??'?'} −${f.deleted??'?'}${f.binary?' · binary':''}` + '\n' + (f.metadata || []).join(' · ') + '\n';
}
// Legacy adapters only: selected-file snapshots share one bounded session cache.
export async function snapshots(diff: Diff, load: (ref: NonNullable<Diff['files'][number]['before']>) => Promise<string>, selected = diff.files[0]?.id, cache = new Map<string, [string, string]>()): Promise<Map<string, [string, string]>> {
  const fileDiff = diff.files.find(fileDiff => fileDiff.id === selected);
  if (!fileDiff || fileDiff.binary || cache.has(fileDiff.id) || fileDiff.hunks.every(h => h.lines !== undefined)) return cache;
  let used = 0;
  const pair: [string, string] = ['', ''];
  for (const [i, ref] of [fileDiff.before, fileDiff.after].entries()) if (ref) {
    const text = await load(ref);
    used += bytes(text);
    if (used > MAX_TEXT * 2) throw new Error('Viewer total content limit exceeded');
    pair[i] = text;
  }
  for (const saved of cache.values()) used += bytes(saved[0]) + bytes(saved[1]);
  for (const [key, saved] of cache) {
    if (used <= MAX_TEXT * 2) break;
    used -= bytes(saved[0]) + bytes(saved[1]);
    cache.delete(key);
  }
  cache.set(fileDiff.id, pair);
  return cache;
}

export function changedRows(h: Hunk): {
  line: number;
  kind: 'added' | 'modified' | 'deleted'
}[] {
  const result: {
    line: number;
    kind: 'added' | 'modified' | 'deleted'
  }[] = [];
  let row = h.newStart;
  for (const block of h.ops.match(/ +|[+-]+/g) || []) {
    if (block[0] === ' ') {
      row += block.length;
      continue;
    }
    const plus = block.includes('+');
    const minus = block.includes('-');
    if (minus && !plus) result.push({
      line: row,
      kind: 'deleted'
    });
    for (const op of block) {
      if (op !== '+') continue;
      result.push({
        line: row,
        kind: minus ? 'modified' : 'added'
      });
      row ++;
    }
  }
  return result;
}
// Local source coordinates never include presentation headers or other files.
export function compose(diff: Diff, contents: Map<string, [string, string]>, selected = diff.files[0]?.id): Stream {
  const rows: Row[] = [];
  const anchors = new Map<string, number>();
  const fileDiff = diff.files.find(fileDiff => fileDiff.id === selected);
  if (!fileDiff) return {
    rows,
    anchors
  };
  const language = fileDiff.newPath || fileDiff.oldPath!;
  const base = {
    file: fileDiff.id,
    language,
    stream: 0
  };
  anchors.set(fileDiff.id, 0);
  rows.push({
    ...base,
    kind: 'fileheader',
    old: null,
    next: null,
    text: fileHeader(fileDiff).split('\n')[0].replace(/^FILE /, '')
  });
  for (const text of fileDiff.metadata || []) rows.push({
    ...base,
    kind: 'metadata',
    old: null,
    next: null,
    text
  });
  if (fileDiff.binary) return {
    rows,
    anchors
  };
  const split = (s: string) => s ? s.replace(/\n$/, '').split('\n') : [];
  const pair = contents.get(fileDiff.id)?.map(split);
  let oldEnd = 0;
  let newEnd = 0;
  let stream = 0;
  for (const hunk of fileDiff.hunks) {
    if (hunk.lines === undefined && !pair) {
      rows.push({
        ...base,
        kind: 'metadata',
        old: null,
        next: null,
        text: 'Hunk text unavailable · adapter supplies neither payload nor content'
      });
      break;
    }
    if (hunk.lines === undefined && (hunk.oldStart + hunk.oldCount > pair![0].length ||
      hunk.newStart + hunk.newCount > pair![1].length)) throw new Error('Hunk exceeds snapshot: ' + language);
    // Keep three context lines around changes; custom oversized hunks may split.
    const windows: {
      start: number;
      end: number
    }[] = [];
    for (let i = 0; i < hunk.ops.length; i ++) if (hunk.ops[i] !== ' ') {
      const start = Math.max(0, i - 3);
      const end = Math.min(hunk.ops.length, i + 4);
      const last = windows[windows.length - 1];
      if (last && start <= last.end) last.end = end;
      else windows.push({
        start,
        end
      });
    }
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    let index = 0;
    for (const window of windows) {
      while (index < window.start) {
        if (hunk.ops[index] !== '+') oldLine ++;
        if (hunk.ops[index] !== '-') newLine ++;
        index ++;
      }
      if (oldLine > oldEnd || newLine > newEnd) rows.push({
        ...base,
        kind: 'gap',
        old: null,
        next: null,
        text: `… omitted ${oldLine-oldEnd} old / ${newLine-newEnd} new lines`
      });
      const ops = hunk.ops.slice(window.start, window.end);
      const oldCount = ops.replace(/\+/g, '').length;
      const newCount = ops.replace(/-/g, '').length;
      stream += 2;
      const fragment = {
        ...base,
        stream
      };
      rows.push({
        ...fragment,
        kind: 'hunkheader',
        old: null,
        next: null,
        text: `@@ -${oldCount?oldLine+1:oldLine},${oldCount} +${newCount?newLine+1:newLine},${newCount} @@`
      });
      const noNewline = new Set(hunk.noNewline || []);
      while (index < window.end) {
        const op = hunk.ops[index];
        const old = op === '+' ? null : oldLine;
        if (op !== '+') oldLine ++;
        const next = op === '-' ? null : newLine;
        if (op !== '-') newLine ++;
        let kind: RowKind = 'context';
        if (op === '-') kind = 'deletion';
        else if (op === '+') kind = 'addition';
        const text = hunk.lines?.[index] ?? (next === null ? pair![0][old!] : pair![1][next]);
        rows.push({
          ...fragment,
          kind,
          old,
          next,
          text,
          noNewline: noNewline.has(index)
        });
        index ++;
      }
      oldEnd = oldLine;
      newEnd = newLine;
    }
  }
  // No trailing gap: a patch does not establish the full source length.
  return {
    rows,
    anchors
  };
}

export function sourceAnchor(p: Presentation, pos: number): Anchor | null {
  let i = 0;
  while (i + 1 < p.rows.length && p.rows[i + 1].start <= pos) i ++;
  const row = p.rows[i];
  if (!row) return null;
  const side: 0 | 1 = pos < row.right ? 0 : 1;
  const r = (side === 0 ? row.before : row.after) || (side === 0 ? row.after : row.before);
  if (!r) return null;
  const actual: 0 | 1 = r.old === null ? 1 : r.next === null ? 0 : side;
  return {
    file: r.file,
    side: actual,
    line: actual === 0 ? r.old : r.next
  };
}
// Copy's explicit contract is whole selected source lines on the starting side.
// Use payload text, not rendered cells: tabs, CR and no-newline annotations survive.
export function selectedCode(p: Presentation, start: number, end: number): string | null {
  if (start > end)[start, end] = [end, start];
  if (start === end) return null;
  const rows = p.rows.filter(r => r.end > start && r.start < end && ['context', 'deletion', 'addition'].includes((r.after || r.before)!.kind));
  if (!rows.length) return null;
  const first = rows[0];
  const side = sourceAnchor(p, Math.max(start, first.start))?.side ?? 1;
  const code = rows.map(r => side === 0 ? r.before : r.after).filter((r) : r is Row => r !== null);
  if (!code.length) return null;
  // Do not silently concatenate code across omitted intervals.
  if (code.some(r => r.stream !== code[0].stream)) throw new Error('Select code within one hunk fragment');
  return code.map(r => r.text + (r.noNewline ? '' : '\n')).join('');
}

export function anchorOffset(p: Presentation, a: Anchor): number {
  if (a.line === null) return p.headers.get(a.file) || 0;
  for (const row of p.rows) {
    const r = a.side === 0 ? row.before : row.after;
    if (r?.file === a.file && (a.side === 0 ? r.old : r.next) === a.line) return a.side === 0 ? row.start : row.right;
  }
  return p.headers.get(a.file) || 0;
}
// Tabs are expanded in code coordinates; cell clipping counts terminal cells, not UTF-16.
export function codeText(text: string, width: (text: string) => number): string {
  let result = '';
  let col = 0;
  for (const ch of text) {
    if (ch === '\t') {
      const n = 4 - col % 4;
      result += ' '.repeat(n);
      col += n;
    } else {
      result += ch;
      col += width(ch);
    }
  }
  return result;
}

export function fitCell(text: string, cols: number, width: (text: string) => number): string {
  if (width(text) <= cols) return text + ' '.repeat(cols - width(text));
  let result = '';
  let used = 0;
  for (const ch of text) {
    const n = width(ch);
    if (used + n > cols - 1) break;
    result += ch;
    used += n;
  }
  return result + '…' + ' '.repeat(Math.max(0, cols - used - 1));
}

export function present(stream: Stream, layout: 'unified' | 'side-by-side', cols: number, width: (text: string) => number, comparison: string): Presentation {
  const presentation: Presentation = {
    entries: [],
    rows: [],
    headers: new Map(),
    regions: [],
    backgrounds: []
  };
  let offset = 0;
  const sideBySide = layout === 'side-by-side';
  let lineNumberDigits = 2;
  for (const row of stream.rows) {
    const highestLineNumber = Math.max((row.old ?? -1) + 1, (row.next ?? -1) + 1);
    lineNumberDigits = Math.max(lineNumberDigits, String(highestLineNumber).length);
  }
  // Pad aligned columns, but retain all code for native horizontal scrolling.
  let cellWidth = Math.max(8, Math.floor((cols - 3) / 2));
  for (const row of stream.rows) {
    if (!['context', 'deletion', 'addition'].includes(row.kind)) continue;
    const codeWidth = width(codeText(row.text, width));
    cellWidth = Math.max(cellWidth, lineNumberDigits + 5 + codeWidth);
  }
  const lineNumber = (n: number | null) => n === null ? ' '.repeat(lineNumberDigits) : String(n + 1).padStart(lineNumberDigits);
  function span(text: string, style?: Presentation['entries'][number]['style']) {
    const start = offset;
    offset += bytes(text);
    if (offset > MAX_TEXT * 4) throw new Error('Viewer rendered text limit exceeded');
    presentation.entries.push({
      text,
      style
    });
    return start;
  }
  for (let i = 0; i < stream.rows.length; i ++) {
    const row = stream.rows[i];
    const start = offset;
    if ( ['fileheader', 'metadata', 'hunkheader', 'gap'].includes(row.kind)) {
      if (row.kind === 'fileheader') presentation.headers.set(row.file, start);
      span((row.kind === 'fileheader' ? fileIcon(row.language) + ' ' : '  ') + row.text + '\n', {
        fg: row.kind === 'fileheader' ? palette.accent : palette.secondary,
        bg: row.kind === 'hunkheader' ? palette.modifyBg : undefined,
        bold: row.kind === 'fileheader'
      });
      if (row.kind === 'hunkheader') presentation.backgrounds.push({
        start,
        end: offset,
        bg: palette.modifyBg,
        full: true
      });
      presentation.rows.push({
        start,
        end: offset,
        right: offset,
        before: row,
        after: row
      });
      if (row.kind === 'fileheader') span(sideBySide ? fitCell('BEFORE', cellWidth, width) + ' │ ' + fitCell('AFTER', cellWidth, width) + '\n' : ' ' + lineNumber(null) + ' ' + lineNumber(null) + '   │ CODE\n', {
        fg: palette.secondary
      });
      continue;
    }
    let before: Row | null = row.kind === 'addition' ? null : row;
    let after: Row | null = row.kind === 'deletion' ? null : row;
    // Pair replacement blocks without independent scrolling or invented counterpart lines.
    if (sideBySide && row.kind === 'deletion') {
      let removalEnd = i;
      while (removalEnd < stream.rows.length && stream.rows[removalEnd].file === row.file && stream.rows[removalEnd].kind === 'deletion') removalEnd ++;
      let additionEnd = removalEnd;
      while (additionEnd < stream.rows.length && stream.rows[additionEnd].file === row.file && stream.rows[additionEnd].kind === 'addition') additionEnd ++;
      if (additionEnd > removalEnd) {
        const count = Math.max(removalEnd - i, additionEnd - removalEnd);
        for (let j = 0; j < count; j++) {
          const removed = stream.rows[i + j]?.kind === 'deletion' && i + j < removalEnd
            ? stream.rows[i + j] : null;
          const added = j + removalEnd < additionEnd ? stream.rows[j + removalEnd] : null;
          render(removed, added);
        }
        i = additionEnd - 1;
        continue;
      }
    }
    render(before, after);
  }

  function background(row: Row | null) {
    if (row?.kind === 'deletion') return palette.removeBg;
    if (row?.kind === 'addition') return palette.addBg;
    if (row === null) return palette.fillerBg;
    return undefined;
  }

  function renderUnified(before: Row | null, after: Row | null) {
    const start = offset;
    const row = after || before!;
    let marker = ' ';
    let markerColor = palette.secondary;
    if (row.kind === 'addition') {
      marker = '+';
      markerColor = palette.addFg;
    } else if (row.kind === 'deletion') {
      marker = '−';
      markerColor = palette.removeFg;
    }
    const prefix = lineNumber(before?.old ?? null) + ' ' + lineNumber(after?.next ?? null) + ' ' + marker + ' │ ';
    span(prefix, {fg: markerColor});
    span(codeText(row.text, width) + '\n');
    const color = background(row);
    if (color) presentation.backgrounds.push({
      start,
      end: offset,
      bg: color,
      full: true
    });
    presentation.regions.push({
      start,
      end: offset,
      language: row.language,
      prefix: bytes(prefix),
      streams: row.kind === 'context' ? [row.stream, row.stream + 1] : [row.stream + (row.kind === 'addition' ? 1 : 0)]
    });
    presentation.rows.push({
      start,
      end: offset,
      right: start + bytes(lineNumber(before?.old ?? null) + ' '),
      before,
      after
    });
  }

  function renderSideBySide(before: Row | null, after: Row | null) {
    const start = offset;
    function renderCell(row: Row | null, n: number | null, op: string) {
      const prefix = lineNumber(n) + ' ' + op + ' │ ';
      const text = fitCell(prefix + codeText(row?.text || '', width), cellWidth, width);
      const at = offset;
      let markerColor = palette.secondary;
      if (row?.kind === 'addition') markerColor = palette.addFg;
      else if (row?.kind === 'deletion') markerColor = palette.removeFg;
      span(text.slice(0, prefix.length), {fg: markerColor});
      span(text.slice(prefix.length), {
        fg: palette.code
      });
      const color = background(row);
      if (color) presentation.backgrounds.push({
        start: at,
        end: offset,
        bg: color,
        full: false
      });
    }
    const beforeMarker = before?.kind === 'deletion' ? '−' : ' ';
    renderCell(before, before?.old ?? null, beforeMarker);
    span(' │ ', {
      fg: palette.divider
    });
    const right = offset;
    const afterMarker = after?.kind === 'addition' ? '+' : ' ';
    renderCell(after, after?.next ?? null, afterMarker);
    span('\n');
    presentation.rows.push({
      start,
      end: offset,
      right,
      before,
      after
    });
  }

  function render(before: Row | null, after: Row | null) {
    if (sideBySide) renderSideBySide(before, after);
    else renderUnified(before, after);
    if (before?.noNewline ||
      after?.noNewline) span('  \\ No newline at end of file' + (sideBySide ? ' · ' + [before?.noNewline ? 'old' : null, after?.noNewline ? 'new' : null].filter(Boolean).join(' / ') : '') + '\n', {
      fg: palette.secondary
    });
  }
  return presentation;
}
const statusFg: Record<string, string> = {
  added: palette.addFg,
  deleted: palette.removeFg,
  modified: 'ui.file_status_modified_fg',
  renamed: 'ui.file_status_renamed_fg',
  copied: 'ui.file_status_renamed_fg',
  typeChanged: 'ui.file_status_modified_fg',
  unmerged: 'ui.file_status_conflicted_fg'
};
export function tree(diff: Diff | null, selected: string | null, pending: string, phase: number, expanded: string[] | null, comparison = '', focused = selected, layout: 'unified' | 'side-by-side' = 'unified', busy = false): unknown {
  const nodes: unknown[] = [];
  const keys: string[] = [];
  const directories = new Set<string>();
  interface Branch {
    children: Map<string, Branch>;
    files: Diff['files']
  }
  const root: Branch = {
    children: new Map(),
    files: []
  };
  for (const f of diff?.files || []) {
    const parts = (f.newPath || f.oldPath!).split('/');
    let branch = root;
    for (const part of parts.slice(0, - 1)) {
      if (!branch.children.has(part)) branch.children.set(part, {
        children: new Map(),
        files: []
      });
      branch = branch.children.get(part)!;
    }
    branch.files.push(f);
  }

  function visit(branch: Branch, dir: string, depth: number) {
    for (const [name, child] of branch.children) {
      const p = dir ? dir + '/' + name : name;
      directories.add(p);
      keys.push('dir:' + p);
      nodes.push({
        text: {
          text: name,
          style: {
            fg: palette.accent,
            bold: true
          }
        },
        depth,
        hasChildren: true
      });
      visit(child, p, depth + 1);
    }
    for (const f of branch.files) {
      const p = f.newPath || f.oldPath!;
      keys.push(f.id);
      nodes.push({
        text: {
          text: `${fileIcon(p)} ${p.split('/').pop()!.replace(/[\r\n]/g,'↵')} ${statusIcon[f.status]} +${f.added??'?'} −${f.deleted??'?'}`,
          style: {
            fg: f.id === selected ? palette.selectedFg : (statusFg[f.status] || palette.text),
            ...(f.id === selected ? {
              bg: palette.selectedBg,
              bold: true
            }
            : {
            })
          }
        },
        depth,
        hasChildren: false
      });
    }
  }
  visit(root, '', 0);
  return {
    kind: 'col',
    children: [{
      kind: 'raw',
      entries: [{
        text: pending ? pending + ' ' + loadingFrame(phase) : 'Changed files · ' + (diff?.files.length || 0),
        style: {
          fg: palette.accent
        }
      }]
    }, {
      kind: 'tree',
      key: 'files',
      nodes,
      itemKeys: keys,
      selectedIndex: Math.max(0, keys.indexOf(focused || '')),
      expandedKeys: expanded ?? [...directories].map(p => 'dir:' + p),
      indentCols: 2,
      toggleOnClick: true
    }, {
      kind: 'button',
      key: 'layout',
      label: layout === 'unified' ? 'View: Unified → SBS' : 'View: SBS → Unified',
      disabled: busy || !diff?.files.length
    }, {
      kind: 'button',
      key: 'comparison',
      label: 'Compare: ' + comparison,
      disabled: busy
    }, {
      kind: 'button',
      key: 'close',
      label: 'Close · Esc'
    }, {
      kind: 'hintBar',
      entries: [{
        keys: '←/→',
        label: 'folders'
      }, {
        keys: 'Enter',
        label: 'open source'
      }, {
        keys: 'Ctrl+Shift+C',
        label: 'copy code lines'
      }]
    }]
  };
}

export function picker(title: string, items: {
  key: string;
  label: string;
  disabled?: boolean
}[], selected: number, pending: string, phase: number): unknown {
  return {
    kind: 'col',
    children: [{
      kind: 'raw',
      entries: [{
        text: pending ? pending + ' ' + loadingFrame(phase) : title,
        style: {
          fg: palette.accent
        }
      }]
    }, {
      kind: 'list',
      key: 'choices',
      items: items.map(i => ({
        text: i.label + (i.disabled ? ' · unavailable' : ''),
        style: {
          fg: i.disabled ? palette.secondary : palette.text
        }
      })),
      itemKeys: items.map(i => i.key),
      selectedIndex: selected,
      visibleRows: 12,
      focused: true
    }, {
      kind: 'hintBar',
      entries: [{
        keys: 'Enter',
        label: 'select'
      }, {
        keys: 'Esc',
        label: pending ? 'cancel' : 'close'
      }]
    }]
  };
}
