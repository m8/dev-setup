-- jj-first version control helpers for Neovim, with plain git fallback.
-- Auto-detects .jj upward from the current file (or cwd); falls back to .git.

local M = {}

local function find_exe(name)
  local exe = vim.fn.exepath(name)
  if exe ~= "" then return exe end
  local local_bin = vim.fn.expand("~/.local/bin/" .. name)
  if vim.fn.executable(local_bin) == 1 then return local_bin end
  return nil
end

local function current_dir()
  local name = vim.api.nvim_buf_get_name(0)
  if name ~= "" and vim.bo.buftype == "" then
    return vim.fs.dirname(name)
  end
  return vim.fn.getcwd()
end

local function detect_repo(start_dir)
  local start = start_dir or current_dir()
  local jj_dir = vim.fs.find(".jj", { path = start, upward = true })[1]
  local git_dir = vim.fs.find(".git", { path = start, upward = true })[1]
  local jj_root = jj_dir and vim.fs.dirname(jj_dir) or nil
  local git_root = git_dir and vim.fs.dirname(git_dir) or nil
  -- Pick whichever repo root is closest (submodule-aware); prefer jj on tie (colocated repo).
  if jj_root and (not git_root or #jj_root >= #git_root) then
    local exe = find_exe("jj")
    if not exe then
      vim.notify("jj repository detected, but jj is not in PATH", vim.log.levels.ERROR)
      return nil
    end
    return { kind = "jj", root = jj_root, exe = exe }
  end
  if git_root then
    local exe = find_exe("git")
    if not exe then
      vim.notify("git is not installed", vim.log.levels.ERROR)
      return nil
    end
    return { kind = "git", root = git_root, exe = exe }
  end
  vim.notify("Not inside a jj or git repository", vim.log.levels.WARN)
  return nil
end

local function current_relpath(repo)
  local name = vim.api.nvim_buf_get_name(0)
  if name == "" or vim.bo.buftype ~= "" then
    vim.notify("Current buffer is not a file", vim.log.levels.WARN)
    return nil
  end
  local real_root = vim.uv.fs_realpath(repo.root) or repo.root
  local real_file = vim.uv.fs_realpath(name) or name
  local rel = vim.fs.relpath(real_root, real_file)
  if not rel then
    vim.notify("Current file is outside the repository", vim.log.levels.WARN)
    return nil
  end
  return rel, vim.fn.fnamemodify(name, ":t")
end

local function trim(s)
  return (s or ""):gsub("^%s+", ""):gsub("%s+$", "")
end

local function first_nonempty(stdout, stderr)
  for _, chunk in ipairs({ stderr, stdout }) do
    for line in (chunk or ""):gmatch("[^\r\n]+") do
      local t = trim(line)
      if t ~= "" then return t end
    end
  end
  return ""
end

local function refresh()
  pcall(vim.cmd, "silent! checktime")
  pcall(function() require("nvim-tree.api").tree.reload() end)
  pcall(function()
    local diff = require("mini.diff")
    local buf = vim.api.nvim_get_current_buf()
    if diff.get_buf_data(buf) then
      diff.disable(buf)
      diff.enable(buf)
    end
  end)
end

local function run_sync(repo, args)
  local cmd = { repo.exe }
  if repo.kind == "jj" then
    table.insert(cmd, "--no-pager")
    table.insert(cmd, "--color=never")
  end
  vim.list_extend(cmd, args)
  return vim.system(cmd, { cwd = repo.root, text = true }):wait()
end

local function refresh_ssh_sock()
  local sock = vim.fn.expand("~/.ssh/ssh_auth_sock")
  local real = vim.uv.fs_realpath(sock)
  if real and vim.fn.getftype(real) == "socket" then
    vim.env.SSH_AUTH_SOCK = sock
  end
end

local function run_async(repo, args, label, on_ok)
  refresh_ssh_sock()
  local cmd = { repo.exe }
  if repo.kind == "jj" then
    table.insert(cmd, "--no-pager")
    table.insert(cmd, "--color=never")
  end
  vim.list_extend(cmd, args)
  vim.notify(label .. "...", vim.log.levels.INFO)
  vim.system(cmd, { cwd = repo.root, text = true }, function(res)
    vim.schedule(function()
      if res.code == 0 then
        refresh()
        local msg = first_nonempty(res.stdout, res.stderr)
        vim.notify(msg ~= "" and (label .. ": " .. msg) or (label .. " done"), vim.log.levels.INFO)
        if on_ok then on_ok(res) end
      else
        local err = trim((res.stderr or "") .. "\n" .. (res.stdout or ""))
        vim.notify(label .. " failed:\n" .. (err ~= "" and err or ("exit " .. res.code)), vim.log.levels.ERROR)
      end
    end)
  end)
end

local function open_float_lines(title, lines, opts)
  opts = opts or {}
  local buf = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].bufhidden = "wipe"

  local max_w = 24
  for _, l in ipairs(lines) do
    max_w = math.max(max_w, vim.fn.strdisplaywidth(l))
  end

  local cfg
  if opts.cursor then
    cfg = {
      relative = "cursor", row = 1, col = 0,
      style = "minimal", border = "rounded",
      width = math.min(max_w + 2, math.max(20, vim.o.columns - 4)),
      height = math.min(#lines, 8),
      title = " " .. title .. " ", title_pos = "left",
    }
  else
    local w = math.min(math.max(max_w + 4, 60), vim.o.columns - 6)
    local h = math.min(math.max(#lines, 8), vim.o.lines - 6)
    cfg = {
      relative = "editor",
      row = math.floor((vim.o.lines - h) / 2) - 1,
      col = math.floor((vim.o.columns - w) / 2),
      style = "minimal", border = "rounded",
      width = w, height = h,
      title = " " .. title .. " ", title_pos = "center",
      footer = " q or Esc closes ", footer_pos = "center",
    }
  end

  local win = vim.api.nvim_open_win(buf, not opts.cursor, cfg)
  vim.wo[win].wrap = false

  if opts.cursor then
    vim.api.nvim_create_autocmd({ "CursorMoved", "CursorMovedI", "BufLeave", "InsertEnter" }, {
      once = true,
      callback = function()
        if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      end,
    })
  else
    for _, key in ipairs({ "q", "<Esc>" }) do
      vim.keymap.set("n", key, function()
        if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      end, { buffer = buf, nowait = true, silent = true })
    end
  end
end

local function open_term_float(cmd, cwd)
  refresh_ssh_sock()
  local buf = vim.api.nvim_create_buf(false, true)
  local function full_cfg()
    return {
      relative = "editor", style = "minimal", border = "none",
      row = 0, col = 0,
      width = vim.o.columns, height = vim.o.lines,
      zindex = 50,
    }
  end
  local win = vim.api.nvim_open_win(buf, true, full_cfg())
  local grp = vim.api.nvim_create_augroup("VcsTermFloat_" .. buf, { clear = true })
  vim.api.nvim_create_autocmd("VimResized", {
    group = grp,
    callback = function()
      if vim.api.nvim_win_is_valid(win) then
        vim.api.nvim_win_set_config(win, full_cfg())
      end
    end,
  })
  vim.fn.jobstart(cmd, {
    cwd = cwd,
    term = true,
    on_exit = function()
      pcall(vim.api.nvim_del_augroup_by_id, grp)
      if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      if vim.api.nvim_buf_is_valid(buf) then vim.api.nvim_buf_delete(buf, { force = true }) end
      refresh()
    end,
  })
  vim.cmd.startinsert()
end

-- Space g c: commit only the current file (jj commit -m ... -- <file>, or git add + commit -- <file>)
function M.commit_file()
  local repo = detect_repo()
  if not repo then return end
  local rel, base = current_relpath(repo)
  if not rel then return end

  local ok, err = pcall(vim.cmd.write)
  if not ok then
    vim.notify("Could not save file: " .. tostring(err), vim.log.levels.ERROR)
    return
  end

  if repo.kind == "jj" then
    local chk = run_sync(repo, { "diff", "--name-only", "--", rel })
    if chk.code == 0 and trim(chk.stdout) == "" then
      vim.notify("No changes in " .. base .. " to commit", vim.log.levels.INFO)
      return
    end
  else
    local chk = run_sync(repo, { "status", "--porcelain", "--", rel })
    if chk.code == 0 and trim(chk.stdout) == "" then
      vim.notify("No changes in " .. base .. " to commit", vim.log.levels.INFO)
      return
    end
  end

  vim.ui.input({ prompt = string.format("Commit %s (%s): ", base, repo.kind) }, function(msg)
    if not msg or trim(msg) == "" then return end
    if repo.kind == "jj" then
      run_async(repo, { "commit", "-m", msg, "--", rel }, "jj commit " .. base)
    else
      local add = run_sync(repo, { "add", "--", rel })
      if add.code ~= 0 then
        vim.notify("git add failed: " .. trim(add.stderr), vim.log.levels.ERROR)
        return
      end
      run_async(repo, { "commit", "-m", msg, "--", rel }, "git commit " .. base)
    end
  end)
end

-- Space g C: commit all changes
function M.commit_all()
  local repo = detect_repo()
  if not repo then return end
  pcall(vim.cmd, "silent! wall")

  vim.ui.input({ prompt = string.format("Commit all (%s): ", repo.kind) }, function(msg)
    if not msg or trim(msg) == "" then return end
    if repo.kind == "jj" then
      run_async(repo, { "commit", "-m", msg }, "jj commit")
    else
      run_async(repo, { "commit", "-am", msg }, "git commit -a")
    end
  end)
end

-- Space g s: pick from changed files (jj diff --summary / git status --porcelain)
function M.status()
  local repo = detect_repo()
  if not repo then return end

  local items = {}
  if repo.kind == "jj" then
    local res = run_sync(repo, { "diff", "--summary" })
    if res.code ~= 0 then
      vim.notify("jj diff failed: " .. trim(res.stderr), vim.log.levels.ERROR)
      return
    end
    for line in (res.stdout or ""):gmatch("[^\r\n]+") do
      local status, path = line:match("^([AMDRC])%s+(.+)$")
      if status and path then
        local target = path:gsub("{[^}]*=>%s*([^}]*)}", "%1")
        if target:find(" => ") then target = target:match(" => (.+)$") or target end
        table.insert(items, { text = status .. "  " .. target, path = repo.root .. "/" .. target })
      end
    end
  else
    local res = run_sync(repo, { "status", "--porcelain" })
    if res.code ~= 0 then
      vim.notify("git status failed: " .. trim(res.stderr), vim.log.levels.ERROR)
      return
    end
    for line in (res.stdout or ""):gmatch("[^\r\n]+") do
      local xy, path = line:match("^(..)%s+(.+)$")
      if xy and path then
        local target = path:match(" -> (.+)$") or path
        local tag = xy == "??" and "?" or trim(xy)
        table.insert(items, { text = tag .. "  " .. target, path = repo.root .. "/" .. target })
      end
    end
  end

  if #items == 0 then
    vim.notify("Working copy is clean", vim.log.levels.INFO)
    return
  end

  require("mini.pick").start({
    source = {
      name = repo.kind == "jj" and "Changed files (jj)" or "Changed files (git)",
      items = items,
      choose = function(item)
        vim.schedule(function() vim.cmd.edit(vim.fn.fnameescape(item.path)) end)
      end,
    },
  })
end

-- Space g m: describe current change (jj describe / git commit --amend)
function M.describe()
  local repo = detect_repo()
  if not repo then return end

  if repo.kind == "jj" then
    local cur = run_sync(repo, { "log", "-r", "@", "--no-graph", "-T", "description.first_line()" })
    local default = cur.code == 0 and trim(cur.stdout) or ""
    vim.ui.input({ prompt = "jj describe @: ", default = default }, function(msg)
      if msg == nil then return end
      run_async(repo, { "describe", "-m", msg }, "jj describe")
    end)
  else
    local cur = run_sync(repo, { "log", "-1", "--pretty=%s" })
    local default = cur.code == 0 and trim(cur.stdout) or ""
    vim.ui.input({ prompt = "git amend message: ", default = default }, function(msg)
      if not msg or trim(msg) == "" then return end
      run_async(repo, { "commit", "--amend", "-m", msg }, "git amend")
    end)
  end
end

-- Space g n: start a new jj change (message optional)
function M.new_change()
  local repo = detect_repo()
  if not repo then return end
  if repo.kind ~= "jj" then
    vim.notify("jj new requires a jj repository", vim.log.levels.WARN)
    return
  end
  pcall(vim.cmd, "silent! wall")
  vim.ui.input({ prompt = "jj new (message optional): " }, function(msg)
    if msg == nil then return end
    local args = trim(msg) ~= "" and { "new", "-m", msg } or { "new" }
    run_async(repo, args, "jj new")
  end)
end

-- Space g q: squash @ into parent @-
function M.squash()
  local repo = detect_repo()
  if not repo then return end
  if repo.kind ~= "jj" then
    vim.notify("jj squash requires a jj repository", vim.log.levels.WARN)
    return
  end
  pcall(vim.cmd, "silent! wall")

  local d_cur = trim(run_sync(repo, { "log", "-r", "@", "--no-graph", "-T", "description" }).stdout)
  local d_par = trim(run_sync(repo, { "log", "-r", "@-", "--no-graph", "-T", "description" }).stdout)
  if d_cur ~= "" and d_par ~= "" then
    local default = d_par:match("^[^\r\n]+") or d_par
    vim.ui.input({ prompt = "Squash message (empty keeps parent): ", default = default }, function(msg)
      if msg == nil then return end
      local args = trim(msg) ~= "" and { "squash", "-m", msg } or { "squash", "-u" }
      run_async(repo, args, "jj squash")
    end)
  else
    run_async(repo, { "squash" }, "jj squash")
  end
end

-- Space g u: undo last jj operation
function M.undo()
  local repo = detect_repo()
  if not repo then return end
  if repo.kind ~= "jj" then
    vim.notify("jj undo requires a jj repository", vim.log.levels.WARN)
    return
  end
  run_async(repo, { "undo" }, "jj undo")
end

-- Space g p: push asynchronously
function M.push()
  local repo = detect_repo()
  if not repo then return end
  if repo.kind == "jj" then
    run_async(repo, { "git", "push" }, "jj git push")
  else
    run_async(repo, { "push" }, "git push")
  end
end

-- Space g r: restore current file to parent revision (with confirmation)
function M.restore_file()
  local repo = detect_repo()
  if not repo then return end
  local rel, base = current_relpath(repo)
  if not rel then return end

  vim.ui.input({ prompt = string.format("Discard changes in %s? [y/N]: ", base) }, function(ans)
    if not ans or ans:lower() ~= "y" then return end
    local args = repo.kind == "jj" and { "restore", "--", rel } or { "checkout", "--", rel }
    run_async(repo, args, repo.kind .. " restore " .. base, function()
      pcall(vim.cmd, "edit!")
    end)
  end)
end

-- Space g b: blame / annotate the current line in a floating popup
function M.blame_line()
  local repo = detect_repo()
  if not repo then return end
  local rel = current_relpath(repo)
  if not rel then return end
  local lnum = vim.api.nvim_win_get_cursor(0)[1]

  if repo.kind == "jj" then
    local tmpl = 'commit.change_id().short(8) ++ "\\t" ++ commit.author().name() ++ "\\t" ++ commit.author().timestamp().ago() ++ "\\t" ++ commit.description().first_line() ++ "\\n"'
    local res = run_sync(repo, { "file", "annotate", "-T", tmpl, rel })
    if res.code ~= 0 then
      vim.notify("jj annotate failed: " .. trim(res.stderr), vim.log.levels.ERROR)
      return
    end
    local idx, target = 0, nil
    for line in (res.stdout or ""):gmatch("[^\r\n]+") do
      idx = idx + 1
      if idx == lnum then target = line break end
    end
    if not target then
      vim.notify("No annotation for line " .. lnum, vim.log.levels.INFO)
      return
    end
    local cid, author, ago, desc = target:match("^([^\t]*)\t([^\t]*)\t([^\t]*)\t(.*)$")
    local lines = {
      string.format("%s  %s (%s)", cid or "?", author or "?", ago or "?"),
      (desc and desc ~= "") and desc or "(no description set)",
    }
    open_float_lines("jj annotate :" .. lnum, lines, { cursor = true })
  else
    local res = run_sync(repo, { "blame", "-L", lnum .. "," .. lnum, "--porcelain", "--", rel })
    if res.code ~= 0 then
      vim.notify("git blame failed: " .. trim(res.stderr), vim.log.levels.ERROR)
      return
    end
    local sha = (res.stdout or ""):match("^(%x+)") or "?"
    local author = (res.stdout or ""):match("\nauthor ([^\n]+)") or "?"
    local ts = tonumber((res.stdout or ""):match("\nauthor%-time (%d+)"))
    local summary = (res.stdout or ""):match("\nsummary ([^\n]+)") or ""
    local date = ts and os.date("%Y-%m-%d", ts) or "?"
    local lines = {
      string.format("%s  %s (%s)", sha:sub(1, 8), author, date),
      summary,
    }
    open_float_lines("git blame :" .. lnum, lines, { cursor = true })
  end
end

-- Space g l: show recent log in a floating window
function M.log()
  local repo = detect_repo()
  if not repo then return end
  local res
  if repo.kind == "jj" then
    res = run_sync(repo, { "log", "-n", "30" })
  else
    res = run_sync(repo, { "log", "--graph", "--oneline", "--decorate", "-n", "30" })
  end
  if res.code ~= 0 then
    vim.notify(repo.kind .. " log failed: " .. trim(res.stderr), vim.log.levels.ERROR)
    return
  end
  local lines = {}
  for line in (res.stdout or ""):gmatch("[^\r\n]+") do
    table.insert(lines, line)
  end
  if #lines == 0 then lines = { "(empty)" } end
  open_float_lines(repo.kind .. " log", lines)
end

-- Space g g (and tree right-click on submodules): open jjui in jj repos, lazygit in git repos
function M.tui_at(dir)
  local repo = detect_repo(dir)
  if not repo then return end
  if repo.kind == "jj" then
    local jjui = find_exe("jjui")
    if jjui then
      open_term_float({ jjui }, repo.root)
    else
      M.log()
    end
  else
    local lg = find_exe("lazygit")
    if lg then
      open_term_float({ lg }, repo.root)
    else
      require("lazygit_float").open()
    end
  end
end

function M.tui()
  M.tui_at(nil)
end

return M
