-- :Shortcuts (or :shortcuts, or Space ?) shows the keys of this config in a floating window.
-- Add a line to the list below when you add a key in init.lua.

local M = {}

local sections = {
  { "Files and tabs", {
    { "Ctrl-p  Space p", "Find a file by name (also Space Space)" },
    { "Space ,", "Pick one of the open tabs" },
    { "Shift-h  Shift-l", "Previous / next tab" },
    { "Space b d  :q", "Close the current tab" },
    { "click ×  middle click", "Close a tab (● instead of ×: unsaved changes)" },
    { "Space e", "File tree on the left (open / close)" },
    { "Space o", "Section map on the right (open / close)" },
  } },
  { "Find and replace (Space f)", {
    { "Space f f", "Find a file by name" },
    { "Space f o", "Recent files" },
    { "Space f i", "Find text in this file, including unsaved edits" },
    { "Space f g  Space /", "Find text across files in the working directory" },
    { "Space f r", "Replace literal text here: y yes, n skip, a all, q stop" },
    { "Space f R", "Preview replacements across files in the working directory" },
    { "In the replace panel", "Tab to Replace, review matches, then Esc and \\r to apply" },
  } },
  { "Inline AI agent, Markdown & Media", {
    { "Space a", "Fill `agent: ...` line, or open inline prompt (works on selection too)" },
    { "Space A", "Fill all `agent: ...` markers in this file" },
    { "Space m", "Toggle inline Markdown rendering" },
    { "(open PDF / image)", "Renders inline (j/k page, +/- zoom, g goto, r reload, q close)" },
  } },
  { "Inside a search list", {
    { "type text", "Filter the list" },
    { "Up  Down", "Move (also Ctrl-n / Ctrl-p)" },
    { "Enter", "Open the selected entry" },
    { "Ctrl-v", "Open it in a split on the right" },
    { "Tab", "Show a preview of the entry" },
    { "Esc", "Close the list" },
  } },
  { "File tree (Space e)", {
    { "click", "Preview a file (the next click replaces it)" },
    { "double click  Enter", "Open the file as a normal tab" },
    { "right click  .", "Context menu (new, rename, delete, bulk delete, copy/paste)" },
    { "Ctrl/Shift+click  Tab", "Multi-select files/folders (then d or right-click to delete)" },
    { "click a folder", "Open or close it" },
    { "a", "New file (end the name with / for a folder)" },
    { "r  d", "Rename / delete" },
    { "c  p", "Copy / paste" },
    { "H", "Show or hide hidden files" },
    { "g?", "All keys of the file tree" },
  } },
  { "Section map (Space o)", {
    { "Enter  click", "Jump to the section" },
    { "q", "Close the map" },
    { "(save the file)", "Updates the map" },
  } },
  { "Windows", {
    { ":q  :wq", "Close this tab / save and close (the last tab exits)" },
    { "Ctrl-w q", "Close this window (a split)" },
    { "Ctrl-w o", "Close all other windows" },
    { "Ctrl-w + arrow", "Move to the window in that direction" },
    { ":vsplit", "Split the window side by side" },
  } },
  { "Moving", {
    { "Ctrl-Left  Ctrl-Right", "Previous / next word" },
    { "gg  G", "Top / end of the file" },
    { "]]  [[", "Next / previous \\section" },
    { "%", "Jump to the matching { } or \\begin \\end" },
    { "Ctrl-o  Ctrl-i", "Jump back / forward (after a search or a jump)" },
    { "zz  zt", "Put this line in the middle / at the top" },
  } },
  { "Searching in this file", {
    { "/word  Enter", "Search; n / N next / previous match" },
    { "*", "Search the word under the cursor" },
    { "Esc", "Remove the search highlight" },
    { ":%s/old/new/gc", "Replace, asking for each match" },
  } },
  { "Editing", {
    { "u  Ctrl-r", "Undo / redo" },
    { ".", "Repeat the last change" },
    { "v  V", "Select characters / whole lines" },
    { "y  p", "Copy / paste (copy reaches the laptop clipboard)" },
    { "gcc", "Comment or uncomment this line" },
    { "gc (in selection)", "Comment or uncomment the selected lines" },
    { "ciw  diw", "Change / delete the word under the cursor" },
    { "dd  yy", "Delete (cut) / copy the whole line" },
  } },
  { "Version control (jj-first, git fallback)", {
    { "(left margin)", "Green / blue bar: added / changed line; red: deleted" },
    { "(file tree)", "M changed, U new, D deleted; a dot: changes inside" },
    { "]h  [h", "Next / previous change in this file" },
    { "Space g c", "Commit only this file (jj commit <file>)" },
    { "Space g C", "Commit all changes" },
    { "Space g s", "Changed files picker (status)" },
    { "Space g D", "Changed files + side-by-side diff (q closes)" },
    { "Space g h", "Current file history + diff (repo if on tree)" },
    { "Space g H", "Repo commit history + diffs (GitHub-style)" },
    { "Space g d", "Show the changes in this file (old text inline)" },
    { "Space g m", "Describe current change @ (or amend in git)" },
    { "Space g n", "Start a new change (jj new)" },
    { "Space g q", "Squash @ into parent (jj squash)" },
    { "Space g u", "Undo last jj operation (jj undo)" },
    { "Space g p", "Push (jj git push / git push)" },
    { "Space g r", "Restore this file (discard changes)" },
    { "Space g b", "Blame / annotate current line" },
    { "Space g l", "Recent log (jj log / git log)" },
    { "Space g g", "VCS UI (jjui / jj log in jj, lazygit in git)" },
    { "gHgh", "Undo the change under the cursor" },
  } },
  { "LaTeX commands and environments", {
    { "dsc", "Delete the command, keep its text: \\agent{x} -> x" },
    { "csc", "Change the command name: \\agent{x} -> \\sys{x}" },
    { "dse  cse", "Delete / change the \\begin{..} \\end{..} around" },
    { "dac  dic", "Delete the whole command / only its argument" },
    { "die  dae", "Delete the inside / all of the environment" },
    { "di$", "Delete the inside of $...$ math" },
    { "tsc  tse", "Add or remove * (\\section*, figure*)" },
  } },
  { "Completion while typing", {
    { "\\cite{  \\ref{  \\", "A list of keys, labels or commands opens" },
    { "Tab  Shift-Tab", "Move in the list" },
    { "Enter", "Take the selected entry" },
  } },
  { "Compiling", {
    { "Space c  :Make", "Save and run make -j in the nearest Makefile directory" },
    { "\\ll", "VimTeX: compile on every save (press again to stop)" },
    { "\\le", "VimTeX: show errors and warnings" },
    { "\\lv", "VimTeX: show the PDF (only on the laptop)" },
    { "\\lc", "VimTeX: delete build files" },
  } },
  { "Spelling", {
    { "Space s", "Spell check on / off" },
    { "]s  [s", "Next / previous wrong word" },
    { "z=", "Suggestions for the word" },
    { "zg", "Add the word to your dictionary" },
  } },
  { "Neovim", {
    { ":w  :wa", "Save / save all files" },
    { ":q!", "Close the tab and throw away its changes" },
    { ":restart", "Restart Neovim (loads the config again)" },
    { ":Lazy", "Plugins" },
    { "Space", "Menu of the keys that can follow Space" },
    { ":Shortcuts  Space ?", "This list" },
  } },
}

