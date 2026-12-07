-- Async `make -j` runner (Space c / :Make [args]).
-- Finds the nearest Makefile upward from the current file (or cwd), saves
-- modified buffers, runs `make -j` in the background, and opens the quickfix
-- list only if the build fails.

local M = {}

local running = false

local function find_make_dir()
  local name = vim.api.nvim_buf_get_name(0)
  local start = (name ~= "" and vim.bo.buftype == "") and vim.fs.dirname(name) or vim.fn.getcwd()
  local found = vim.fs.find({ "Makefile", "makefile", "GNUmakefile" }, { path = start, upward = true })[1]
  return found and vim.fs.dirname(found) or nil
end

function M.run(extra_args)
  if running then
    vim.notify("make -j is already running", vim.log.levels.WARN)
    return
  end

  local dir = find_make_dir()
  if not dir then
    vim.notify("No Makefile found", vim.log.levels.WARN)
    return
  end

  pcall(vim.cmd, "silent! wall")

  local cmd = { "make", "-j" }
  if extra_args and #extra_args > 0 then
    vim.list_extend(cmd, extra_args)
  end
  local label = table.concat(cmd, " ")
  local title = label .. " (" .. vim.fn.fnamemodify(dir, ":~") .. ")"

  running = true
  local started = vim.uv.hrtime()
  vim.notify("Running " .. label .. "...", vim.log.levels.INFO)

  vim.system(cmd, { cwd = dir, text = true }, function(res)
    vim.schedule(function()
      running = false
      local secs = (vim.uv.hrtime() - started) / 1e9
      if res.code == 0 then
        local qf = vim.fn.getqflist({ title = 1 })
        if qf.title and qf.title:find("^make ") then
          pcall(vim.cmd, "cclose")
        end
        vim.notify(string.format("%s succeeded (%.1fs)", label, secs), vim.log.levels.INFO)
        return
      end

      local out = (res.stdout or "") .. "\n" .. (res.stderr or "")
      local lines = {}
      for line in out:gmatch("[^\r\n]+") do
        table.insert(lines, line)
      end
      if #lines == 0 then
        lines = { string.format("%s exited with code %d", label, res.code) }
      end
      vim.fn.setqflist({}, " ", { title = title, lines = lines })
      vim.cmd("botright copen 10")
      vim.notify(string.format("%s failed (exit %d)", label, res.code), vim.log.levels.ERROR)
    end)
  end)
end

return M
