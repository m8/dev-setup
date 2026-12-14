-- Inline PDF & image viewer inside Neovim using Kitty Graphics Protocol
-- Unicode Placeholders (U=1) + chunked direct PNG transfer (t=d, f=100).
-- Works both locally and over SSH inside terminals supporting Kitty Unicode
-- placeholders (Herdr / Ghostty / Kitty / WezTerm).

local M = {}

local PLACEHOLDER = vim.fn.nr2char(0x10EEEE)
local DIAC_CODES = {
  0x0305,0x030D,0x030E,0x0310,0x0312,0x033D,0x033E,0x033F,0x0346,0x034A,0x034B,0x034C,0x0350,0x0351,0x0352,0x0357,
  0x035B,0x0363,0x0364,0x0365,0x0366,0x0367,0x0368,0x0369,0x036A,0x036B,0x036C,0x036D,0x036E,0x036F,0x0483,0x0484,
  0x0485,0x0486,0x0487,0x0592,0x0593,0x0594,0x0595,0x0597,0x0598,0x0599,0x059C,0x059D,0x059E,0x059F,0x05A0,0x05A1,
  0x05A8,0x05A9,0x05AB,0x05AC,0x05AF,0x05C4,0x0610,0x0611,0x0612,0x0613,0x0614,0x0615,0x0616,0x0617,0x0657,0x0658,
  0x0659,0x065A,0x065B,0x065D,0x065E,0x06D6,0x06D7,0x06D8,0x06D9,0x06DA,0x06DB,0x06DC,0x06DF,0x06E0,0x06E1,0x06E2,
  0x06E4,0x06E7,0x06E8,0x06EB,0x06EC,0x0730,0x0732,0x0733,0x0735,0x0736,0x073A,0x073D,0x073F,0x0740,0x0741,0x0743,
  0x0745,0x0747,0x0749,0x074A,0x07EB,0x07EC,0x07ED,0x07EE,0x07EF,0x07F0,0x07F1,0x07F3,0x0816,0x0817,0x0818,0x0819,
  0x081B,0x081C,0x081D,0x081E,0x081F,0x0820,0x0821,0x0822,0x0823,0x0825,0x0826,0x0827,0x0829,0x082A,0x082B,0x082C,
  0x082D,0x0951,
}
local DIAC = {}
for i, cp in ipairs(DIAC_CODES) do
  DIAC[i - 1] = vim.fn.nr2char(cp)
end

local PATTERNS = {
  "*.pdf", "*.PDF",
  "*.png", "*.PNG",
  "*.jpg", "*.jpeg", "*.JPG", "*.JPEG",
  "*.webp", "*.WEBP",
  "*.gif", "*.GIF",
  "*.bmp", "*.BMP",
  "*.svg", "*.SVG",
  "*.eps", "*.EPS",
}

local NS = vim.api.nvim_create_namespace("media_view")
local next_id = 128
local states = {} -- buf -> state table
local tmp_root = nil

local function cache_dir()
  if not tmp_root then
    tmp_root = vim.fn.tempname()
    vim.fn.mkdir(tmp_root, "p")
    vim.api.nvim_create_autocmd("VimLeavePre", {
      once = true,
      callback = function()
        if tmp_root then pcall(vim.fn.delete, tmp_root, "rf") end
      end,
    })
  end
  return tmp_root
end

local function ui_send(seq)
  if #vim.api.nvim_list_uis() == 0 then return end
  if vim.env.TMUX then
    seq = "\27Ptmux;" .. seq:gsub("\27", "\27\27") .. "\27\\"
  end
  pcall(vim.api.nvim_ui_send, seq)
end

local function kitty_delete(id)
  if not id then return end
  ui_send(string.format("\27_Ga=d,d=I,i=%d,q=2\27\\", id))
end

local function kitty_transmit_png(id, png_bytes, cols, rows)
  local b64 = vim.base64.encode(png_bytes)
  local chunk_size = 4096
  local len = #b64
  local pos = 1
  local first = true
  while pos <= len do
    local chunk = b64:sub(pos, pos + chunk_size - 1)
    pos = pos + chunk_size
    local more = (pos <= len) and 1 or 0
    if first then
      ui_send(string.format(
        "\27_Ga=T,f=100,t=d,i=%d,U=1,c=%d,r=%d,q=2,m=%d;%s\27\\",
        id, cols, rows, more, chunk
      ))
      first = false
    else
      ui_send(string.format("\27_Gm=%d,q=2;%s\27\\", more, chunk))
    end
  end
