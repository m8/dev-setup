-- Minimal Neovim config for LaTeX: file tree on the left, buffer tabs, file search, vimtex.
-- Plugins: lazy.nvim (manager), vscode.nvim (colors), nvim-web-devicons, nvim-tree, mini.nvim, grug-far, vimtex, render-markdown.

vim.g.mapleader = " "
vim.g.maplocalleader = "\\"
vim.g.loaded_netrw = 1 -- nvim-tree replaces the built-in file browser
vim.g.loaded_netrwPlugin = 1

-- Editor options
local o = vim.opt
o.number = true
o.mouse = "a"
o.clipboard = "unnamedplus"
-- Machines without a display (SSH servers): send copied text to the local terminal
-- with OSC 52. Paste with the terminal (Ctrl-Shift-V) or p for text copied in Neovim.
if vim.env.DISPLAY == nil and vim.env.WAYLAND_DISPLAY == nil then
  local osc52 = require("vim.ui.clipboard.osc52")
  local function paste() return { vim.fn.split(vim.fn.getreg(""), "\n"), vim.fn.getregtype("") } end
  vim.g.clipboard = {
    name = "OSC 52",
    copy = { ["+"] = osc52.copy("+"), ["*"] = osc52.copy("*") },
    paste = { ["+"] = paste, ["*"] = paste },
  }
end
o.termguicolors = true
o.wrap = true -- soft wrap long LaTeX paragraphs
o.linebreak = true -- wrap at word boundaries
o.breakindent = true
o.ignorecase = true
o.smartcase = true
o.undofile = true
o.autoread = true
o.signcolumn = "yes"
o.colorcolumn = "80" -- vertical guide line at 80 characters
o.laststatus = 0 -- no status line; the tab bar shows the file name
o.ruler = false -- no line and column numbers at the bottom right
o.fillchars = { eob = " " } -- no ~ below the end of a file
o.spelllang = "en_us"

-- Plugin manager (bootstraps itself on first start)
local lazypath = vim.fn.stdpath("data") .. "/lazy/lazy.nvim"
if not vim.uv.fs_stat(lazypath) then
  vim.fn.system({ "git", "clone", "--filter=blob:none", "--branch=stable",
    "https://github.com/folke/lazy.nvim.git", lazypath })
end
vim.opt.rtp:prepend(lazypath)

