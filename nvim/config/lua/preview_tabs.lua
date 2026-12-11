-- VS Code style clicks in the file tree (nvim-tree):
-- one click on a file shows it in a preview tab, and the next one-click file replaces that tab;
-- a double click or Enter opens the file as a normal tab, and so does editing the preview.
-- One click on a folder opens or closes it.

local M = {}

M.buf = nil -- buffer of the preview tab, if there is one

function M.is_preview(buf) return M.buf ~= nil and buf == M.buf end

local function pin(buf)
  if M.buf == buf then
    M.buf = nil
    vim.cmd.redrawtabline()
  end
end

local function find_buf(path)
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_get_name(b) == path then return b end
  end
end

local function node_under_cursor()
  local node = require("nvim-tree.api").tree.get_node_under_cursor()
  if node and node.name ~= ".." then return node end
end

-- Show the file under the cursor in the preview tab; the focus stays in the tree.
function M.preview()
  local api = require("nvim-tree.api")
  local node = node_under_cursor()
  if not node then return end
  if node.nodes then return api.node.open.edit() end -- folder: open or close
  local before = find_buf(node.absolute_path)
  local was_tab = before and vim.bo[before].buflisted
  local old = M.buf
  api.node.open.preview()
  if was_tab then return end -- already open as a tab: just show it
  local buf = find_buf(node.absolute_path)
  if not buf then return end
  vim.bo[buf].bufhidden = "" -- nvim-tree would delete it when hidden; this module decides instead
  M.buf = buf
  if old and old ~= buf and vim.api.nvim_buf_is_valid(old) and not vim.bo[old].modified
    and #vim.fn.win_findbuf(old) == 0 then
    vim.api.nvim_buf_delete(old, {}) -- the old preview tab goes away
  end
  vim.api.nvim_create_autocmd({ "BufModifiedSet", "InsertEnter" }, {
    buffer = buf, once = true, callback = function() pin(buf) end, -- editing keeps the tab
  })
  vim.cmd.redrawtabline()
end

-- Open the file under the cursor as a normal tab and move the focus to it.
function M.open(folders_too)
  local api = require("nvim-tree.api")
  local node = node_under_cursor()
  if not node then return end
  if node.nodes then
    if folders_too then api.node.open.edit() end
    return
  end
  api.node.open.edit()
  pin(vim.api.nvim_get_current_buf())
end

-- Mouse: act only when the button is released on a line of the tree,
-- not after dragging the border between the windows.
function M.click()
  local mouse = vim.fn.getmousepos()
  if mouse.winid ~= vim.api.nvim_get_current_win() or mouse.line == 0 then return end
  M.preview()
end

-- Ctrl-click toggles mark on the clicked node; Shift-click marks a range from cursor to click.
local function toggle_mark_at_mouse()
  local mouse = vim.fn.getmousepos()
  if mouse.winid ~= vim.api.nvim_get_current_win() or mouse.line == 0 then return end
  pcall(vim.api.nvim_win_set_cursor, 0, { mouse.line, 0 })
  local api = require("nvim-tree.api")
  local node = node_under_cursor()
  if node then api.marks.toggle(node) end
end

local function range_mark_to_mouse()
  local mouse = vim.fn.getmousepos()
  if mouse.winid ~= vim.api.nvim_get_current_win() or mouse.line == 0 then return end
  local cur = vim.api.nvim_win_get_cursor(0)[1]
  local from, to = math.min(cur, mouse.line), math.max(cur, mouse.line)
  local api = require("nvim-tree.api")
  for lnum = from, to do
    pcall(vim.api.nvim_win_set_cursor, 0, { lnum, 0 })
    local node = node_under_cursor()
    if node and not api.marks.get(node) then
      api.marks.toggle(node)
    end
  end
  pcall(vim.api.nvim_win_set_cursor, 0, { mouse.line, 0 })
end

-- Keys for the tree buffer; called from nvim-tree's on_attach.
function M.attach(bufnr)
  local api = require("nvim-tree.api")
  api.config.mappings.default_on_attach(bufnr)
  local o = { buffer = bufnr, noremap = true, silent = true, nowait = true }
  vim.keymap.set("n", "<LeftRelease>", M.click, o)
  -- the first click already opened or closed a folder, so a double click only opens files
  vim.keymap.set("n", "<2-LeftMouse>", function() M.open(false) end, o)
  vim.keymap.set("n", "<C-LeftMouse>", toggle_mark_at_mouse, o)
  vim.keymap.set("n", "<C-LeftRelease>", "<Nop>", o)
  vim.keymap.set("n", "<S-LeftMouse>", range_mark_to_mouse, o)
  vim.keymap.set("n", "<S-LeftRelease>", "<Nop>", o)
  vim.keymap.set("n", "<RightMouse>", function() require("tree_menu").open(true) end, o)
  vim.keymap.set("n", "<RightRelease>", "<Nop>", o)
  vim.keymap.set("n", ".", function() require("tree_menu").open(false) end, o)
  vim.keymap.set("n", "<Tab>", function()
    local node = node_under_cursor()
    if node then api.marks.toggle(node) end
    local lnum = vim.api.nvim_win_get_cursor(0)[1]
    if lnum < vim.api.nvim_buf_line_count(0) then
      pcall(vim.api.nvim_win_set_cursor, 0, { lnum + 1, 0 })
    end
  end, o)
  vim.keymap.set("x", "<Tab>", function()
    api.marks.toggle()
    vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes("<Esc>", true, false, true), "n", false)
  end, o)
  vim.keymap.set("n", "d", function()
    if #api.marks.list() > 0 then
      api.marks.bulk.delete()
    else
      api.fs.remove()
    end
  end, o)
  vim.keymap.set("n", "<CR>", function() M.open(true) end, o)
  -- mini.clue misses the tree buffer, so add the Space menu here
  vim.schedule(function()
    -- Closing the tree can wipe the buffer before this callback runs.
    if _G.MiniClue and vim.api.nvim_buf_is_valid(bufnr) then
      MiniClue.ensure_buf_triggers(bufnr)
    end
  end)
end

return M
