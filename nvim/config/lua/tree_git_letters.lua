-- Git letters and submodule badges at the right edge of the file tree, like VS Code:
-- a file shows one letter (M changed, U new, A added, D deleted, R renamed, ! conflict);
-- a folder with changes inside shows one dot;
-- a submodule / nested repo (folder with .git or .jj) shows a purple branch badge ().

local Decorator = require("nvim-tree.api").Decorator
local GitLetters = Decorator:extend()

local letter = {
  U = { str = "U", hl = { "TreeGitNew" } },
  A = { str = "A", hl = { "TreeGitNew" } },
  R = { str = "R", hl = { "TreeGitNew" } },
  M = { str = "M", hl = { "TreeGitModified" } },
  D = { str = "D", hl = { "TreeGitDeleted" } },
  C = { str = "!", hl = { "TreeGitDeleted" } },
  dot = { str = "•", hl = { "TreeGitModified" } },
  sub = { str = "", hl = { "TreeSubmodule" } },
}

local repo_cache = {}
local function is_nested_repo(node)
  if node.type ~= "directory" or not node.parent or not node.absolute_path then return false end
  local path = node.absolute_path
  local cached = repo_cache[path]
  if cached ~= nil then return cached end
  local ok = (vim.uv.fs_stat(path .. "/.git") ~= nil) or (vim.uv.fs_stat(path .. "/.jj") ~= nil)
  repo_cache[path] = ok
  return ok
end

function GitLetters:new()
  self.enabled = true
  self.highlight_range = "none" -- the names are colored by nvim-tree (highlight_git)
  self.icon_placement = "right_align"
end

-- git status "XY" of a file -> one letter
local function file_letter(xy)
  if xy == "??" then return letter.U end
  if xy == "!!" then return nil end -- ignored
  if xy:find("U") or xy == "AA" or xy == "DD" then return letter.C end
  if xy:find("D") then return letter.D end
  if xy:find("R") then return letter.R end
  if xy:find("A") then return letter.A end
  if xy:find("M") or xy:find("T") then return letter.M end
end

local function dir_is_dirty(status)
  if not status then return false end
  for _, list in pairs(status.dir or {}) do
    for _, xy in ipairs(list) do
      if xy ~= "!!" then return true end
    end
  end
  return status.file ~= nil and status.file ~= "!!"
end

function GitLetters:icons(node)
  local status = node.git_status
  if node.type == "directory" then
    local out = {}
    if is_nested_repo(node) then
      table.insert(out, letter.sub)
    end
    if dir_is_dirty(status) then
      table.insert(out, letter.dot)
    end
    return #out > 0 and out or nil
  end
  if status and status.file then
    local l = file_letter(status.file)
    return l and { l } or nil
  end
end

return GitLetters