require("lazy").setup({
  {
    "Mofiqul/vscode.nvim", -- the VS Code Dark color scheme
    priority = 1000, -- load it before the other plugins
    config = function() vim.cmd.colorscheme("vscode") end,
  },
  {
    "nvim-tree/nvim-web-devicons", -- Nerd Font Devicons tuned to Doom Emacs colors
    opts = {
      default = true,
      strict = true,
      override_by_extension = {
        md   = { icon = "", color = "#51afef", name = "Md" },
        sh   = { icon = "", color = "#c678dd", name = "Sh" },
        bash = { icon = "", color = "#c678dd", name = "Bash" },
        zsh  = { icon = "", color = "#c678dd", name = "Zsh" },
        json = { icon = "", color = "#ECBE7B", name = "Json" },
        py   = { icon = "", color = "#51afef", name = "Py" },
        html = { icon = "", color = "#da8548", name = "Html" },
        tex  = { icon = "", color = "#ff6c6b", name = "Tex" },
        bib  = { icon = "󰂺", color = "#51afef", name = "Bib" },
      },
    },
  },
  {
    "nvim-tree/nvim-tree.lua",
    dependencies = { "nvim-tree/nvim-web-devicons" },
    opts = function() return { -- a function, so lua/tree_git_letters.lua loads after nvim-tree
      hijack_directories = { enable = false }, -- dashboard.lua handles `nvim .` as sidebar + start screen
      on_attach = function(buf) require("preview_tabs").attach(buf) end, -- VS Code style clicks
      view = { width = 30 },
      renderer = {
        root_folder_label = ":t",
        highlight_git = "name", -- changed files and their folders get a color
        indent_markers = { enable = false },
        icons = {
          padding = " ",
          -- nvim-tree's own git icons would show S M R U on folders; tree_git_letters does it instead
          show = { file = true, folder = true, git = false, folder_arrow = true },
          glyphs = {
            default = "",
            symlink = "",
            folder = {
              arrow_closed = "",
              arrow_open = "",
              default = "",
              open = "",
              empty = "",
              empty_open = "",
              symlink = "",
              symlink_open = "",
            },
          },
        },
        decorators = { "Git", "Open", "Hidden", "Modified", "Bookmark", "Diagnostics", "Copied",
          require("tree_git_letters"), "Cut" },
      },
      filters = { custom = { "^\\.git$", "^\\.jj$", "\\.aux$", "\\.log$", "\\.fls$", "\\.fdb_latexmk$", "\\.synctex.gz$", "\\.out$", "\\.bbl$", "\\.blg$" } },
    } end,
  },
  {
    "echasnovski/mini.nvim",
    config = function()
      require("mini.icons").setup() -- used by mini.pick
      require("tabs").setup() -- the tab bar (lua/tabs.lua)
      require("mini.pick").setup()
      require("mini.extra").setup() -- more lists for mini.pick, such as changed git files
      -- Bars in the left margin for lines changed since the last commit, like VS Code
      require("mini.diff").setup({ view = { style = "sign", signs = { add = "▎", change = "▎", delete = "▁" } } })
      require("mini.bufremove").setup()
      -- Pressing Space opens a menu of the keys that can follow it (their desc = "...").
      require("mini.clue").setup({
        triggers = { { mode = "n", keys = "<Leader>" }, { mode = "x", keys = "<Leader>" } },
        clues = {
          { mode = "n", keys = "<Leader>f", desc = "+Find and replace" },
          { mode = "n", keys = "<Leader>b", desc = "+Tab" },
          { mode = "n", keys = "<Leader>g", desc = "+jj / Git" },
        },
        window = { delay = 0, config = { width = "auto", border = "rounded" } },
      })
    end,
  },
  {
    "MagicDuck/grug-far.nvim",
    lazy = true,
    opts = {
      transient = true,
      prefills = { flags = "--fixed-strings" },
      keymaps = { nextInput = "<Tab>", prevInput = "<S-Tab>" },
    },
  },
  {
    "MeanderingProgrammer/render-markdown.nvim",
    ft = { "markdown" },
    dependencies = { "nvim-tree/nvim-web-devicons" },
    opts = {
      sign = { enabled = false },
      heading = {
        sign = false,
        icons = { "", "", "", "", "", "" },
        position = "inline",
        backgrounds = {},
      },
      bullet = {
        icons = { "•", "◦", "▪", "▫" },
      },
      checkbox = {
        unchecked = { icon = "󰄱 ", highlight = "RenderMarkdownUnchecked" },
        checked = {
          icon = "󰱒 ",
          highlight = "RenderMarkdownChecked",
          scope_highlight = "RenderMarkdownCheckedText",
        },
      },
      code = {
        sign = false,
        language = false,
        width = "block",
        left_pad = 2,
        right_pad = 2,
        border = "thin",
      },
      dash = { width = 78 },
      pipe_table = { preset = "round" },
    },
  },
  {
    "sindrets/diffview.nvim",
    cmd = { "DiffviewOpen", "DiffviewClose", "DiffviewFileHistory" },
    dependencies = { "nvim-tree/nvim-web-devicons" },
    opts = {
      enhanced_diff_hl = true,
      file_history_panel = {
        win_config = {
          position = "left",
          width = 42,
        },
      },
      hooks = {
        diff_buf_win_enter = function()
          vim.opt_local.wrap = false
          vim.opt_local.colorcolumn = ""
        end,
      },
      keymaps = {
        view = { { "n", "q", "<cmd>DiffviewClose<cr>", { desc = "Close diff view" } } },
        file_panel = { { "n", "q", "<cmd>DiffviewClose<cr>", { desc = "Close diff view" } } },
        file_history_panel = { { "n", "q", "<cmd>DiffviewClose<cr>", { desc = "Close diff view" } } },
      },
    },
  },
  {
    "lervag/vimtex",
    lazy = false, -- vimtex must not be lazy-loaded
    init = function()
      vim.g.vimtex_view_method = vim.fn.executable("zathura") == 1 and "zathura" or "general"
      vim.g.vimtex_quickfix_open_on_warning = 0
      vim.g.vimtex_toc_config = { todo_sorted = 0 } -- keep TODOs in place in the section map
    end,
  },
}, {
  rocks = { enabled = false },
  checker = { enabled = false },
  change_detection = { enabled = false },
})