end

local function read_file_bytes(path)
  local f = io.open(path, "rb")
  if not f then return nil end
  local data = f:read("*a")
  f:close()
  return data
end

local function png_size(bytes)
  if not bytes or #bytes < 24 then return nil, nil end
  if bytes:sub(1, 8) ~= "\137PNG\r\n\26\n" then return nil, nil end
  local function u32(s, i)
    local a, b, c, d = s:byte(i, i + 3)
    return ((a * 256 + b) * 256 + c) * 256 + d
  end
  return u32(bytes, 17), u32(bytes, 21)
end

local function file_stamp(path)
  local st = vim.uv.fs_stat(path)
  if not st then return "" end
  return string.format("%d_%d", st.mtime.sec, st.size)
end

local function set_buf_message(buf, header, msg, hl_group)
  if not vim.api.nvim_buf_is_valid(buf) then return end
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, { header, "", "  " .. msg })
  vim.bo[buf].modifiable = false
  vim.bo[buf].modified = false
  vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
  vim.api.nvim_buf_set_extmark(buf, NS, 0, 0, { end_col = #header, hl_group = "Title" })
  vim.api.nvim_buf_set_extmark(buf, NS, 2, 2, { end_col = 2 + #msg, hl_group = hl_group or "Comment" })
end

local function format_header(st)
  local name = vim.fn.fnamemodify(st.path, ":t")
  local zoom_pct = math.floor(st.zoom * 100 + 0.5)
  if st.kind == "pdf" then
    local pages = st.page_count and string.format("Page %d / %d", st.page, st.page_count) or "Loading…"
    return string.format(" %s   %s   %d%%   (j/k page · +/- zoom · g goto · r reload · q close)", name, pages, zoom_pct)
  else
    local dims = (st.img_w and st.img_h) and string.format("%d×%d", st.img_w, st.img_h) or ""
    return string.format(" %s   %s   %d%%   (+/- zoom · r reload · q close)", name, dims, zoom_pct)
  end
end

local function apply_win_opts(win)
  if not vim.api.nvim_win_is_valid(win) then return end
  vim.wo[win].number = false
  vim.wo[win].relativenumber = false
  vim.wo[win].signcolumn = "no"
  vim.wo[win].colorcolumn = ""
  vim.wo[win].wrap = false
  vim.wo[win].cursorline = false
end

local function restore_win_opts(win)
  if not vim.api.nvim_win_is_valid(win) then return end
  vim.wo[win].number = true
  vim.wo[win].signcolumn = "yes"
  vim.wo[win].colorcolumn = "80"
end

local function place_png(buf, st, png_bytes)
  if not vim.api.nvim_buf_is_valid(buf) then return end
  local w, h = png_size(png_bytes)
  if not w or not h or w == 0 or h == 0 then
    set_buf_message(buf, format_header(st), "Rendered file is not a valid PNG", "ErrorMsg")
    return
  end
  st.img_w, st.img_h = w, h
  st.last_png = png_bytes

  local win = vim.fn.bufwinid(buf)
  local win_cols = (win ~= -1 and vim.api.nvim_win_get_width(win)) or vim.o.columns
  local win_rows = (win ~= -1 and vim.api.nvim_win_get_height(win)) or (vim.o.lines - 2)
  local avail_c = math.max(10, win_cols - 2)
  local avail_r = math.max(5, win_rows - 3)

  -- Typical monospace terminal cell height/width ratio is ~2.05.
  local cell_aspect = 2.05
  local img_aspect = w / h
  local base_cols, base_rows
  local want_cols = math.floor(avail_r * img_aspect * cell_aspect + 0.5)
  if want_cols <= avail_c then
    base_cols = math.max(1, want_cols)
    base_rows = avail_r
  else
    base_cols = avail_c
    base_rows = math.max(1, math.floor(avail_c / (img_aspect * cell_aspect) + 0.5))
  end

  local max_rows = #DIAC_CODES
  local cols = math.max(1, math.min(max_rows, math.floor(base_cols * st.zoom + 0.5)))
  local rows = math.max(1, math.min(max_rows, math.floor(base_rows * st.zoom + 0.5)))

  if st.img_id then
    kitty_delete(st.img_id)
  end
  next_id = next_id + 1
  if next_id >= 0xFFFF00 then next_id = 128 end
  local id = next_id
  st.img_id = id
  st.last_win_w = win_cols
  st.last_win_h = win_rows

  kitty_transmit_png(id, png_bytes, cols, rows)

  local hl = "MediaViewImg" .. id
  vim.api.nvim_set_hl(0, hl, { fg = string.format("#%06x", id) })

  local left_pad = math.max(0, math.floor((win_cols - cols) / 2))
  local pad_str = string.rep(" ", left_pad)
  local tail = string.rep(PLACEHOLDER, math.max(0, cols - 1))
  local header = format_header(st)

  local lines = { header, "" }
  for r = 0, rows - 1 do
    lines[#lines + 1] = pad_str .. PLACEHOLDER .. DIAC[r] .. DIAC[0] .. tail
  end

  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].modified = false

  vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
  vim.api.nvim_buf_set_extmark(buf, NS, 0, 0, { end_col = #header, hl_group = "Title" })
  for r = 0, rows - 1 do
    local line = lines[r + 3]
    vim.api.nvim_buf_set_extmark(buf, NS, r + 2, left_pad, {
      end_col = #line,
      hl_group = hl,
    })
  end

  if win ~= -1 and vim.api.nvim_win_is_valid(win) then
    apply_win_opts(win)
    pcall(vim.api.nvim_win_set_cursor, win, { 1, 0 })
  end
end

local function convert_to_png(st, out_png, cb)
  local ext = st.ext
  if ext == "png" then
    cb(true, st.path)
    return
  end

  if ext == "pdf" then
    if vim.fn.executable("pdftoppm") == 0 then
      cb(false, "pdftoppm is not installed (install poppler-utils)")
      return
    end
    local prefix = out_png:gsub("%.png$", "")
    local dpi = st.zoom > 1.25 and "200" or "150"
    vim.system({
      "pdftoppm", "-png", "-r", dpi,
      "-f", tostring(st.page), "-l", tostring(st.page),
      "-singlefile", st.path, prefix,
    }, { text = true }, function(res)
      vim.schedule(function()
        if res.code == 0 and vim.uv.fs_stat(out_png) then
          cb(true, out_png)
        else
          cb(false, vim.trim((res.stderr or "") .. " " .. (res.stdout or "")) ~= "" and vim.trim(res.stderr or res.stdout) or "pdftoppm failed")
        end
      end)
    end)
    return
  end

  if ext == "eps" then
    if vim.fn.executable("gs") == 0 then
      cb(false, "Ghostscript (gs) is not installed")
      return
    end
    vim.system({
      "gs", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dEPSCrop",
      "-sDEVICE=png16m", "-r150", "-sOutputFile=" .. out_png, st.path,
    }, { text = true }, function(res)
      vim.schedule(function()
        if res.code == 0 and vim.uv.fs_stat(out_png) then
          cb(true, out_png)
        else
          cb(false, "gs failed to render EPS")
        end
      end)
    end)
    return
  end

  -- Other image formats (jpg, webp, gif, bmp, svg): try magick, convert, rsvg-convert, ffmpeg, python PIL.
  local cmd
  if ext == "svg" and vim.fn.executable("rsvg-convert") == 1 then
    cmd = { "rsvg-convert", "-o", out_png, st.path }
  elseif vim.fn.executable("magick") == 1 then
    cmd = { "magick", st.path .. "[0]", out_png }
  elseif vim.fn.executable("convert") == 1 then
    cmd = { "convert", st.path .. "[0]", out_png }
  elseif vim.fn.executable("ffmpeg") == 1 then
    cmd = { "ffmpeg", "-y", "-loglevel", "error", "-i", st.path, "-frames:v", "1", out_png }
  elseif vim.fn.executable("python3") == 1 then
    cmd = { "python3", "-c", "import sys; from PIL import Image; Image.open(sys.argv[1]).save(sys.argv[2], 'PNG')", st.path, out_png }
  else
    cb(false, "No image converter found for ." .. ext .. " (install imagemagick or python3-pil)")
    return
  end

  vim.system(cmd, { text = true }, function(res)
    vim.schedule(function()
      if res.code == 0 and vim.uv.fs_stat(out_png) then
        cb(true, out_png)
      else
        local msg = vim.trim((res.stderr or "") .. " " .. (res.stdout or ""))
        if msg:find("No module named 'PIL'") then
          msg = "Viewing ." .. ext .. " on this host needs imagemagick or python3-pil (PNG/PDF/EPS work without it)"
        end
        cb(false, msg ~= "" and msg or ("Failed to convert ." .. ext))
      end
    end)
  end)
end

local function render_buf(buf, force)
  local st = states[buf]
  if not st or not vim.api.nvim_buf_is_valid(buf) then return end

  local stamp = file_stamp(st.path)
  if stamp == "" then
    set_buf_message(buf, format_header(st), "File not found: " .. st.path, "ErrorMsg")
    return
  end
  st.stamp = stamp

  local token = (st.token or 0) + 1
  st.token = token

  local function render_current()
    local dpi_tag = (st.kind == "pdf" and st.zoom > 1.25) and "hi" or "lo"
    local key = string.format("%s_%d_%s_%s", vim.fn.sha256(st.path):sub(1, 12), st.page, dpi_tag, stamp)
    local out_png = cache_dir() .. "/" .. key .. ".png"

    if not force and st.ext ~= "png" and vim.uv.fs_stat(out_png) then
      local bytes = read_file_bytes(out_png)
      if bytes then
        place_png(buf, st, bytes)
        return
      end
    end

    if not st.last_png then
      set_buf_message(buf, format_header(st), "Rendering…")
    end

    convert_to_png(st, out_png, function(ok, res)
      if not vim.api.nvim_buf_is_valid(buf) or states[buf] ~= st or st.token ~= token then return end
      if not ok then
        set_buf_message(buf, format_header(st), res, "ErrorMsg")
        return
      end
      local bytes = read_file_bytes(res)
      if not bytes then
        set_buf_message(buf, format_header(st), "Could not read rendered PNG", "ErrorMsg")
        return
      end
      place_png(buf, st, bytes)
    end)
  end

  if st.kind == "pdf" and (force or not st.page_count or st.page_stamp ~= stamp) then
    if vim.fn.executable("pdfinfo") == 1 then
      vim.system({ "pdfinfo", st.path }, { text = true }, function(res)
        vim.schedule(function()
          if not vim.api.nvim_buf_is_valid(buf) or states[buf] ~= st or st.token ~= token then return end
          local count = tonumber((res.stdout or ""):match("Pages:%s+(%d+)"))
          st.page_count = count or 1
          st.page_stamp = stamp
          st.page = math.max(1, math.min(st.page, st.page_count))
          render_current()
        end)
      end)
      return
    else
      st.page_count = 1
      st.page_stamp = stamp
    end
  end

  render_current()
end

local function step_page(buf, delta)
  local st = states[buf]
  if not st or st.kind ~= "pdf" then return end
  local max_p = st.page_count or 1
  local target = math.max(1, math.min(max_p, st.page + delta))
  if target == st.page then return end
  st.page = target
  render_buf(buf, false)
end

local function set_zoom(buf, next_zoom)
  local st = states[buf]
  if not st then return end
  local z = math.max(0.5, math.min(3.0, next_zoom))
  if math.abs(z - st.zoom) < 0.01 then return end
  local crossed_dpi = (st.kind == "pdf") and ((st.zoom > 1.25) ~= (z > 1.25))
  st.zoom = z
  if st.last_png and not crossed_dpi then
    place_png(buf, st, st.last_png)
  else
    render_buf(buf, false)
  end
end

local function attach_buffer(buf, path)
  local ext = vim.fn.fnamemodify(path, ":e"):lower()
  local kind = (ext == "pdf") and "pdf" or "image"

  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].swapfile = false
  vim.bo[buf].buflisted = true
  vim.bo[buf].filetype = "mediaview"
  vim.bo[buf].modifiable = false

  local st = states[buf]
  if not st or st.path ~= path then
    if st and st.img_id then kitty_delete(st.img_id) end
    st = { path = path, ext = ext, kind = kind, page = 1, page_count = nil, zoom = 1.0 }
    states[buf] = st
  end

  local win = vim.fn.bufwinid(buf)
  if win ~= -1 then apply_win_opts(win) end

  local o = { buffer = buf, silent = true, nowait = true }
  local function map(lhs, fn, desc)
    vim.keymap.set("n", lhs, fn, vim.tbl_extend("force", o, { desc = desc }))
  end

  if kind == "pdf" then
    map("j", function()
      if st.zoom > 1.01 then vim.cmd("normal! j") else step_page(buf, 1) end
    end, "Next page (or scroll when zoomed)")
    map("k", function()
      if st.zoom > 1.01 then vim.cmd("normal! k") else step_page(buf, -1) end
    end, "Previous page (or scroll when zoomed)")
    map("n", function() step_page(buf, 1) end, "Next page")
    map("p", function() step_page(buf, -1) end, "Previous page")
    map("<Right>", function() step_page(buf, 1) end, "Next page")
    map("<Left>", function() step_page(buf, -1) end, "Previous page")
    map("<PageDown>", function() step_page(buf, 1) end, "Next page")
    map("<PageUp>", function() step_page(buf, -1) end, "Previous page")
    map("gg", function() st.page = 1; render_buf(buf, false) end, "First page")
    map("G", function() if st.page_count then st.page = st.page_count; render_buf(buf, false) end end, "Last page")
    map("g", function()
      vim.ui.input({ prompt = string.format("Go to page (1-%d): ", st.page_count or 1) }, function(val)
        local n = tonumber(val)
        if n then
          st.page = math.max(1, math.min(st.page_count or n, math.floor(n)))
          render_buf(buf, false)
        end
      end)
    end, "Go to page")
  end

  map("+", function() set_zoom(buf, st.zoom + 0.25) end, "Zoom in")
  map("=", function() set_zoom(buf, st.zoom + 0.25) end, "Zoom in")
  map("-", function() set_zoom(buf, st.zoom - 0.25) end, "Zoom out")
  map("0", function() set_zoom(buf, 1.0) end, "Reset zoom")
  map("r", function() render_buf(buf, true) end, "Reload")
  map("q", "<cmd>CloseTab<cr>", "Close tab")
  map("o", function()
    if vim.fn.executable("xdg-open") == 1 then
      vim.system({ "xdg-open", st.path })
    else
      vim.notify("xdg-open is not available on this host", vim.log.levels.WARN)
    end
  end, "Open externally")

  local grp = vim.api.nvim_create_augroup("MediaViewBuf_" .. buf, { clear = true })
  vim.api.nvim_create_autocmd("BufWinEnter", {
    group = grp,
    buffer = buf,
    callback = function()
      local w = vim.api.nvim_get_current_win()
      apply_win_opts(w)
      if st.stamp ~= file_stamp(st.path) then
        render_buf(buf, true)
      elseif st.last_png and (st.last_win_w ~= vim.api.nvim_win_get_width(w) or st.last_win_h ~= vim.api.nvim_win_get_height(w)) then
        place_png(buf, st, st.last_png)
      end
    end,
  })
  vim.api.nvim_create_autocmd("BufWinLeave", {
    group = grp,
    buffer = buf,
    callback = function()
      local w = vim.api.nvim_get_current_win()
      vim.schedule(function()
        if not vim.api.nvim_win_is_valid(w) then return end
        local b = vim.api.nvim_win_get_buf(w)
        local ft = vim.bo[b].filetype
        if ft ~= "mediaview" and ft ~= "dashboard" and ft ~= "NvimTree" then
          restore_win_opts(w)
        end
      end)
    end,
  })
  vim.api.nvim_create_autocmd({ "FocusGained", "CursorHold" }, {
    group = grp,
    buffer = buf,
    callback = function()
      if st.stamp and st.stamp ~= file_stamp(st.path) then
        render_buf(buf, true)
      end
    end,
  })
  vim.api.nvim_create_autocmd({ "WinResized", "VimResized" }, {
    group = grp,
    callback = function()
      if not vim.api.nvim_buf_is_valid(buf) or not st.last_png then return end
      local w = vim.fn.bufwinid(buf)
      if w ~= -1 and (st.last_win_w ~= vim.api.nvim_win_get_width(w) or st.last_win_h ~= vim.api.nvim_win_get_height(w)) then
        place_png(buf, st, st.last_png)
      end
    end,
  })
  vim.api.nvim_create_autocmd({ "BufWipeout", "BufUnload" }, {
    group = grp,
    buffer = buf,
    once = true,
    callback = function()
      pcall(vim.api.nvim_del_augroup_by_id, grp)
      if st.img_id then kitty_delete(st.img_id) end
      states[buf] = nil
    end,
  })

  render_buf(buf, false)
end

function M.setup()
  local grp = vim.api.nvim_create_augroup("MediaView", { clear = true })
  vim.api.nvim_create_autocmd("BufReadCmd", {
    group = grp,
    pattern = PATTERNS,
    callback = function(ev)
      local path = vim.fn.fnamemodify(ev.match, ":p")
      attach_buffer(ev.buf, path)
    end,
  })
end

return M
