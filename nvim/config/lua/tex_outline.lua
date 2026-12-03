-- Section map for LaTeX: a clean outline of the whole document on the right (Space o).
-- The sections and TODO comments come from vimtex's table-of-contents parser.
-- Enter or a mouse click jumps to an entry; the section under the cursor is marked.
-- The map is updated when a .tex file is saved.

local M = {}

local WIDTH = 40
local ns = vim.api.nvim_create_namespace("tex_outline")
local ns_cur = vim.api.nvim_create_namespace("tex_outline_current")
local group = vim.api.nvim_create_augroup("tex_outline", { clear = true })

local state = {
  buf = nil, -- outline buffer
  win = nil, -- outline window
  src_win = nil, -- window that jumps go to
  entries = {}, -- { title, level, todo, file, line }
  row_of = {}, -- entry index -> buffer row
  entry_at = {}, -- buffer row -> entry
}

local function set_colors()
  local hl = function(name, val) vim.api.nvim_set_hl(0, name, vim.tbl_extend("keep", val, { default = true })) end
  hl("TexOutlineTop", { bold = true })
  hl("TexOutlineSub", { link = "Normal" })
  hl("TexOutlineSubSub", { link = "Comment" })
  hl("TexOutlineTodo", { fg = "#E5C07B" })
  hl("TexOutlineCurrent", { link = "Visual" })
end

-- "\agent{Merge and Split}" -> "Merge and Split", "\sys" -> "sys"
local function clean(title)
  local s = title
  for _ = 1, 5 do
    local t = s:gsub("\\%a+%*?(%b{})", function(b) return b:sub(2, -2) end)
    if t == s then break end
    s = t
  end
  s = s:gsub("\\[,;:! ]", " ")
  s = s:gsub("\\(%a+)", "%1")
  s = s:gsub("[{}]", "")
  s = s:gsub("~", " ")
  s = s:gsub("%s+", " ")
  return vim.trim(s)
end

local function is_open()
  return state.win ~= nil and vim.api.nvim_win_is_valid(state.win)
end

local function abspath(buf)
  return vim.fn.fnamemodify(vim.api.nvim_buf_get_name(buf), ":p")
end

local function fetch(texbuf)
  local ok, raw = pcall(vim.api.nvim_buf_call, texbuf, function()
    return vim.fn["vimtex#toc#get_entries"]()
  end)
  if not ok then return end
  local entries = {}
  for _, e in ipairs(raw) do
    local keep = (e.type == "content" and e.title ~= "Preamble" and e.title ~= "Bibliography")
      or e.type == "todo"
    if keep then
      table.insert(entries, {
        title = clean(e.title),
        level = e.level,
        todo = e.type == "todo",
        file = vim.fn.fnamemodify(e.file, ":p"),
        line = e.line,
      })
    end
  end
  state.entries = entries
end