-- Colors on top of the VS Code color scheme (VS Code Dark Modern palette).
local function colors()
  local hl = vim.api.nvim_set_hl
  local c = {
    blue = "#569CD6", todo = "#E5C07B", args = "#8B949E",
    text = "#CCCCCC", bright = "#FFFFFF", dim = "#9D9D9D", gray = "#6E7681",
    git_mod = "#E2C08D", git_new = "#73C991", git_del = "#C74E39",
    bar_add = "#2EA043", bar_change = "#0078D4", bar_del = "#F85149",
    tabbar = "#181818", icon = "#8B949E",
  }
  -- LaTeX: few colors, so the prose stays readable. Blue for commands, green for comments,
  -- yellow for TODOs; keys, labels, paths and environment names are gray; math looks like text.
  hl(0, "texCmd", { fg = c.blue }) -- \cite, \ref, \textbf, \times, ...
  hl(0, "texCmdEnv", { fg = c.blue }) -- \begin, \end, \item
  hl(0, "texCmdPart", { fg = c.blue, bold = true }) -- \section, \subsection, ...
  hl(0, "texPartArgTitle", { fg = c.bright, bold = true }) -- the section title
  for _, g in ipairs({ "texRefArg", "texRefConcealedArg", "texFileArg", "texFilesArg", "texEnvArgName",
    "texEnvOpt", "texOpt", "texDelim", "texRefConcealedDelim", "texMathDelim", "texMathDelimZoneTI",
    "texMathDelimZoneTD", "texMathDelimZoneLI", "texMathDelimZoneLD" }) do
    hl(0, g, { fg = c.args }) -- cite keys, labels, file paths, {figure}, [t], braces, $
  end
  for _, g in ipairs({ "texMathZone", "texMathZoneTI", "texMathZoneTD", "texMathZoneLI", "texMathZoneLD",
    "texMathZoneX", "texMathZoneXX", "texMathZoneEnv", "texMathZoneEnvStarred", "texMathZoneEnsured" }) do
    hl(0, g, { fg = c.text }) -- math: like text; its commands (\times) stay blue
  end
  hl(0, "texCommentTodo", { fg = c.todo }) -- TODO, FIXME, XXX in comments
  hl(0, "texTodoNote", { fg = c.todo }) -- the rest of a TODO comment line

  -- File tree: plain names like VS Code; only git status adds color
  for _, g in ipairs({ "NvimTreeFolderName", "NvimTreeOpenedFolderName", "NvimTreeEmptyFolderName",
    "NvimTreeExecFile", "NvimTreeSpecialFile", "NvimTreeSymlink" }) do
    hl(0, g, { fg = c.text })
  end
  hl(0, "NvimTreeRootFolder", { fg = c.dim, bold = true })
  -- Icons (file tree, tabs, file search)
  for name, color in pairs({ Azure = "#519ABA", Blue = "#519ABA", Cyan = "#519ABA", Green = "#8DC149",
    Grey = "#6D8086", Orange = "#E37933", Purple = "#A074C4", Red = "#CC3E44", Yellow = "#CBCB41" }) do
    hl(0, "MiniIcons" .. name, { fg = color })
  end
  hl(0, "NvimTreeFolderIcon", { fg = c.icon })
  for _, g in ipairs({ "NvimTreeFolderArrowClosed", "NvimTreeFolderArrowOpen" }) do
    hl(0, g, { fg = c.icon })
  end
  hl(0, "DashboardLogo", { fg = c.gray })
  hl(0, "DashboardItem", { fg = c.blue })
  hl(0, "DashboardKey", { fg = c.gray })
  hl(0, "DashboardFooter", { fg = c.dim })
  -- Git letters at the right edge of the tree (lua/tree_git_letters.lua)
  hl(0, "TreeGitModified", { fg = c.git_mod })
  hl(0, "TreeGitNew", { fg = c.git_new })
  hl(0, "TreeGitDeleted", { fg = c.git_del })
  hl(0, "TreeSubmodule", { fg = "#A074C4" })
  hl(0, "NvimTreeIndentMarker", { fg = c.gray })
  for kind, color in pairs({ Dirty = c.git_mod, Staged = c.git_new, New = c.git_new, Renamed = c.git_new,
    Merge = c.git_del, Deleted = c.git_del, Ignored = c.gray }) do
    hl(0, "NvimTreeGit" .. kind .. "Icon", { fg = color })
    hl(0, "NvimTreeGitFile" .. kind .. "HL", { fg = color })
    hl(0, "NvimTreeGitFolder" .. kind .. "HL", { fg = color })
  end

  -- Bars in the left margin for changed lines
  hl(0, "MiniDiffSignAdd", { fg = c.bar_add })
  hl(0, "MiniDiffSignChange", { fg = c.bar_change })
  hl(0, "MiniDiffSignDelete", { fg = c.bar_del })

  -- Subtle GitHub-dark diff tints (replaces harsh solid red/green blocks in Diffview)
  hl(0, "DiffAdd", { bg = "#1c3326" })
  hl(0, "DiffDelete", { bg = "#351d20", fg = "#6e4044" })
  hl(0, "DiffChange", { bg = "#1b2836" })
  hl(0, "DiffText", { bg = "#2d5239" })
  hl(0, "DiffviewDiffAddAsDelete", { bg = "#351d20" })
  hl(0, "DiffviewDiffDelete", { fg = "#3c3c3c" })
  hl(0, "DiffviewDiffDeleteDim", { fg = "#3c3c3c" })
  hl(0, "Folded", { fg = c.dim, bg = "#22252a" })

  -- Clean neutral VS Code / GitHub-dark Markdown highlights (render-markdown.nvim)
  hl(0, "RenderMarkdownH1", { fg = c.bright, bold = true })
  hl(0, "RenderMarkdownH2", { fg = c.blue, bold = true })
  hl(0, "RenderMarkdownH3", { fg = "#9CDCFE", bold = true })
  hl(0, "RenderMarkdownH4", { fg = c.text, bold = true })
  hl(0, "RenderMarkdownH5", { fg = c.dim, bold = true })
  hl(0, "RenderMarkdownH6", { fg = c.dim, bold = true })
  hl(0, "@markup.heading.1.markdown", { fg = c.bright, bold = true })
  hl(0, "@markup.heading.2.markdown", { fg = c.blue, bold = true })
  hl(0, "@markup.heading.3.markdown", { fg = "#9CDCFE", bold = true })
  hl(0, "@markup.heading.4.markdown", { fg = c.text, bold = true })
  hl(0, "@markup.heading.5.markdown", { fg = c.dim, bold = true })
  hl(0, "@markup.heading.6.markdown", { fg = c.dim, bold = true })
  for i = 1, 6 do hl(0, "RenderMarkdownH" .. i .. "Bg", { bg = "NONE" }) end
  hl(0, "RenderMarkdownCode", { bg = "#252526" })
  hl(0, "RenderMarkdownCodeBorder", { bg = "#252526", fg = "#333333" })
  hl(0, "RenderMarkdownCodeInline", { fg = "#9CDCFE", bg = "#282828" })
  hl(0, "RenderMarkdownBullet", { fg = c.gray })
  hl(0, "RenderMarkdownQuote", { fg = c.gray })
  hl(0, "RenderMarkdownDash", { fg = "#333333" })
  hl(0, "RenderMarkdownUnchecked", { fg = c.gray })
  hl(0, "RenderMarkdownChecked", { fg = c.git_new })
  hl(0, "RenderMarkdownCheckedText", { fg = c.gray, strikethrough = true })
  hl(0, "RenderMarkdownTableHead", { fg = "#9CDCFE", bold = true })
  hl(0, "RenderMarkdownTableRow", { fg = "#3C3C3C" })

  -- Tab bar (lua/tabs.lua): the open tab has the editor background, the others are gray
  -- on a darker bar; unsaved tabs are yellow, preview tabs are in italics
  local editor_bg = vim.api.nvim_get_hl(0, { name = "Normal" }).bg or "NONE"
  hl(0, "TabsFill", { bg = c.tabbar })
  hl(0, "TabsCurrent", { fg = c.bright, bg = editor_bg, bold = true })
  hl(0, "TabsHidden", { fg = c.dim, bg = c.tabbar })
  hl(0, "TabsModifiedCurrent", { fg = c.git_mod, bg = editor_bg, bold = true })
  hl(0, "TabsModifiedHidden", { fg = c.git_mod, bg = c.tabbar })
  hl(0, "TabsPreviewCurrent", { fg = c.bright, bg = editor_bg, italic = true })
  hl(0, "TabsPreviewHidden", { fg = c.dim, bg = c.tabbar, italic = true })
  hl(0, "TabsCloseCurrent", { fg = c.text, bg = editor_bg })
  hl(0, "TabsCloseHidden", { fg = c.gray, bg = c.tabbar })