local KEY_WIDTH = 26

function M.open()
  local lines, marks = {}, {}
  for _, sec in ipairs(sections) do
    if #lines > 0 then table.insert(lines, "") end
    table.insert(lines, " " .. sec[1])
    table.insert(marks, { #lines, 1, "Title" })
    for _, item in ipairs(sec[2]) do
      local key = "   " .. item[1]
      table.insert(lines, key .. string.rep(" ", math.max(1, KEY_WIDTH - #key)) .. item[2])
      table.insert(marks, { #lines, 3, "Function", #key })
    end
  end

  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].bufhidden = "wipe"
  local ns = vim.api.nvim_create_namespace("shortcuts")
  for _, m in ipairs(marks) do
    vim.api.nvim_buf_set_extmark(buf, ns, m[1] - 1, m[2],
      { end_col = m[4] or #lines[m[1]], hl_group = m[3] })
  end

  local width = math.min(80, vim.o.columns - 4)
  local height = math.min(#lines, vim.o.lines - 6)
  local win = vim.api.nvim_open_win(buf, true, {
    relative = "editor", style = "minimal", border = "rounded",
    width = width, height = height,
    row = math.floor((vim.o.lines - height) / 2) - 1,
    col = math.floor((vim.o.columns - width) / 2),
    title = " Shortcuts ", title_pos = "center",
    footer = " q or Esc closes, / searches ", footer_pos = "center",
  })
  vim.wo[win].wrap = false
  vim.wo[win].cursorline = true
  for _, key in ipairs({ "q", "<Esc>" }) do
    vim.keymap.set("n", key, function() vim.api.nvim_win_close(win, true) end,
      { buffer = buf, nowait = true, silent = true })
  end
end

return M
