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
  local width = math.floor(vim.o.columns * 0.9)
  local height = math.floor(vim.o.lines * 0.85)
  local buf = vim.api.nvim_create_buf(false, true)
  local win = vim.api.nvim_open_win(buf, true, {
    relative = "editor", style = "minimal", border = "rounded",
    width = width, height = height,
    row = math.floor((vim.o.lines - height) / 2) - 1,
    col = math.floor((vim.o.columns - width) / 2),
  })
  vim.fn.jobstart({ exe }, {
    term = true,
    on_exit = function()
      if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
      if vim.api.nvim_buf_is_valid(buf) then vim.api.nvim_buf_delete(buf, { force = true }) end
      vim.cmd("silent! checktime")
      pcall(function() require("nvim-tree.api").tree.reload() end)
    end,
  })
  vim.cmd.startinsert()
end

return M