local function render()
  if not is_open() then return end
  local width = vim.api.nvim_win_get_width(state.win)
  local lines, styles = {}, {}
  state.row_of, state.entry_at = {}, {}
  for i, e in ipairs(state.entries) do
    local indent = string.rep("  ", e.level + (e.todo and 1 or 0))
    local text = " " .. indent .. e.title
    if vim.fn.strdisplaywidth(text) > width - 1 then
      text = vim.fn.strcharpart(text, 0, width - 2) .. "…"
    end
    table.insert(lines, text)
    table.insert(styles, e.todo and "TexOutlineTodo"
      or ({ "TexOutlineTop", "TexOutlineSub" })[e.level + 1] or "TexOutlineSubSub")
    state.row_of[i] = #lines
    state.entry_at[#lines] = e
  end
  vim.bo[state.buf].modifiable = true
  vim.api.nvim_buf_set_lines(state.buf, 0, -1, false, lines)
  vim.bo[state.buf].modifiable = false
  vim.api.nvim_buf_clear_namespace(state.buf, ns, 0, -1)
  for row, style in ipairs(styles) do
    if style then
      vim.api.nvim_buf_set_extmark(state.buf, ns, row - 1, 0, { end_col = #lines[row], hl_group = style })
    end
  end
end

-- Index of the section that contains the cursor of a .tex buffer.
local function current_index(file, lnum)
  local first, best
  for i, e in ipairs(state.entries) do
    if e.file == file then
      first = first or i
      if not e.todo and e.line <= lnum then best = i end
    end
  end
  if best or not first then return best end
  for i = first - 1, 1, -1 do -- cursor above the first heading of this file
    if not state.entries[i].todo then return i end
  end
end

local function mark_current()
  if not is_open() then return end
  local buf = vim.api.nvim_get_current_buf()
  if vim.bo[buf].filetype ~= "tex" then return end
  vim.api.nvim_buf_clear_namespace(state.buf, ns_cur, 0, -1)
  local idx = current_index(abspath(buf), vim.fn.line("."))
  local row = idx and state.row_of[idx]
  if row then
    vim.api.nvim_buf_set_extmark(state.buf, ns_cur, row - 1, 0, { line_hl_group = "TexOutlineCurrent" })
    pcall(vim.api.nvim_win_set_cursor, state.win, { row, 0 })
  end
end

local function jump()
  local e = state.entry_at[vim.api.nvim_win_get_cursor(0)[1]]
  if not e then return end
  local win = state.src_win
  if not (win and vim.api.nvim_win_is_valid(win)) then
    vim.cmd("wincmd p")
    win = vim.api.nvim_get_current_win()
  end
  vim.api.nvim_set_current_win(win)
  if abspath(0) ~= e.file then vim.cmd.edit(vim.fn.fnameescape(e.file)) end
  pcall(vim.api.nvim_win_set_cursor, win, { e.line, 0 })
  vim.cmd("normal! zt")
  mark_current()
end

function M.close()
  if is_open() then vim.api.nvim_win_close(state.win, true) end
  state.win = nil
end

function M.open()
  local src = vim.api.nvim_get_current_buf()
  if vim.bo[src].filetype ~= "tex" then
    vim.notify("Section map: open a .tex file first", vim.log.levels.WARN)
    return
  end
  set_colors()
  state.src_win = vim.api.nvim_get_current_win()
  fetch(src)

  if not (state.buf and vim.api.nvim_buf_is_valid(state.buf)) then
    state.buf = vim.api.nvim_create_buf(false, true)
    vim.bo[state.buf].bufhidden = "hide"
    vim.bo[state.buf].filetype = "texoutline"
    local opts = { buffer = state.buf, nowait = true, silent = true }
    vim.keymap.set("n", "<CR>", jump, opts)
    vim.keymap.set("n", "<LeftRelease>", jump, opts)
    vim.keymap.set("n", "q", M.close, opts)
  end

  vim.cmd("botright vsplit")
  state.win = vim.api.nvim_get_current_win()
  vim.api.nvim_win_set_buf(state.win, state.buf)
  vim.api.nvim_win_set_width(state.win, WIDTH)
  local wo = vim.wo[state.win]
  wo.number, wo.relativenumber, wo.signcolumn, wo.foldcolumn = false, false, "no", "0"
  wo.wrap, wo.list, wo.spell, wo.cursorline = false, false, false, false
  wo.colorcolumn, wo.winfixwidth, wo.winfixbuf = "", true, true
  wo.statusline, wo.fillchars = " Outline", "eob: "

  render()
  vim.api.nvim_set_current_win(state.src_win)
  mark_current()

  vim.api.nvim_clear_autocmds({ group = group })
  vim.api.nvim_create_autocmd({ "CursorMoved", "BufEnter" }, {
    group = group, pattern = "*.tex", callback = mark_current,
  })
  vim.api.nvim_create_autocmd("BufWritePost", {
    group = group, pattern = "*.tex",
    callback = function(args)
      fetch(args.buf)
      render()
      mark_current()
    end,
  })
  vim.api.nvim_create_autocmd("WinResized", { group = group, callback = function() render(); mark_current() end })
  -- :q in the last editing window also closes the map, so Neovim can exit
  vim.api.nvim_create_autocmd("QuitPre", {
    group = group,
    callback = function()
      local others = 0
      for _, w in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        local ft = vim.bo[vim.api.nvim_win_get_buf(w)].filetype
        if w ~= state.win and ft ~= "NvimTree" then others = others + 1 end
      end
      if others <= 1 then M.close() end
    end,
  })
end

function M.toggle()
  if is_open() then M.close() else M.open() end
end

return M
