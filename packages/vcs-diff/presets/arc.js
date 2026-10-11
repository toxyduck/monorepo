(() => {
  const patch = load('./patch.js');
  const symlinks = new Set();
  function parsePatch(stdout, before, after) {
    const result = patch(stdout, before, after);
    if (stdout.trim() && !result.files.length && !/^commit [0-9a-f]+\n/.test(stdout)) throw new Error('Unexpected Arc patch output');
    for (const f of result.files) {
      if (f.newPath) {
        const mode = f.metadata.find(m => m.startsWith('new mode') || m.startsWith('new file mode')) || f.metadata.find(m => m.startsWith('index ')) || '';
        if (mode.endsWith('120000')) symlinks.add(f.newPath);
        else symlinks.delete(f.newPath);
      }
    }
    return result;
  }
  // Like the Hunk Arc adapter, discover the root with Arc, not mount-name heuristics.
  // Patch/viewer paths stay cwd-relative; only show's colon path is root-relative.
  const showContent = `root=$(arc root --from-cwd) || exit "$?"
cwd=$(pwd -P) || exit "$?"
cd "$root" || exit "$?"
root=$(pwd -P) || exit "$?"
case "$cwd" in
  "$root") prefix= ;;
  "$root"/*) prefix=\${cwd#"$root"/}/ ;;
  *) echo 'Arc cwd is outside repository root' >&2; exit 1 ;;
esac
exec arc show "$1:$prefix$2"`;
  const rev = r => {
    if (typeof r !== 'string' || !r || r.startsWith('-') || /[\0\r\n]/.test(r)) throw new Error('Invalid Arc revision');
    return r;
  };
  // Arc DiffCached compares explicit commit → index; -B would set ending HEAD.
  // debt: Arc reports cached moves as delete/add until DiffCached supports copy resolution.
  const branchIndex = `root=$(arc root --from-cwd) || exit "$?"
cwd=$(pwd -P) || exit "$?"
root=$(cd "$root" && pwd -P) || exit "$?"
case "$cwd" in "$root") echo 'Branch + index requires a concrete Arc project subtree, not the mount root' >&2; exit 1 ;; "$root"/*) ;; *) echo 'Arc cwd outside root' >&2; exit 1 ;; esac
status=$(arc status --json -u no -- .) || exit "$?"
compact=$(printf '%s' "$status" | tr -d ' \n\r\t') || exit "$?"
case "$compact" in *'"status":"conflict"'*) echo 'Unmerged index; resolve conflicts before Branch + index' >&2; exit 1 ;; esac
base=$(arc merge-base HEAD "$1") || exit "$?"
case "$base" in ''|*[!0-9a-f]*) echo 'Expected a full Arc merge-base hash' >&2; exit 1 ;; esac
case "\${#base}" in 40) ;; *) echo 'Expected a full Arc merge-base hash' >&2; exit 1 ;; esac
printf 'branch-index %s\\n' "$base"
exec arc diff --git --no-color -U 3 --relative=. --cached "$base" -- .`;
  function parseBranchIndex(s) {
    const m = s.match(/^branch-index ([0-9a-f]{40})\n/);
    if (!m) throw new Error('Invalid Arc branch-index envelope');
    return parsePatch(s.slice(m[0].length), m[1], 'INDEX');
  }
  return {
    name: 'Arc',
    capabilities: {
      sources: ['staged', 'unstaged', 'commit', 'branch-index'],
      defaultBase: 'trunk',
      history: true,
      content: true,
      blame: true
    },
    diff: ({
      source,
      revision
    }) => {
      if (source === 'branch-index') return {
        command: 'sh',
        args: ['-c', branchIndex, 'arc-branch-index', rev(revision)],
        parse: parseBranchIndex
      };
      const r = source === 'commit' ? rev(revision) : null;
      let args;
      if (source === 'commit') {
        args = ['show', '--git', '--no-color', '-U', '3', '--relative=.', r];
      } else {
        args = ['diff', '--git', '--no-color', '-U', '3', '--relative=.'];
        if (source === 'staged') args.push('--cached');
      }
      return {
        command: 'arc',
        args,
        parse: stdout => {
          let before;
          let after;
          if (source === 'unstaged') {
            before = 'INDEX';
            after = 'WORKTREE';
          } else if (source === 'staged') {
            before = 'HEAD';
            after = 'INDEX';
          } else {
            before = r + '^';
            after = r;
          }
          return parsePatch(stdout, before, after);
        }
      };
    },
    history: ({
      limit
    }) =>({
      command: 'arc',
      args: ['log', '--json', '--first-parent', '-n', String(limit)],
      parse: s => JSON.parse(s).map(c =>({
        revision: c.commit,
        label: c.commit.slice(0, 8) + ' · ' + c.message.split('\n')[0]
      }))
    }),
    content: ({
      path,
      revision
    }) => {
      if (revision === 'WORKTREE') {
        if (symlinks.has(path)) {
          return {
            command: 'readlink',
            args: ['--', path],
            parse: text =>({
              text: text.replace(/\n$/, '')
            })
          };
        }
        return {
          command: 'cat',
          args: ['--', path],
          parse: text =>({
            text
          })
        };
      }
      return {
        command: 'sh',
        args: ['-c', showContent, 'arc-content', revision === 'INDEX' ? '' : rev(revision), path],
        parse: text =>({
          text
        })
      };
    },
    blame: ({
      path
    }) =>({
      command: 'arc',
      args: ['blame', '--json', path],
      parse: s =>({
        ranges: JSON.parse(s).annotation.map(a =>({
          startLine: a.line - 1,
          endLine: a.line,
          label: a.commit.slice(0, 8) + ' · ' + a.author + ' · ' + a.date.slice(0, 10)
        }))
      })
    })
  };
})()
