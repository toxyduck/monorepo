# Configuration, limits and verification

Use the installation steps in [README.md](README.md).

## Trusted configuration and adapters

There is no config discovery in the opened project. Paths are absolute or relative to the Fresh config directory. `load` resolves relative to the containing trusted expression. Code executes in the plugin realm, not a sandbox. ESM, CommonJS, dynamic import and TypeScript user config are not supported. Each command rereads the config; no rebuild is needed. For one adapter, omit the other preset.

Custom lambdas can live directly inside the expression:

```js
({adapters: [{
  name: 'Example',
  capabilities: {sources: ['unstaged'], history: false, content: false, blame: false},
  diff: ({cwd, source, revision}) => ({
    command: 'printf', args: ['%s', '{"files":[]}'],
    parse: stdout => JSON.parse(stdout)
  })
}]})
```

Adapters construct exactly four operations: `diff({cwd,source,revision})`, `history({cwd,limit})`, `content({cwd,path,revision})`, `blame({cwd,path})`. Each returns `{command,args,parse(stdout)}`; `cwd` is passed separately to the direct executable spawn. The neutral runner passes argv directly, with no implicit shell. The neutral runner prefixes the executable with GNU coreutils `timeout`; the lambda API is unchanged. Optional operations must declare their capabilities. See `lib/model.ts` for the normalized model: zero-based half-open ranges, explicit empty sides, opaque content revisions, and ready-to-display blame labels. Presets are separate runtime expressions, never bundled into the viewer. Optional `Hunk.lines: string[]` supplies one text string per `ops` character, excluding the LF delimiter but preserving CR and blank lines. `Hunk.noNewline: number[]` indexes operations annotated `\ No newline at end of file`. Supplied malformed payloads are errors, never a trigger for content fallback.

`branch-index` is an optional source capability; old custom adapters remain compatible. Its `diff` revision is the input base selector, not an ending commit. Optional `capabilities.defaultBase` supplies the visible editable prompt default. Only declaring the source adds **Branch + index** to Compare. Cancelling the base prompt keeps the old diff.

Branch + index compares merge-base(base, HEAD) → index in one net patch. A committed edit reverted in the index disappears; disk-only changes, untracked/ignored files and unsaved buffers are excluded. Preset defaults are Arc `trunk` and Git `@{upstream}`, not guaranteed PR targets. Missing Git upstream, invalid/no/ambiguous merge bases and unmerged project indexes are explicit errors; choose another base or resolve conflicts, with no main/master guessing. Actual file refs use the resolved merge-base hash before and `INDEX` after.

Both presets run a static POSIX `sh` script with quoted argv under one existing bounded adapter job. Git runs two VCS commands (merge-base --all, then cached diff); Arc runs four (root, scoped status with untracked disabled, merge-base, then explicit-commit cached diff). There is one patch and no content fanout. Arc refuses mount-root cwd for this mode and scopes status/diff to the concrete cwd project. Arc cached copies/moves may appear as delete/add; Git-style rename resolution is not promised. The new Arc mode has source/help and labelled mock coverage only, not live acceptance on the installed client.

Git compares index→disk, HEAD→index and commit→first parent; root commits compare against empty sides. Merge commits use the first parent, and history walks first parents. Arc requests its own JSON history/blame and Git-format patches. The Arc content preset explicitly runs POSIX `sh` with a static script and quoted positional arguments: `arc root --from-cwd` discovers the root, and only committed/index colon paths become root-relative. Patch/viewer paths and working-tree reads remain cwd-relative. Read-only live checks of existing files cover all four operations, HEAD/index/disk and historical/parent content, show-versus-first-parent diff on a merge, subdirectories and same-name root-file collisions. Changed staged/index and root-commit semantics remain acceptance gaps. Binary files retain headers/metadata without text content. Dirty buffers are refused for blame; edits remove stale labels instead of attributing unsaved lines.

## Terminal viewer

