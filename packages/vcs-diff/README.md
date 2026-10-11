<!-- demo-video:start -->
[![VCS Diff in Fresh](assets/demo.gif)](assets/demo.mp4)
<!-- demo-video:end -->

Fresh 0.5.2 PTY: [Git diff, layouts, markers and blame](assets/demo.mp4) · [loading, errors and config reload](assets/states/demo.mp4) · [GNU timeout and reopen](assets/limits/demo.mp4) · [Escape and busy lock](assets/cancel/demo.mp4).

For Fresh 0.5.2, install the built `vcs_diff.ts` into `<Fresh config dir>/plugins/vcs_diff.ts`. GNU coreutils `timeout` is required; for `gtimeout` or another location, set `plugins.vcs_diff.settings.timeoutCommand`.

Add this to Fresh JSON (the underscore namespace is intentional):

```json
{"plugins":{"vcs_diff":{"settings":{"adapterConfig":"vcs-diff/config.js"}}}}
```

Copy the supplied `presets` directory to `<Fresh config dir>/vcs-diff/presets`. Create `<Fresh config dir>/vcs-diff/config.js` as a trusted JS expression:

```js
({ adapters: [load('./presets/git.js'), load('./presets/arc.js')] })
```

Use **VCS Diff** in the command palette for Branch + index, unstaged, staged, commit or history diffs; **VCS Inline Blame** requires a saved buffer. Click a changed file to show its focused hunks. Tab switches unified / side-by-side; Escape closes owned panes. The plugin is read-only; native Explorer hides while the diff is open and shows on close, even if initially hidden.

**Branch + index** shows one net merge-base(base, HEAD) → index diff: branch commits plus staged edits, excluding disk-only changes. **Unstaged** remains index → disk; **Staged** remains HEAD → index. The editable base defaults to Arc `trunk` or Git `@{upstream}`, not a universal PR target. Missing upstream is an error: enter an explicit base. Untracked/ignored files and unsaved editor buffers are not included.

Side-by-side code is plain text: Fresh 0.5.2 cannot reliably isolate syntax on a shared row. Source markers require a verified cached snapshot, with no click/hover preview; edits invalidate markers and blame. Escape stops UI immediately, not necessarily the backend; wait for bounded exit before retrying. Full live Arc acceptance remains unverified.

See [configuration, adapter contract, limits and verification](GUIDE.md) for custom lambdas, process bounds, demo provenance and the remaining Arc checks.
