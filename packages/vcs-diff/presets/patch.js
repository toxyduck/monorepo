// Trusted expression helper for backends that explicitly request Git patch format.
(() => {
  function decoded(s) {
    if (!s.startsWith('"')) return s;
    let bytes = '';
    const value = s.slice(1, - 1);
    for (let i = 0; i < value.length; i ++) {
      if (value[i] !== '\\') {
        const c = String.fromCodePoint(value.codePointAt(i));
        bytes += encodeURIComponent(c);
        i += c.length - 1;
        continue;
      }
      const oct = value.slice(i + 1).match(/^[0-7]{1,3}/);
      if (oct) {
        bytes += '%' + parseInt(oct[0], 8).toString(16).padStart(2, '0');
        i += oct[0].length;
      } else {
        i ++;
        const c = value[i];
        bytes += encodeURIComponent(({
          t: '\t',
          n: '\n',
          r: '\r',
          '"': '"',
          '\\': '\\'
        })[c] || c);
      }
    }
    return decodeURIComponent(bytes);
  }

  function prefixed(s, prefix) {
    const p = decoded(s);
    if (!p.startsWith(prefix)) throw new Error('Unexpected patch path prefix: ' + p);
    return p.slice(prefix.length);
  }
  return (stdout, before, after) => {
    const files = [];
    let fileDiff = null;
    let hunk = null;
    for (const row of stdout.split('\n')) {
      if (row.startsWith('diff --git ')) {
        const match = row.match(/^diff --git ("(?:\\.|[^"\\])*"|a\/.*?) ("(?:\\.|[^"\\])*"|b\/.*)$/);
        if (!match) throw new Error('Invalid patch file header');
        const oldPath = prefixed(match[1], 'a/');
        const newPath = prefixed(match[2], 'b/');
        fileDiff = {
          id: String(files.length) + ':' + newPath,
          oldPath,
          newPath,
          status: 'modified',
          added: 0,
          deleted: 0,
          binary: false,
          before: null,
          after: null,
          hunks: [],
          metadata: []
        };
        files.push(fileDiff);
        hunk = null;
      } else if (fileDiff && row.startsWith('@@ ')) {
        const m = row.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
        if (!m) throw new Error('Invalid patch hunk');
        const oldCount = m[2] === undefined ? 1 : Number(m[2]);
        const newCount = m[4] === undefined ? 1 : Number(m[4]);
        hunk = {
          oldStart: oldCount ? Number(m[1]) - 1 : Number(m[1]),
          oldCount: oldCount,
          newStart: newCount ? Number(m[3]) - 1 : Number(m[3]),
          newCount: newCount,
          ops: '',
          lines: [],
          noNewline: []
        };
        fileDiff.hunks.push(hunk);
      } else if (hunk && /^[ +\-]/.test(row)) {
        hunk.ops += row[0];
        hunk.lines.push(row.slice(1));
        if (row[0] === '+') fileDiff.added ++;
        if (row[0] === '-') fileDiff.deleted ++;
      } else if (hunk && row === '\\ No newline at end of file') {
        if (!hunk.ops.length) throw new Error('Invalid no-newline annotation');
        hunk.noNewline.push(hunk.ops.length - 1);
      } else if (fileDiff && !hunk) {
        if (row.startsWith('--- ')) {
          const p = decoded(row.slice(4).split('\t')[0]);
          fileDiff.oldPath = p === '/dev/null' ? null : prefixed(row.slice(4).split('\t')[0], 'a/');
        } else if (row.startsWith('+++ ')) {
          const p = decoded(row.slice(4).split('\t')[0]);
          fileDiff.newPath = p === '/dev/null' ? null : prefixed(row.slice(4).split('\t')[0], 'b/');
        } else if (row.startsWith('rename from ')) {
          fileDiff.oldPath = decoded(row.slice(12));
          fileDiff.status = 'renamed';
        } else if (row.startsWith('rename to ')) fileDiff.newPath = decoded(row.slice(10));
        else if (row.startsWith('copy from ')) {
          fileDiff.oldPath = decoded(row.slice(10));
          fileDiff.status = 'copied';
        } else if (row.startsWith('copy to ')) fileDiff.newPath = decoded(row.slice(8));
        else if (row.startsWith('new file mode ')) {
          fileDiff.oldPath = null;
          fileDiff.metadata.push(row);
        } else if (row.startsWith('deleted file mode ')) {
          fileDiff.newPath = null;
          fileDiff.metadata.push(row);
        } else if (row.startsWith('Binary files ') || row === 'GIT binary patch') {
          fileDiff.binary = true;
          fileDiff.added = null;
          fileDiff.deleted = null;
        } else if (/^(old mode|new mode|index|similarity index)/.test(row)) fileDiff.metadata.push(row);
      }
    }
    for (const fileDiff of files) {
      if (fileDiff.oldPath === null) fileDiff.status = 'added';
      else if (fileDiff.newPath === null) fileDiff.status = 'deleted';
      else if (fileDiff.metadata.some(m => m.startsWith('old mode'))) fileDiff.status = 'typeChanged';
      fileDiff.before = fileDiff.oldPath === null ? null : {
        path: fileDiff.oldPath,
        revision: before
      };
      fileDiff.after = fileDiff.newPath === null ? null : {
        path: fileDiff.newPath,
        revision: after
      };
    }
    return {
      files
    };
  };
})()