Both layouts show only the selected file’s metadata and changed hunks, with up to three nearby context lines and local old/new line numbers. Omitted intervals have separators; no full unchanged prefix, middle or suffix is rendered. Trailing file length is not inferred from a patch. Clicking a leaf or using Up/Down shows its preview in the owned diff pane without taking focus from the tree, including after opening source. If source is explicitly chosen during a pending preview, completion does not switch it back. Folder disclosure/label clicks and Left/Right collapse and reopen folders; collapsed ancestors retain the current preview across resize. Enter on a leaf or in the viewer opens working-tree source at the diff line. Existing modified buffers are reused without reloading; missing deleted or historical paths show an error instead of creating a file. Deleted-side positions use the nearest following working-tree line, or the line after the preceding context. Git and Arc each supply all file hunks with one patch command; open, clicks, layouts and resize make no content calls for payload-backed files. Native viewer buffers are allocated only after full patch validation.

The footer's **View** button (or Tab) switches Unified/SBS from cached rows, without VCS calls. **Compare** reuses the existing source picker, commit input and history list inside the open diff tab. Available comparisons follow adapter capabilities. Each explicit comparison loads one patch into the same viewer/tree buffers and splits, without toggling native Explorer again. History selection also requests history. The selected path is retained when present, otherwise the first file or `No changes` is shown. Comparison changes clear legacy snapshot caches and are rejected while loading or rendering.

Legacy custom adapters without hunk payload load content only for the selected file through the existing `content` operation. A bounded session cache avoids repeat requests while entries fit; older entries are evicted when needed. Without either payload or content capability, hunks explicitly report unavailable text. Resize rebuilds presentation from cached rows and retains viewer anchors and tree/source focus; it does not show a hidden viewer over an ordinary source buffer.

Unified keeps full displayed lines and uses Fresh’s native syntax regions, with separate old/new streams per contiguous hunk fragment. Lexical context outside a fragment is unavailable; lexical state does not cross omitted gaps. Side-by-side aligns replacement cells, leaves missing counterparts empty, and retains full code for native horizontal scrolling. Wide cells can exceed the viewport; both columns scroll together. Tabs expand at four-column stops; widths use terminal cells, including Unicode. Selected files use popup selection colors, file headers use bold accent foreground, hunk headers use diff-modify background, and addition/removal gutters and backgrounds use semantic theme roles. User themes are not edited.

Select code in the viewer and use **VCS Diff Copy Code Lines** (Ctrl+Shift+C). This copies complete source lines intersecting the selection, on the starting side only, from one hunk fragment. It excludes diff headers, gutters and markers, preserves original tabs, CR and Unicode, and rejects selections across omitted intervals. Ordinary Copy in source buffers is unchanged. The viewer and tree omit the service banner; the layout button and source picker remain available. Fresh's native status-bar `[RO]` remains, and buffers stay read-only.

**Fresh 0.5.2 limitation:** native syntax regions cannot reliably isolate two code cells on the same physical row. Side-by-side therefore uses plain code foreground, not IDE-style syntax highlighting. Unified uses full-row addition/removal backgrounds, including blank areas. Rendered presentation has a separate 16 MiB limit checked before native buffer updates.

Native Explorer hides before the owned changed-files tree opens, on the same configured side. Close, Escape, cancellation and errors remove only owned panes, then show native Explorer and return editor focus. Explorer shows after close even if it was initially hidden; its side is not changed. Focus File Explorer normalizes to shown before Toggle hides it; command return values indicate dispatch, not visibility. Cleanup waits for the owning window and authority and blocks a new session there until restoration completes. No other sidebar or dock is toggled.

## Limits and safety

