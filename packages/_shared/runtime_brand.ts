// Pure presentation tokens shared by monorepo plugins; no SDK or scheduling state.
// Fresh resolves these semantic references; never snapshot the active theme's RGB values.
export const BRAND_PALETTE = {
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
  loadingAccent: "ui.help_key_fg",
} as const;
export const LOADING_STEP_MS = 180;
export const LOADING_FRAMES = ["•··", "·•·", "··•", "·•·"] as const;
export function loadingFrame(phase: number): string {
  const index = Math.trunc(phase);
  return LOADING_FRAMES[((index % LOADING_FRAMES.length) + LOADING_FRAMES.length) % LOADING_FRAMES.length];
}
// Line-indicator SDK accepts RGB only, unlike widgets/virtual text's semantic roles.
export const MARKER_RGB = [80, 180, 230] as const;
