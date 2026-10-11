<!-- demo-video:start -->
[![Plugin demo](https://raw.githubusercontent.com/toxyduck/monorepo/main/packages/search-everywhere/assets/demo.gif)](https://github.com/toxyduck/monorepo/blob/main/packages/search-everywhere/assets/demo.mp4)
<!-- demo-video:end -->

Actual Fresh PTY with fixture providers. Important completed search, selection and open screens freeze for 1.5 seconds during replay. These are presentation holds, not backend latency; raw PTY time and media time are separate in `assets/provenance.json`.

After installing the package, add this Ctrl+Alt+Space binding to `~/.config/fresh/config.json`:

```json
{
  "keybindings": [{"key": "Space", "modifiers": ["ctrl", "alt"], "action": "search_everywhere_open"}]
}
```

Version 0.2.0 removes built-in LSP search. Search Everywhere does not select buffer languages, request workspace symbols, probe servers or start them. It does not change Fresh's global LSP configuration or processes. The removed `symbolLanguages` setting is rejected with `Unknown setting: symbolLanguages`, including `[]`; remove it from plugin API configuration.

The independent backend replacement is pending. There is no default filename index or working built-in text-search backend yet: the UI reports an unconfigured file provider, and built-in Grep reports that bounded process output is unverified. No project indexing or walks are implemented in this phase. The existing demo uses fixture providers, not the pending backend.

`registerProvider` still accepts `files`, `symbols` and `grep` providers. Custom symbols (for example, from ctags) retain the generic `kind: "symbol"` result contract and saved-location checks; dirty-file symbols are omitted. Custom Grep replaces the gated built-in backend. Ctrl+G or the Grep checkbox switches modes; Enter opens a valid selection and never starts Grep automatically.