Local authorities only. Up to 1,000 files, 10,000 hunks, history requests of 100 entries (schema cap 200), 20,000 blame ranges, 512-character blame/history labels and 4 MiB per command stdout. Stdout is file-backed; only a bounded prefix enters JS. GNU coreutils `timeout` bounds each adapter invocation to 15 seconds plus a 1-second TERM→KILL grace; output growth is polled. Parser/schema/command/path failures are surfaced rather than shown as empty results. The normalized patch has an aggregate 8 MiB UTF-8 budget, checked before row composition or native buffer allocation. Legacy selected-file snapshots share an 8 MiB cache budget; oversized selected pairs fail rather than render partial content.

**GNU coreutils `timeout` is required** (`gtimeout` on systems that install it under that name). Before any adapter process, the runner checks `--version`; a missing or unsupported dependency fails clearly, with no unbounded fallback. Set `plugins.vcs_diff.settings.timeoutCommand` to its executable name or absolute path if needed. The runner executes `timeout --signal=TERM --kill-after=1s 15s <command> ...args` directly, without a shell or `--foreground`, so the child process group receives the deadline signals.

Fresh 0.5.2's foreground `kill()` may return `false`. Escape stops UI immediately, but **wait/retry until actual backend exit** (at most the remaining deadline plus kill grace); the busy lock and staging stay owned until that exit. Native tests cover hung TERM-ignoring children and descendants, actual termination, lock release, reopening and scratch cleanup. Timeout exits are errors, never empty diffs. Disk growth can overshoot polling; native stderr capture has no hard quota. This is a lifetime bound, not a hard disk/stderr quota or immediate-termination guarantee. Processes that intentionally escape the owned process group are outside this standard timeout mechanism.

**Source markers are static:** saved open buffers receive added/modified/deleted indicators only when an explicitly available legacy snapshot matches their complete text after an unstaged diff. Payload-backed defaults do not fetch full files for markers; without a verified snapshot, no potentially false indicator is added. There is no gutter mouse handler, hover action, preview or substitute keybinding. Normal folding is left to Fresh. Edits invalidate static markers; rerun an unstaged diff to refresh them. The former click-preview blocker is resolved by this product scope decision. Live Arc staged/unstaged recordings require permission for a concrete test subtree; synthetic fixtures are not live Arc evidence. Full acceptance is not claimed.

## Demo evidence

Important picker, diff, layout, marker, blame and state screens freeze for 1.5 seconds during replay. These presentation holds do not change raw PTY time or measured process deadlines. Replay is bounded to 60 seconds per clip; `timing` records both clocks and each hold.

The checked-in captures show the focused viewer with native Explorer hidden during the owned diff. See `assets/provenance.json` for scenario coverage, recording/source hashes and full media decode results. Synthetic slow/error adapters are labelled separately from temporary real Git scenes. No external publication is needed.

## Checks

Run the following commands from `packages/vcs-diff`. Build with isolated esbuild 0.25.12. Native recording uses an isolated Python venv with the repository’s `packages/search-everywhere/tests/requirements-demo.txt`, the existing shared demo dependencies; known DejaVu and Nerd symbol fonts are required:

```sh
node scripts/build-package.mjs /tmp/isolated-esbuild-prefix /tmp/vcs-diff-package
node --experimental-strip-types --test tests/core.test.ts
ESBUILD_PREFIX=/tmp/isolated-esbuild-prefix node --test tests/package.test.mjs
# Isolated capture only; supply a custom theme with the three Default roles:
VCS_CUSTOM_THEME=/path/to/terminal-custom.json python tests/smoke.py /path/to/fresh /tmp/vcs-diff-package --capture-only
# Focused navigation/copy/source/folders/theme evidence; no media publication:
VCS_CUSTOM_THEME=/path/to/terminal-custom.json python tests/smoke.py /path/to/fresh /tmp/vcs-diff-package --capture-only --ux-only
# Same-buffer in-tab comparison/layout switching and source/preview focus:
python tests/smoke.py /path/to/fresh /tmp/vcs-diff-package --capture-only --switch-only
# Exact existing file, read-only; never creates or edits an Arc test area:
node --experimental-strip-types tests/live_arc.mjs /authorized/arc/root /tmp/arc-evidence
```
