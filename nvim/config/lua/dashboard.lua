-- Minimal Doom-style start screen when launching `nvim` or `nvim .`.
-- Opens the file tree in a 30-column sidebar on the left and shows quick actions on the right.

local M = {}

local items = {
  { icon = "󰈞 ", label = "Find file",      key = "Space f f", run = function() require("mini.pick").builtin.files() end },
  { icon = "󰋚 ", label = "Recent files",   key = "Space f o", run = function() require("mini.extra").pickers.oldfiles() end },
  { icon = "󰍉 ", label = "Search text",    key = "Space /",   run = function() require("mini.pick").builtin.grep_live() end },
  { icon = "󰊢 ", label = "Changed files",  key = "Space g D", run = function() vim.cmd("DiffviewOpen") end },
  { icon = " ", label = "jjui / Lazygit", key = "Space g g", run = function() require("vcs").tui() end },
  { icon = "󰌌 ", label = "Shortcuts",      key = "Space ?",   run = function() require("shortcuts").open() end },
}

local function render(buf, win)
  local w = vim.api.nvim_win_get_width(win)
  local h = vim.api.nvim_win_get_height(win)
  local box_w = math.min(44, math.max(28, w - 6))
  local pad = string.rep(" ", math.max(0, math.floor((w - box_w) / 2)))

  local logo = {
    "███╗   ██╗███████╗ ██████╗ ██╗   ██╗██╗███╗   ███╗",
    "████╗  ██║██╔════╝██╔═══██╗██║   ██║██║████╗ ████║",
    "██╔██╗ ██║█████╗  ██║   ██║██║   ██║██║██╔████╔██║",
    "██║╚██╗██║██╔══╝  ██║   ██║╚██╗ ██╔╝██║██║╚██╔╝██║",
    "██║ ╚████║███████╗╚██████╔╝ ╚████╔╝ ██║██║ ╚═╝ ██║",
    "╚═╝  ╚═══╝╚══════╝ ╚═════╝   ╚═══╝  ╚═╝╚═╝     ╚═╝",
  }
  local logo_w = vim.fn.strdisplaywidth(logo[1])
  local show_logo = w >= logo_w + 4
  local logo_pad = string.rep(" ", math.max(0, math.floor((w - logo_w) / 2)))

  local content_h = (show_logo and (#logo + 3) or 0) + (#items * 2) + 2
  local top_pad = math.max(1, math.floor((h - content_h) / 2))

  local lines, marks, row_actions = {}, {}, {}
  for _ = 1, top_pad do lines[#lines + 1] = "" end

  if show_logo then
    for _, l in ipairs(logo) do
      lines[#lines + 1] = logo_pad .. l
      marks[#marks + 1] = { #lines, 0, #lines[#lines], "DashboardLogo" }
    end
    lines[#lines + 1] = ""
    lines[#lines + 1] = ""
  end

  for _, it in ipairs(items) do
    local left = it.icon .. it.label
    local gap = math.max(2, box_w - vim.fn.strdisplaywidth(left) - #it.key)
    local line = pad .. left .. string.rep(" ", gap) .. it.key
    lines[#lines + 1] = line
    local r = #lines
    row_actions[r] = it.run
    local col0 = #pad
    marks[#marks + 1] = { r, col0, col0 + #left, "DashboardItem" }
    marks[#marks + 1] = { r, #line - #it.key, #line, "DashboardKey" }
    lines[#lines + 1] = ""
  end

  local cwd = vim.fn.fnamemodify(vim.fn.getcwd(), ":~")
  local foot_pad = string.rep(" ", math.max(0, math.floor((w - #cwd) / 2)))
  lines[#lines + 1] = foot_pad .. cwd
  marks[#marks + 1] = { #lines, 0, #lines[#lines], "DashboardFooter" }

  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false

  local ns = vim.api.nvim_create_namespace("dashboard")
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  for _, m in ipairs(marks) do
    vim.api.nvim_buf_set_extmark(buf, ns, m[1] - 1, m[2], { end_col = m[3], hl_group = m[4] })
  end
  return row_actions
end

function M.open(open_tree)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  vim.bo[buf].filetype = "dashboard"
  vim.api.nvim_win_set_buf(0, buf)

  local win = vim.api.nvim_get_current_win()
  vim.wo[win].number = false
  vim.wo[win].relativenumber = false
  vim.wo[win].signcolumn = "no"
  vim.wo[win].colorcolumn = ""
  vim.wo[win].cursorline = true

  local row_actions = {}
  local function redraw()
    if not (vim.api.nvim_buf_is_valid(buf) and vim.api.nvim_win_is_valid(win)) then return end
    row_actions = render(buf, win)
    local first
    for r in pairs(row_actions) do if not first or r < first then first = r end end
    if first then pcall(vim.api.nvim_win_set_cursor, win, { first, 0 }) end
  end

  local function jump(dir)
    local cur = vim.api.nvim_win_get_cursor(win)[1]
    local rows = vim.tbl_keys(row_actions)
    table.sort(rows)
    if #rows == 0 then return end
    if dir > 0 then
      for _, r in ipairs(rows) do if r > cur then return vim.api.nvim_win_set_cursor(win, { r, 0 }) end end
      vim.api.nvim_win_set_cursor(win, { rows[1], 0 })
    else
      for i = #rows, 1, -1 do if rows[i] < cur then return vim.api.nvim_win_set_cursor(win, { rows[i], 0 }) end end
      vim.api.nvim_win_set_cursor(win, { rows[#rows], 0 })
    end
  end

  local function activate()
    local fn = row_actions[vim.api.nvim_win_get_cursor(win)[1]]
    if fn then fn() end
  end

  local opts = { buffer = buf, silent = true, nowait = true }
  vim.keymap.set("n", "j", function() jump(1) end, opts)
  vim.keymap.set("n", "<Down>", function() jump(1) end, opts)
  vim.keymap.set("n", "k", function() jump(-1) end, opts)
  vim.keymap.set("n", "<Up>", function() jump(-1) end, opts)
  vim.keymap.set("n", "<CR>", activate, opts)
  vim.keymap.set("n", "q", "<cmd>qa<cr>", opts)
  vim.keymap.set("n", "<LeftMouse>", function()
    local m = vim.fn.getmousepos()
    if m.winid == win and row_actions[m.line] then
      vim.api.nvim_win_set_cursor(win, { m.line, 0 })
      row_actions[m.line]()
    end
  end, opts)

  vim.api.nvim_create_autocmd("VimResized", { buffer = buf, callback = redraw })
  vim.api.nvim_create_autocmd("BufWinLeave", {
    buffer = buf,
    callback = function()
      if vim.api.nvim_win_is_valid(win) then
        vim.wo[win].number = true
        vim.wo[win].signcolumn = "yes"
        vim.wo[win].colorcolumn = "80"
        vim.wo[win].cursorline = false
      end
    end,
  })
  redraw()

  if open_tree then
    vim.schedule(function()
      local ok, api = pcall(require, "nvim-tree.api")
      if ok then
        api.tree.open({ find_file = false })
        if vim.api.nvim_win_is_valid(win) then
          vim.api.nvim_set_current_win(win)
          redraw()
        end
      end
    end)
  end
end

local function find_readme(dir)
  for _, name in ipairs({ "README.md", "readme.md", "Readme.md", "README.MD", "README" }) do
    local path = vim.fs.joinpath(dir, name)
    if vim.uv.fs_stat(path) then return path end
  end
  return nil
end

function M.setup()
  vim.api.nvim_create_autocmd("VimEnter", {
    nested = true,
    callback = function()
      if vim.fn.argc() == 0 then
        M.open(false)
      elseif vim.fn.argc() == 1 and vim.fn.isdirectory(vim.fn.argv(0)) == 1 then
        local dir = vim.fn.fnamemodify(vim.fn.argv(0), ":p")
        vim.cmd.cd(vim.fn.fnameescape(dir))
        local arg_buf = vim.api.nvim_get_current_buf()
        local readme = find_readme(dir)
        if readme then
          local main_win = vim.api.nvim_get_current_win()
          vim.cmd.edit(vim.fn.fnameescape(readme))
          if vim.api.nvim_buf_is_valid(arg_buf) and arg_buf ~= vim.api.nvim_get_current_buf() then
            pcall(vim.api.nvim_buf_delete, arg_buf, { force = true })
          end
          vim.schedule(function()
            local ok, api = pcall(require, "nvim-tree.api")
            if ok then
              api.tree.open({ find_file = true })
              if vim.api.nvim_win_is_valid(main_win) then
                vim.api.nvim_set_current_win(main_win)
              end
            end
          end)
        else
          M.open(true)
          if vim.api.nvim_buf_is_valid(arg_buf) then
            pcall(vim.api.nvim_buf_delete, arg_buf, { force = true })
          end
        end
      end
    end,
  })
end

return M
