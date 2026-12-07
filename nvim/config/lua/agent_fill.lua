-- Inline AI fill & edit for Neovim (Space a / Space A), zero external plugins.
-- Works in three ways:
--   1. Normal mode Space a on an `agent: <prompt>` line (or `% agent:`, `# agent:`, `// agent:`):
--      runs immediately and replaces that marker line in-place.
--   2. Normal mode Space a on any other line: asks for a prompt and inserts the result
--      (replacing the line if it is blank, else inserting below it).
--   3. Visual mode Space a on a selection: asks for an edit prompt and rewrites the selection.
--   4. Normal mode Space A (:AgentFillAll): fills every `agent: ...` marker in the buffer.
-- Uses `claude -p` (or falls back to `codex exec`). Fully async and undoable with `u`.

local M = {}
local ns = vim.api.nvim_create_namespace("agent_fill")

local function find_exe(name)
  local p = vim.fn.exepath(name)
  if p ~= "" then return p end
  local fallback = vim.fn.expand("~/.local/bin/" .. name)
  if vim.fn.executable(fallback) == 1 then return fallback end
  return nil
end

local function build_cmd()
  local claude = find_exe("claude")
  if claude then
    local cmd = { claude, "-p", "--no-session-persistence", "--tools", "" }
    if vim.g.agent_fill_model and vim.g.agent_fill_model ~= "" then
      vim.list_extend(cmd, { "--model", vim.g.agent_fill_model })
    end
    return cmd
  end
  local codex = find_exe("codex")
  if codex then
    return { codex, "exec", "--skip-git-repo-check", "-" }
  end
  return nil
end

-- Extract the prompt from `agent: ...`, `# agent: ...`, `% agent: ...`, `// agent: ...`, `-- agent: ...`
local function parse_marker(line)
  local indent, prompt = line:match("^(%s*)[%#%-%/%*;%%]*%s*agent:%s*(.+)$")
  if prompt and vim.trim(prompt) ~= "" then
    return indent, vim.trim(prompt)
  end
  return nil
end

local function build_prompt(buf, srow, erow, mode, instruction, selected_lines)
  local total = vim.api.nvim_buf_line_count(buf)
  local before = vim.api.nvim_buf_get_lines(buf, math.max(0, srow - 60), srow, false)
  local after = vim.api.nvim_buf_get_lines(buf, erow, math.min(total, erow + 40), false)
  local fname = vim.api.nvim_buf_get_name(buf)
  if fname == "" then fname = "(unnamed buffer)" else fname = vim.fn.fnamemodify(fname, ":~:.") end
  local ft = vim.bo[buf].filetype ~= "" and vim.bo[buf].filetype or "text"

  local parts = {
    "You are an inline text/code generator inside Neovim.",
    "Return ONLY the exact text to insert into the file — no explanations, no preamble, no surrounding markdown code fences unless the file itself is markdown and the instruction asks for a code block.",
    "Match the surrounding file's language, style, LaTeX macros, and indentation.",
    "",
    ("File: %s (filetype: %s)"):format(fname, ft),
    "",
    "<before>",
    table.concat(before, "\n"),
    "</before>",
  }
  if mode == "replace_selection" then
    vim.list_extend(parts, {
      "",
      "<selection_to_replace>",
      table.concat(selected_lines, "\n"),
      "</selection_to_replace>",
    })
  end
  vim.list_extend(parts, {
    "",
    "<after>",
    table.concat(after, "\n"),
    "</after>",
    "",
    "Instruction: " .. instruction,
  })
  return table.concat(parts, "\n")
end

-- Strip a single outer ```...``` wrapper if the model added one on a non-markdown file.
local function clean_output(out, ft)
  out = out:gsub("\r\n", "\n"):gsub("^%s*\n", ""):gsub("\n%s*$", "")
  if ft ~= "markdown" then
    local inner = out:match("^```[%w_%-]*\n(.-)\n```$")
    if inner then out = inner end
  end
  return vim.split(out, "\n", { plain = true })
end

