-- Turns the Markdown the bots write into lines that fit a width. Pure, so it runs outside Rex too.
-- A line is a list of pieces { text, bold, dim, code, link }, which the block draws in its styles.
local M = {}

local CLOSING, OPENING = {}, {}
for c in ("、。，．・：；？！）」』】〕］｝ー…"):gmatch("[%z\1-\127\194-\244][\128-\191]*") do
  CLOSING[c] = true
end
for c in ("（「『【〔［｛"):gmatch("[%z\1-\127\194-\244][\128-\191]*") do
  OPENING[c] = true
end

local function with(style, extra)
  local out = {}
  for k, v in pairs(style) do
    out[k] = v
  end
  for k, v in pairs(extra) do
    out[k] = v
  end
  return out
end

local function piece(text, style)
  return with(style, { text = text })
end

-- The first marker from `from` on that has its end: where it starts and ends, what it holds, and its style.
local function next_marker(text, from)
  local best
  local function offer(s, e, inner, style, nested)
    if s and (not best or s < best.s) then best = { s = s, e = e, inner = inner, style = style, nested = nested } end
  end
  local s, e, inner = text:find("`([^`]+)`", from)
  offer(s, e, inner, { code = true })
  s, e, inner = text:find("%*%*(.-[^%s])%*%*", from)
  offer(s, e, inner, { bold = true }, true)
  local url
  s, e, inner, url = text:find("%[([^%[%]]+)%]%((https?://[^%s()]+)%)", from)
  offer(s, e, inner, { link = url }, true)
  s, e = text:find("https?://[%w%-%._~:/%?#@!%$&'%*%+,;=%%]+", from)
  if s then
    e = s + #text:sub(s, e):gsub("[%.,;:!%?'%*]+$", "") - 1
    offer(s, e, text:sub(s, e), { link = text:sub(s, e) })
  end
  return best
end

