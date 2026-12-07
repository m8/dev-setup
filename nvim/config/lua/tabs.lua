-- Tab bar with one tab per open file, like VS Code.
-- Click a tab to show it; click its × (or middle-click the tab) to close it.
-- A tab with unsaved changes shows ● instead of ×. A preview tab from the file tree is in italics.

local M = {}

local function is_editor_win(w)
  local b = vim.api.nvim_win_get_buf(w)
  return vim.api.nvim_win_get_config(w).relative == "" and vim.bo[b].buflisted
end

-- The window that tab clicks act on: this one if it shows a file, else the last one that did.
local function editor_win()
  local cur = vim.api.nvim_get_current_win()
  if is_editor_win(cur) then return cur end
  local prev = vim.fn.win_getid(vim.fn.winnr("#"))
  if prev ~= 0 and is_editor_win(prev) then return prev end
  for _, w in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if is_editor_win(w) then return w end
  end
end

local function listed()
  local r = {}
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    if vim.bo[b].buflisted then r[#r + 1] = b end
  end
  return r
end

-- File names; the parent folder is added when two tabs have the same name.
local function labels(bufs)
  local names, count = {}, {}
  for _, b in ipairs(bufs) do
    local path = vim.api.nvim_buf_get_name(b)
    names[b] = path == "" and "[No Name]" or vim.fn.fnamemodify(path, ":t")
    count[names[b]] = (count[names[b]] or 0) + 1
  end
  for _, b in ipairs(bufs) do
    local path = vim.api.nvim_buf_get_name(b)
    if count[names[b]] > 1 and path ~= "" then
      names[b] = vim.fn.fnamemodify(path, ":h:t") .. "/" .. names[b]
    end
  end
  return names
end

-- Icon in its file-type color, on the background of the tab.
local icon_groups = {}
local function icon_hl(src, kind)
  local name = "Tabs" .. src .. kind
  if not icon_groups[name] then
    local fg = vim.api.nvim_get_hl(0, { name = src, link = false }).fg
    local bg = vim.api.nvim_get_hl(0, { name = "Tabs" .. kind, link = false }).bg
    vim.api.nvim_set_hl(0, name, { fg = fg, bg = bg })
    icon_groups[name] = true
  end
  return name
end
vim.api.nvim_create_autocmd("ColorScheme", { callback = function() icon_groups = {} end })

function M.close(buf)
  if not vim.api.nvim_buf_is_valid(buf) then return end
  local ok, bufremove = pcall(require, "mini.bufremove")
  if ok then bufremove.delete(buf) else vim.cmd("confirm bdelete " .. buf) end
  vim.cmd.redrawtabline()
end

-- Mouse handlers, called by the tab line with (buffer, clicks, button, modifiers).
function _G.Tabs_click(buf, _, button)
  if button == "m" then return M.close(buf) end
  local w = editor_win()
  if w and vim.api.nvim_buf_is_valid(buf) then
    vim.api.nvim_set_current_win(w)
    vim.api.nvim_win_set_buf(w, buf)
  end
end
function _G.Tabs_close(buf) M.close(buf) end

function M.render()
  local bufs = listed()
  if #bufs == 0 then return "%#TabsFill#" end
  local names = labels(bufs)
  local w = editor_win()
  local shown = w and vim.api.nvim_win_get_buf(w)
  local preview = package.loaded["preview_tabs"]
  local tabs, cur = {}, 1
  for i, b in ipairs(bufs) do
    local kind = b == shown and "Current" or "Hidden"
    if b == shown then cur = i end
    local text_hl = "Tabs" .. kind
    if vim.bo[b].modified then
      text_hl = "TabsModified" .. kind
    elseif preview and preview.is_preview(b) then
      text_hl = "TabsPreview" .. kind
    end
    local icon, ihl = "", text_hl
    local ok, devicons = pcall(require, "nvim-web-devicons")
    if ok then
      local ic, src = devicons.get_icon(names[b], vim.fn.fnamemodify(names[b], ":e"), { default = true })
      if ic and src then icon, ihl = ic .. "  ", icon_hl(src, kind) end
    elseif _G.MiniIcons then
      local ic, src = MiniIcons.get("file", names[b])
      icon, ihl = ic .. "  ", icon_hl(src, kind)
    end
    local name = names[b]:gsub("%%", "%%%%")
    local mark = vim.bo[b].modified and "●" or "×"
    local s = ("%%%d@v:lua.Tabs_click@%%#Tabs%s#   %%#%s#%s%%#%s#%s  %%X%%%d@v:lua.Tabs_close@%%#TabsClose%s#%s%%X%%#Tabs%s#  ")
      :format(b, kind, ihl, icon, text_hl, name, b, kind, mark, kind)
    tabs[i] = { str = s, width = vim.fn.strdisplaywidth("   " .. icon .. names[b] .. "  " .. mark .. "  ") }
  end
  -- Too many tabs for the screen: start late enough that the current tab is visible.
  local first, total = 1, 0
  for i = 1, cur do total = total + tabs[i].width end
  while total > vim.o.columns - 2 and first < cur do
    total = total - tabs[first].width
    first = first + 1
  end
  local out = { first > 1 and "%#TabsHidden#<" or "" }
  local used = first > 1 and 1 or 0
  for i = first, #tabs do
    if used + tabs[i].width > vim.o.columns and i > cur then
      out[#out + 1] = "%#TabsHidden#>"
      break
    end
    out[#out + 1] = tabs[i].str
    used = used + tabs[i].width
  end
  return table.concat(out) .. "%#TabsFill#"
end

function M.setup()
  vim.o.showtabline = 2
  vim.o.tabline = "%!v:lua.require'tabs'.render()"
end

return M
