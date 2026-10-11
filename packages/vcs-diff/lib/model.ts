export type Source = 'staged' | 'unstaged' | 'commit' | 'branch-index';
export type Ref = {
  path: string;
  revision: string | null
} | null;
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  ops: string;
  lines?: string[];
  noNewline?: number[]
}
export interface FileDiff {
  id: string;
  oldPath: string | null;
  newPath: string | null;
  status: string;
  added: number | null;
  deleted: number | null;
  binary: boolean;
  before: Ref;
  after: Ref;
  hunks: Hunk[];
  metadata?: string[]
}
export interface Diff {
  files: FileDiff[]
}
export interface Commit {
  revision: string;
  label: string
}
export interface Content {
  text: string
}
export interface Blame {
  ranges: {
    startLine: number;
    endLine: number;
    label: string
  }[]
}
export interface Command<T> {
  command: string;
  args: string[];
  parse(stdout: string): T
}
export interface Adapter {
  name: string;
  capabilities: {
    sources: Source[];
    defaultBase?: string;
    history: boolean;
    content: boolean;
    blame: boolean
  };
  diff(p: {
    cwd: string;
    source: Source;
    revision: string | null
  }): Command<Diff>;
  history?(p : {
    cwd: string;
    limit: number
  }): Command<Commit[]>;
  content?(p : {
    cwd: string;
    path: string;
    revision: string | null
  }): Command<Content>;
  blame?(p : {
    cwd: string;
    path: string
  }): Command<Blame>
}

export function bytes(text: string) {
  return unescape(encodeURIComponent(text)).length;
}
export const MAX_TEXT = 4 * 1024 * 1024;
export function string(v: unknown, label = 'string'): asserts v is string {
  if (typeof v !== 'string' || v.includes('\0') || v.length > MAX_TEXT) throw new Error('Invalid ' + label);
}

export function path(v: unknown): asserts v is string {
  string(v, 'path');
  if (!v ||
    v.length > 4096 ||
    v.startsWith('/') ||
    v.includes('\\') ||
    v.split('/').some(x => !x ||
    x === '..' ||
    x === '.') ||
    /^[A-Za-z]:/.test(v)) throw new Error('Unsafe relative path: ' + v);
}

function integer(v: unknown) {
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw new Error('Invalid line/count');
}

function array(v: unknown, max: number): asserts v is any[] {
  if (!Array.isArray(v) || v.length > max) throw new Error('Invalid or excessive result array');
}

export function validate(kind: 'diff' | 'history' | 'content' | 'blame', value: any): any {
  if (kind === 'content') {
    string(value?.text, 'content');
    if (bytes(value.text) > MAX_TEXT) throw new Error('Content UTF8 limit exceeded');
    return value;
  }
  if (kind === 'history') {
    array(value, 200);
    for (const commit of value) {
      string(commit?.revision);
      string(commit?.label);
      if (commit.label.length > 512 || !commit.revision || /[\r\n]/.test(commit.label)) throw new Error('Invalid history');
    }
    return value;
  }
  if (kind === 'blame') {
    array(value?.ranges, 20000);
    let end = 0;
    for (const range of value.ranges) {
      integer(range.startLine);
      integer(range.endLine);
      if (range.endLine <= range.startLine || range.startLine < end) throw new Error('Invalid blame range');
      string(range.label);
      if (range.label.length > 512 || /[\r\n]/.test(range.label)) throw new Error('Invalid blame label');
      end = range.endLine;
    }
    return value;
  }
  array(value?.files, 1000);
  const ids = new Set();
  let hunkCount = 0;
  let payloadBytes = 0;
  const reserve = (text: string) => {
    payloadBytes += bytes(text);
    if (payloadBytes > MAX_TEXT * 2) throw new Error('Diff payload total limit exceeded');
  };
  for (const fileDiff of value.files) {
    string(fileDiff?.id);
    reserve(fileDiff.id);
    if (!fileDiff.id || ids.has(fileDiff.id)) throw new Error('Duplicate/empty file id');
    ids.add(fileDiff.id);
    if (!['added', 'modified', 'deleted', 'renamed', 'copied', 'typeChanged', 'unmerged'].includes(fileDiff.status) ||
      typeof fileDiff.binary !== 'boolean') throw new Error('Invalid file metadata');
    for (const p of [fileDiff.oldPath, fileDiff.newPath]) if (p !== null) {
      path(p);
      reserve(p);
    }
    if (fileDiff.oldPath === null && fileDiff.newPath === null) throw new Error('Missing paths');
    for (const n of [fileDiff.added, fileDiff.deleted]) if (n !== null) integer(n);
    for (const ref of [fileDiff.before, fileDiff.after]) if (ref !== null) {
      path(ref?.path);
      reserve(ref.path);
      if (ref.revision !== null) {
        string(ref.revision);
        reserve(ref.revision);
      }
    }
    array(fileDiff.hunks, 10000);
    hunkCount += fileDiff.hunks.length;
    if (hunkCount > 10000) throw new Error('Too many hunks');
    let oldEnd = 0;
    let newEnd = 0;
    for (const hunk of fileDiff.hunks) {
      for (const n of [hunk.oldStart, hunk.oldCount, hunk.newStart, hunk.newCount]) integer(n);
      string(hunk.ops);
      if (/[^ +\-]/.test(hunk.ops) ||
        [...hunk.ops].filter(x => x !== '+').length !== hunk.oldCount ||
        [...hunk.ops].filter(x => x !== '-').length !== hunk.newCount ||
        hunk.oldStart < oldEnd ||
        hunk.newStart < newEnd) throw new Error('Invalid hunk operations');
      oldEnd = hunk.oldStart + hunk.oldCount;
      newEnd = hunk.newStart + hunk.newCount;
      if (!Number.isSafeInteger(oldEnd) || !Number.isSafeInteger(newEnd)) throw new Error('Invalid hunk indexes');
      reserve(hunk.ops);
      if (hunk.lines !== undefined) {
        array(hunk.lines, MAX_TEXT);
        if (hunk.lines.length !== hunk.ops.length) throw new Error('Hunk payload length mismatch');
        for (const text of hunk.lines) {
          string(text, 'hunk line');
          if (text.includes('\n')) throw new Error('Invalid hunk line');
          reserve(text + '\n');
        }
      }
      if (hunk.noNewline !== undefined) {
        array(hunk.noNewline, hunk.ops.length);
        const seen = new Set();
        for (const index of hunk.noNewline) {
          integer(index);
          if (index >= hunk.ops.length || seen.has(index)) throw new Error('Invalid no-newline index');
          seen.add(index);
        }
      }
    }
    if (fileDiff.metadata !== undefined) {
      array(fileDiff.metadata, 50);
      fileDiff.metadata.forEach((s: unknown) => {
        string(s);
        reserve(s);
        if (s.length > 4096) throw new Error('Metadata limit exceeded');
      });
    }
  }
  return value;
}
