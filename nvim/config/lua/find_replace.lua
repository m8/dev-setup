local M = {}

-- Use Neovim's confirmation and undo on the live buffer, including unnamed files.
function M.in_buffer()
  local buf = vim.api.nvim_get_current_buf()
  if not vim.bo[buf].modifiable then
    vim.notify("This buffer is read-only", vim.log.levels.INFO)
    return
  end
  vim.ui.input({ prompt = "Find literal text: " }, function(find)
    if not find or find == "" then return end
    local pattern = [[\C\V]] .. vim.fn.escape(find, [[\/]])
    vim.ui.input({ prompt = "Replace with (empty deletes): " }, function(replacement)
      if replacement == nil then return end
      if vim.api.nvim_get_current_buf() ~= buf then return end
      local escaped = vim.fn.escape(replacement, [[\/&~]])
      local flags = vim.o.gdefault and "c" or "gc"
      local ok, err = pcall(vim.cmd, "keeppatterns %s/" .. pattern .. "/" .. escaped .. "/" .. flags)
      if not ok then
        if err:find("E486:", 1, true) then
          vim.notify("No matches for " .. find)
        else
          vim.notify(err, vim.log.levels.ERROR)
        end
      end
    end)
  end)
end

return M
