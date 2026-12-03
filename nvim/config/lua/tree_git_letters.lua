-- Git letters at the right edge of the file tree, like VS Code:
-- a file shows one letter (M changed, U new, A added, D deleted, R renamed, ! conflict),
-- a folder with changes inside shows one dot. nvim-tree's own git icons would show
-- one letter per kind of change on folders (S M R U), which is noisy.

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
}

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

function GitLetters:icons(node)
  local status = node.git_status
  if not status then return nil end
  if node.type == "directory" then -- also a git submodule, which git reports like a file
    for _, list in pairs(status.dir or {}) do
      for _, xy in ipairs(list) do
        if xy ~= "!!" then return { letter.dot } end
      end
    end
    if status.file and status.file ~= "!!" then return { letter.dot } end
    return nil
  end
  if status.file then
    local l = file_letter(status.file)
    return l and { l } or nil
  end
end

return GitLetters