end
colors()
vim.api.nvim_create_autocmd("ColorScheme", { callback = colors })

-- Completion while typing in .tex files (built into Neovim 0.12): after \cite{ it lists
-- the .bib entries, after \ref{ the labels, after \ the commands. Ordinary words get no popup.
vim.o.completeopt = "menuone,noselect,fuzzy,popup"
vim.api.nvim_create_autocmd("FileType", {
  pattern = "tex",
  callback = function()
    vim.opt_local.complete = "o" -- only vimtex's omnifunc
    vim.opt_local.autocomplete = true
  end,
})
vim.api.nvim_create_autocmd("FileType", {
  pattern = "markdown",
  callback = function()
    vim.opt_local.colorcolumn = ""
  end,
})

-- Keys
local map = vim.keymap.set
map("n", "<leader>e", "<cmd>NvimTreeToggle<cr>", { desc = "Toggle file tree" })
map("n", "<S-h>", "<cmd>bprevious<cr>", { desc = "Previous tab" })
map("n", "<S-l>", "<cmd>bnext<cr>", { desc = "Next tab" })
map("n", "<leader>bd", function() require("mini.bufremove").delete() end, { desc = "Close tab" })
local find_files = function() require("mini.pick").builtin.files() end
map("n", "<leader><space>", find_files, { desc = "Find file" })
map("n", "<leader>p", find_files, { desc = "Find file" })
map("n", "<C-p>", find_files, { desc = "Find file (like VS Code)" })
local search_text = function() require("mini.pick").builtin.grep_live() end
map("n", "<leader>/", search_text, { desc = "Search text in all files" })
map("n", "<leader>ff", find_files, { desc = "Find file by name" })
map("n", "<leader>fo", function() require("mini.extra").pickers.oldfiles() end, { desc = "Recent files" })
map("n", "<leader>fg", search_text, { desc = "Find text across files" })
map("n", "<leader>fi", function()
  require("mini.extra").pickers.buf_lines({ scope = "current" })
end, { desc = "Find text in this file" })
map("n", "<leader>fr", function() require("find_replace").in_buffer() end, { desc = "Replace in this file" })
map("n", "<leader>fR", function()
  require("grug-far").open({ staticTitle = "Replace across files" })
end, { desc = "Replace across files (preview)" })
map("n", "<leader>,", function() require("mini.pick").builtin.buffers() end, { desc = "Pick open tab" })
map("n", "<leader>s", "<cmd>setlocal spell!<cr>", { desc = "Toggle spell check" })
map("n", "<leader>c", function() require("make_build").run() end, { desc = "Compile (make -j)" })
map("n", "<leader>m", "<cmd>RenderMarkdown toggle<cr>", { desc = "Toggle Markdown rendering" })
map("n", "<leader>a", function() require("agent_fill").inline() end, { desc = "Agent inline fill / prompt" })
map("x", "<leader>a", function() require("agent_fill").visual() end, { desc = "Agent edit selection" })
map("n", "<leader>A", function() require("agent_fill").fill_all() end, { desc = "Agent fill all markers" })
-- Version control (jj-first with git fallback; lua/vcs.lua).
-- The margin bars come from mini.diff; ]h and [h jump between changes.
map("n", "<leader>gc", function() require("vcs").commit_file() end, { desc = "Commit this file" })
map("n", "<leader>gC", function() require("vcs").commit_all() end, { desc = "Commit all changes" })
map("n", "<leader>gs", function() require("vcs").status() end, { desc = "Status / changed files" })
map("n", "<leader>gd", function() require("mini.diff").toggle_overlay(0) end, { desc = "Show changes in this file" })
map("n", "<leader>gD", function()
  local view = require("diffview.lib").get_current_view()
  vim.cmd(view and "DiffviewClose" or "DiffviewOpen")
end, { desc = "Changed files + side-by-side diff" })
map("n", "<leader>gh", function()
  local is_file = vim.bo.buftype == "" and vim.api.nvim_buf_get_name(0) ~= ""
  vim.cmd(is_file and "DiffviewFileHistory %" or "DiffviewFileHistory")
end, { desc = "File history + diff (repo if on tree)" })
map("n", "<leader>gH", "<cmd>DiffviewFileHistory<cr>", { desc = "Repo commit history + diffs" })
map("n", "<leader>gm", function() require("vcs").describe() end, { desc = "Describe @ (message)" })
map("n", "<leader>gn", function() require("vcs").new_change() end, { desc = "New change (jj new)" })
map("n", "<leader>gq", function() require("vcs").squash() end, { desc = "Squash @ into parent" })
map("n", "<leader>gu", function() require("vcs").undo() end, { desc = "Undo last jj op" })
map("n", "<leader>gp", function() require("vcs").push() end, { desc = "Push (jj git push / git push)" })
map("n", "<leader>gr", function() require("vcs").restore_file() end, { desc = "Restore this file (discard)" })
map("n", "<leader>gb", function() require("vcs").blame_line() end, { desc = "Blame / annotate current line" })
map("n", "<leader>gl", function() require("vcs").log() end, { desc = "Log (jj log / git log)" })
map("n", "<leader>gg", function() require("vcs").tui() end, { desc = "jjui / jj log (lazygit in git)" })
map("n", "<leader>o", function() require("tex_outline").toggle() end, { desc = "Toggle section map" })
map("n", "<Esc>", "<cmd>nohlsearch<cr><Esc>", { desc = "Clear search highlight" })
-- Ctrl-arrows move by word, like VS Code (stops at punctuation such as \ and {)
map({ "n", "x" }, "<C-Left>", "b", { desc = "Previous word" })
map({ "n", "x" }, "<C-Right>", "w", { desc = "Next word" })
map("i", "<C-Left>", "<C-o>b", { desc = "Previous word" })
map("i", "<C-Right>", "<C-o>w", { desc = "Next word" })
-- In the completion menu: Tab and Shift-Tab move, Enter accepts the selected entry
map("i", "<Tab>", function() return vim.fn.pumvisible() == 1 and "<C-n>" or "<Tab>" end, { expr = true })
map("i", "<S-Tab>", function() return vim.fn.pumvisible() == 1 and "<C-p>" or "<S-Tab>" end, { expr = true })
map("i", "<CR>", function()
  return (vim.fn.pumvisible() == 1 and vim.fn.complete_info({ "selected" }).selected ~= -1) and "<C-y>" or "<CR>"
end, { expr = true })
map("n", "j", "gj") -- move by screen line inside wrapped paragraphs
map("n", "k", "gk")

-- :Shortcuts shows the keys of this config (lua/shortcuts.lua). Typing :shortcuts works too.
vim.api.nvim_create_user_command("Shortcuts", function() require("shortcuts").open() end, { desc = "Show the keys" })
vim.cmd([[cnoreabbrev <expr> shortcuts getcmdtype() == ':' && getcmdline() == 'shortcuts' ? 'Shortcuts' : 'shortcuts']])
map("n", "<leader>?", "<cmd>Shortcuts<cr>", { desc = "Show the keys" })

-- :q closes the tab (the open file), like closing a tab in VS Code, instead of the window.
-- A split window still closes as before, and :q on the last tab exits Neovim.
-- In the file tree, the section map or help, :q works as usual. :wq saves first.
local function clean_err(err)
  local s = tostring(err)
  return s:match("(E%d+:.*)$") or s
end

local function run_cmd(cmd)
  local ok, err = pcall(vim.cmd, cmd)
  if not ok then
    vim.notify(clean_err(err), vim.log.levels.ERROR)
  end
end

local function close_tab(bang)
  local buf = vim.api.nvim_get_current_buf()
  local editors = 0 -- windows in this tab page that show a file
  for _, w in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    local b = vim.api.nvim_win_get_buf(w)
    if vim.api.nvim_win_get_config(w).relative == "" and vim.bo[b].buflisted then editors = editors + 1 end
  end
  if vim.bo[buf].filetype == "dashboard" and editors == 0 then
    run_cmd(bang and "qall!" or "qall")
  elseif (vim.bo[buf].buftype ~= "" and vim.bo[buf].filetype ~= "mediaview") or not vim.bo[buf].buflisted or editors > 1 then
    run_cmd(bang and "quit!" or "quit")
  elseif #vim.fn.getbufinfo({ buflisted = 1 }) <= 1 then
    run_cmd(bang and "qall!" or "qall")
  else
    require("mini.bufremove").delete(buf, bang)
  end
end
vim.api.nvim_create_user_command("CloseTab", function(o) close_tab(o.bang) end, { bang = true })
vim.api.nvim_create_user_command("WriteCloseTab", function(o)
  local ok, err = pcall(vim.cmd.write)
  if not ok then
    vim.notify(clean_err(err), vim.log.levels.ERROR)
    return
  end
  close_tab(o.bang)
end, { bang = true })
vim.api.nvim_create_user_command("AgentFill", function() require("agent_fill").inline() end, { desc = "Agent inline fill" })
vim.api.nvim_create_user_command("AgentFillAll", function() require("agent_fill").fill_all() end, { desc = "Agent fill all markers" })
vim.api.nvim_create_user_command("Make", function(o) require("make_build").run(o.fargs) end,
  { nargs = "*", desc = "Run make -j in the nearest Makefile directory" })
-- Auto-reload buffers edited externally (e.g. by AI agents in an adjacent Herdr pane)
vim.api.nvim_create_autocmd({ "FocusGained", "BufEnter", "CursorHold" }, {
  callback = function()
    if vim.fn.getcmdwintype() == "" then vim.cmd("silent! checktime") end
  end,
})
require("dashboard").setup()
require("media_view").setup()
vim.cmd([[cnoreabbrev <expr> q getcmdtype() == ':' && getcmdline() == 'q' ? 'CloseTab' : 'q']])
vim.cmd([[cnoreabbrev <expr> wq getcmdtype() == ':' && getcmdline() == 'wq' ? 'WriteCloseTab' : 'wq']])
