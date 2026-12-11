-- VS Code style right-click context menu for nvim-tree.
-- Right-click any file or folder in the tree (or press `m`) to create, rename,
-- delete, cut/copy/paste, or copy paths.

local M = {}

local active_win = nil

local function close_menu()
  if active_win and vim.api.nvim_win_is_valid(active_win) then
    pcall(vim.api.nvim_win_close, active_win, true)
  end
  active_win = nil
end

function M.open(from_mouse)
  close_menu()

  local api = require("nvim-tree.api")
  local tree_win = vim.api.nvim_get_current_win()
  local screen_row, screen_col

  if from_mouse then
    local mouse = vim.fn.getmousepos()
    if mouse.winid ~= tree_win or mouse.line == 0 then return end
    pcall(vim.api.nvim_win_set_cursor, tree_win, { mouse.line, 0 })
    screen_row = mouse.screenrow
    screen_col = mouse.screencol
  else
    local pos = vim.fn.screenpos(tree_win, vim.fn.line("."), 1)
    screen_row = pos.row
    screen_col = pos.col + 4
  end

  local node = api.tree.get_node_under_cursor()
  if not node then return end

  local is_root = (node.name == ".." or node.parent == nil)
  local is_dir = (node.nodes ~= nil)
  local is_repo = is_dir and node.absolute_path and (
    vim.uv.fs_stat(node.absolute_path .. "/.git") ~= nil
    or vim.uv.fs_stat(node.absolute_path .. "/.jj") ~= nil
  )
  local marked = api.marks.list()
  local is_marked = (not is_root) and (api.marks.get(node) ~= nil)
  local items = {}

  if #marked > 0 then
    items[#items + 1] = { key = "D", label = string.format("Delete %d selected", #marked), danger = true, run = function() api.marks.bulk.delete() end }
    items[#items + 1] = { key = "M", label = string.format("Move %d selected", #marked), run = function() api.marks.bulk.move() end }
    items[#items + 1] = { key = "C", label = "Clear selection", run = function() api.marks.clear() end }
  end
  if is_repo then
    local has_jj = vim.uv.fs_stat(node.absolute_path .. "/.jj") ~= nil
    items[#items + 1] = { key = "g", label = has_jj and "Open jjui here" or "Open lazygit here", run = function() require("vcs").tui_at(node.absolute_path) end }
  end
  if is_dir and not is_root then
    items[#items + 1] = { key = ">", label = "Set as root", run = function() api.tree.change_root_to_node(node) end }
  elseif is_root then
    items[#items + 1] = { key = "-", label = "Parent folder", run = function() api.tree.change_root_to_parent() end }
  end
  if not is_root then
    items[#items + 1] = { key = "m", label = is_marked and "Unselect" or "Select", run = function() api.marks.toggle(node) end }
  end
  if not is_dir and not is_root then
    items[#items + 1] = { key = "v", label = "Open in split", run = function() api.node.open.vertical(node) end }
  end
  items[#items + 1] = { key = "a", label = "New file / folder", run = function() api.fs.create(node) end }
  if not is_root then
    items[#items + 1] = { key = "r", label = "Rename", run = function() api.fs.rename(node) end }
    items[#items + 1] = { key = "d", label = "Delete", danger = true, run = function() api.fs.remove(node) end }
    items[#items + 1] = { key = "x", label = "Cut", run = function() api.fs.cut(node) end }
    items[#items + 1] = { key = "c", label = "Copy", run = function() api.fs.copy.node(node) end }
  end
  items[#items + 1] = { key = "p", label = "Paste", run = function() api.fs.paste(node) end }
  if not is_root then
    items[#items + 1] = { key = "Y", label = "Copy relative path", run = function() api.fs.copy.relative_path(node) end }
    items[#items + 1] = { key = "y", label = "Copy full path", run = function() api.fs.copy.absolute_path(node) end }
  end

  local width = 28
  local lines = {}
  for _, it in ipairs(items) do
    local gap = math.max(2, width - #it.label - #it.key - 2)
    lines[#lines + 1] = " " .. it.label .. string.rep(" ", gap) .. it.key .. " "
  end

  local height = #lines
  local row = math.min(screen_row, math.max(0, vim.o.lines - height - 3))
  local col = math.min(screen_col, math.max(0, vim.o.columns - width - 3))
  local title = node.name == ".." and "Folder" or node.name
  if #title > width - 2 then title = title:sub(1, width - 3) .. "…" end

  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].bufhidden = "wipe"

  local ns = vim.api.nvim_create_namespace("tree_menu")
  for i, it in ipairs(items) do
    local line = lines[i]
    if it.danger then
      vim.api.nvim_buf_set_extmark(buf, ns, i - 1, 1, { end_col = 1 + #it.label, hl_group = "TreeGitDeleted" })
    end
    vim.api.nvim_buf_set_extmark(buf, ns, i - 1, #line - #it.key - 1, { end_col = #line - 1, hl_group = "Comment" })
  end

  local win = vim.api.nvim_open_win(buf, true, {
    relative = "editor",
    row = row,
    col = col,
    width = width,
    height = height,
    style = "minimal",
    border = "rounded",
    title = " " .. title .. " ",
    title_pos = "left",
    zindex = 60,
  })
  active_win = win
  vim.wo[win].cursorline = true
  vim.wo[win].wrap = false

  local function run_item(idx)
    local it = items[idx]
    close_menu()
    if vim.api.nvim_win_is_valid(tree_win) then
      vim.api.nvim_set_current_win(tree_win)
    end
    if it then
      vim.schedule(it.run)
    end
  end

  local o = { buffer = buf, nowait = true, silent = true }
  vim.keymap.set("n", "<Esc>", close_menu, o)
  vim.keymap.set("n", "q", close_menu, o)
  vim.keymap.set("n", "<RightMouse>", close_menu, o)
  vim.keymap.set("n", "<CR>", function()
    run_item(vim.api.nvim_win_get_cursor(win)[1])
  end, o)
  vim.keymap.set("n", "<LeftMouse>", function()
    local m = vim.fn.getmousepos()
    if m.winid == win and m.line >= 1 and m.line <= #items then
      run_item(m.line)
    else
      close_menu()
    end
  end, o)

  for idx, it in ipairs(items) do
    vim.keymap.set("n", it.key, function() run_item(idx) end, o)
  end

  vim.api.nvim_create_autocmd("BufLeave", {
    buffer = buf,
    once = true,
    callback = close_menu,
  })
end

return M