-- srow, erow: 0-based [srow, erow) range to replace (erow == srow inserts before srow).
local function run_fill(buf, srow, erow, mode, instruction, selected_lines)
  if not vim.bo[buf].modifiable then
    vim.notify("Buffer is read-only", vim.log.levels.WARN)
    return
  end
  local cmd = build_cmd()
  if not cmd then
    vim.notify("No CLI agent found (install claude or codex)", vim.log.levels.ERROR)
    return
  end

  local anchor_row = math.max(0, math.min(srow, vim.api.nvim_buf_line_count(buf) - 1))
  local end_row = math.max(0, math.min(math.max(srow, erow - 1), vim.api.nvim_buf_line_count(buf) - 1))
  local start_mark = vim.api.nvim_buf_set_extmark(buf, ns, anchor_row, 0, {
    virt_text = { { "  ⟳ agent…", "Comment" } },
    virt_text_pos = "eol",
    right_gravity = false,
  })
  local end_mark = vim.api.nvim_buf_set_extmark(buf, ns, end_row, 0, { right_gravity = true })

  local prompt = build_prompt(buf, srow, erow, mode, instruction, selected_lines)
  local ft = vim.bo[buf].filetype

  vim.system(cmd, { stdin = prompt, text = true, timeout = 120000 }, function(res)
    vim.schedule(function()
      if not vim.api.nvim_buf_is_valid(buf) then return end
      local spos = vim.api.nvim_buf_get_extmark_by_id(buf, ns, start_mark, {})
      local epos = vim.api.nvim_buf_get_extmark_by_id(buf, ns, end_mark, {})
      vim.api.nvim_buf_del_extmark(buf, ns, start_mark)
      vim.api.nvim_buf_del_extmark(buf, ns, end_mark)

      if res.code ~= 0 then
        local msg = vim.trim((res.stderr or "") ~= "" and res.stderr or (res.stdout or "agent failed"))
        vim.notify("Agent error: " .. msg:match("[^\n]+$"), vim.log.levels.ERROR)
        return
      end

      local text = vim.trim(res.stdout or "")
      if text == "" then
        vim.notify("Agent returned empty output", vim.log.levels.WARN)
        return
      end

      local replacement = clean_output(res.stdout, ft)
      local r0 = spos[1] or srow
      local r1 = (mode == "insert_below") and (r0 + 1) or ((epos[1] or end_row) + 1)
      if mode == "insert_below" then
        vim.api.nvim_buf_set_lines(buf, r1, r1, false, replacement)
      else
        vim.api.nvim_buf_set_lines(buf, r0, r1, false, replacement)
      end
    end)
  end)
end

function M.inline()
  local buf = vim.api.nvim_get_current_buf()
  local row = vim.api.nvim_win_get_cursor(0)[1] - 1
  local line = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1] or ""

  local _, marker = parse_marker(line)
  if marker then
    run_fill(buf, row, row + 1, "replace_marker", marker, { line })
    return
  end

  local blank = vim.trim(line) == ""
  local prompt_label = blank and "Agent (fill here): " or "Agent (insert below): "
  vim.ui.input({ prompt = prompt_label }, function(input)
    if not input or vim.trim(input) == "" then return end
    if blank then
      run_fill(buf, row, row + 1, "replace_blank", vim.trim(input), {})
    else
      run_fill(buf, row, row + 1, "insert_below", vim.trim(input), {})
    end
  end)
end

function M.visual()
  local buf = vim.api.nvim_get_current_buf()
  -- Exit visual mode first so '< and '> marks are up to date
  local esc = vim.api.nvim_replace_termcodes("<Esc>", true, false, true)
  vim.api.nvim_feedkeys(esc, "nx", false)
  local srow = vim.fn.line("'<") - 1
  local erow = vim.fn.line("'>")
  if srow < 0 or erow <= srow then return end
  local selected = vim.api.nvim_buf_get_lines(buf, srow, erow, false)

  vim.ui.input({ prompt = ("Agent (edit %d line%s): "):format(erow - srow, erow - srow == 1 and "" or "s") }, function(input)
    if not input or vim.trim(input) == "" then return end
    run_fill(buf, srow, erow, "replace_selection", vim.trim(input), selected)
  end)
end

function M.fill_all()
  local buf = vim.api.nvim_get_current_buf()
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  local count = 0
  for i, line in ipairs(lines) do
    local _, marker = parse_marker(line)
    if marker then
      count = count + 1
      run_fill(buf, i - 1, i, "replace_marker", marker, { line })
    end
  end
  if count == 0 then
    vim.notify("No `agent: ...` markers found in this buffer", vim.log.levels.INFO)
  else
    vim.notify(("Filling %d agent marker%s…"):format(count, count == 1 and "" or "s"), vim.log.levels.INFO)
  end
end

return M