function M.inline(text, style)
  style = style or {}
  local out, from = {}, 1
  while from <= #text do
    local m = next_marker(text, from)
    if not m then break end
    if m.s > from then out[#out + 1] = piece(text:sub(from, m.s - 1), style) end
    local inner_style = with(style, m.style)
    if m.nested then
      for _, p in ipairs(M.inline(m.inner, inner_style)) do
        -- A link keeps its own target when its label looks like another address
        if m.style.link then p.link = m.style.link end
        out[#out + 1] = p
      end
    else
      out[#out + 1] = piece(m.inner, inner_style)
    end
    from = m.e + 1
  end
  if from <= #text then out[#out + 1] = piece(text:sub(from), style) end
  return out
end

local function append(line, text, style)
  local last = line[#line]
  if last and last.style == style then
    last.text = last.text .. text
  else
    line[#line + 1] = with(style, { text = text, style = style })
  end
end

-- What must stay on one line: a word, or one wide character with the punctuation around it.
local function units(pieces, width)
  local out, open = {}, false
  for _, p in ipairs(pieces) do
    for c in p.text:gmatch("[%z\1-\127\194-\244][\128-\191]*") do
      local w = width(c)
      local kind = c == " " and "space" or OPENING[c] and "open" or #c == 1 and "word" or "wide"
      local last = out[#out]
      local joins = last
        and last.kind ~= "space"
        and kind ~= "space"
        and (w == 0 or CLOSING[c] or open or kind == "word" and last.kind == "word")
      if joins then
        last.w, last.kind = last.w + w, kind == "open" and last.kind or kind
      else
        last = { kind = kind, w = w, chars = {} }
        out[#out + 1] = last
      end
      last.chars[#last.chars + 1] = { c, p, w }
      open = kind == "open"
    end
  end
  return out
end

-- Wraps pieces to a width. `first` starts the first line and `rest` the others.
local function wrap(pieces, limit, width, first, rest)
  local lines, line, used, empty
  local function start(prefix)
    line, used, empty = {}, 0, true
    lines[#lines + 1] = line
    if prefix and prefix.text ~= "" then
      append(line, prefix.text, prefix)
      used = width(prefix.text)
    end
  end
  lines = {}
  start(first)
  local function put(u)
    for _, c in ipairs(u.chars) do
      -- Only a unit wider than a whole line is cut
      if not empty and used + c[3] > limit then start(rest) end
      append(line, c[1], c[2])
      used, empty = used + c[3], false
    end
  end
  -- Spaces are drawn once what follows them fits, so that a line does not end in them
  local spaces, held = {}, 0
  for _, u in ipairs(units(pieces, width)) do
    if u.kind == "space" then
      spaces[#spaces + 1], held = u, held + u.w
    else
      if not empty and used + held + u.w > limit then
        start(rest)
      else
        for _, s in ipairs(spaces) do
          put(s)
        end
      end
      spaces, held = {}, 0
      put(u)
    end
  end
  for _, l in ipairs(lines) do
    for _, p in ipairs(l) do
      p.style = nil
    end
  end
  return lines
end

local function cells(row)
  local out = {}
  for cell in row:gsub("^%s*|", ""):gsub("|%s*$", ""):gmatch("[^|]+") do
    out[#out + 1] = M.inline(cell:match("^%s*(.-)%s*$"))
  end
  return out
end

local function pieces_width(pieces, width)
  local w = 0
  for _, p in ipairs(pieces) do
    w = w + width(p.text)
  end
  return w
end

-- Aligned columns when they fit, else each row as wrapped text.
local function draw_table(rows, limit, width, add)
  local widths, total = {}, 0
  for _, row in ipairs(rows) do
    for i, cell in ipairs(row) do
      widths[i] = math.max(widths[i] or 0, pieces_width(cell, width))
    end
  end
  for i, w in ipairs(widths) do
    total = total + w + (i > 1 and 2 or 0)
  end
  for r, row in ipairs(rows) do
    local line = {}
    for i, cell in ipairs(row) do
      for _, p in ipairs(cell) do
        line[#line + 1] = r == 1 and with(p, { bold = true }) or p
      end
      if i < #row then
        local gap = total <= limit and (" "):rep(widths[i] - pieces_width(cell, width) + 2) or " / "
        line[#line + 1] = { text = gap }
      end
    end
    if total <= limit then
      add { line }
    else
      add(wrap(line, limit, width, nil, { text = "  " }))
    end
  end
end

--- `width` measures a string in columns, such as rex.text.width.
function M.lines(text, limit, width)
  local out, fenced, rows = {}, false, {}
  local function add(lines)
    for _, l in ipairs(lines) do
      out[#out + 1] = l
    end
  end
  local function flush()
    if #rows > 0 then draw_table(rows, limit, width, add) end
    rows = {}
  end
  for raw in (text:gsub("\r", ""):gsub("\t", "  ") .. "\n"):gmatch("(.-)\n") do
    local bar = { text = "│ ", dim = true }
    if not raw:match("^%s*|.*|%s*$") or fenced then flush() end
    if raw:match("^%s*```") then
      fenced = not fenced
    elseif fenced then
      add(wrap({ { text = raw, code = true } }, limit, width, bar, bar))
    elseif raw:match("^%s*|.*|%s*$") then
      if not raw:match("^[%s|:%-]+$") then rows[#rows + 1] = cells(raw) end
    elseif raw:match("^%s*%-%-%-+%s*$") then
      add { { { text = ("─"):rep(math.min(limit, 20)), dim = true } } }
    else
      local heading = raw:match("^#+%s+(.+)$")
      local quote = raw:match("^>%s?(.*)$")
      local indent, item = raw:match("^(%s*)[%-%*%+]%s+(.+)$")
      local number, step = raw:match("^(%s*%d+[%.%)]%s+)(.+)$")
      if heading then
        add(wrap(M.inline(heading, { bold = true }), limit, width))
      elseif quote then
        add(wrap(M.inline(quote), limit, width, bar, bar))
      elseif item or step then
        local mark = item and indent .. "• " or number
        add(wrap(M.inline(item or step), limit, width, { text = mark }, { text = (" "):rep(width(mark)) }))
      else
        add(wrap(M.inline(raw), limit, width))
      end
    end
  end
  flush()
  return out
end

return M
