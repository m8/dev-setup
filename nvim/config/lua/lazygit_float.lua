-- lazygit in a floating window over Neovim (Space g g). Quit lazygit with q.
-- Afterwards the files are reloaded, so changes from lazygit (checkout, reset) show up.

local M = {}

function M.open()
  local exe = vim.fn.exepath("lazygit")
  if exe == "" then exe = vim.fn.expand("~/.local/bin/lazygit") end
  if vim.fn.executable(exe) == 0 then
    vim.notify("lazygit is not installed (run ~/dev-setup/install)", vim.log.levels.ERROR)
    return
  end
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
  local grp = vim.api.nvim_create_augroup("LazygitFloat_" .. buf, { clear = true })
  vim.api.nvim_create_autocmd("VimResized", {
    group = grp,
    callback = function()
      if vim.api.nvim_win_is_valid(win) then
        vim.api.nvim_win_set_config(win, full_cfg())
      end
    end,
  })
  vim.fn.jobstart({ exe }, {
    term = true,
    on_exit = function()
      pcall(vim.api.nvim_del_augroup_by_id, grp)
      if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      if vim.api.nvim_buf_is_valid(buf) then vim.api.nvim_buf_delete(buf, { force = true }) end
      vim.cmd("silent! checktime")
      pcall(function() require("nvim-tree.api").tree.reload() end)
    end,
  })
  vim.cmd.startinsert()
end

return M
