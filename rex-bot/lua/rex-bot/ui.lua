local markdown = require("rex-bot.markdown")

local M = {}

local PALETTE = {
  text = "#e0def4",
  subtle = "#908caa",
  surface = "#2a273f",
  overlay = "#393552",
  sunken = "#1f1d2e",
  link = "#9ccfd8",
  code = "#f6c177",
  accent = "#c4a7e7",
}
M.colors = PALETTE

local TONE = { neutral = "#908caa", info = "#9ccfd8", success = "#95b1ac", warning = "#f6c177", danger = "#eb6f92" }
local ICON = { info = "●", success = "✓", warning = "▲", danger = "✕" }

local function tone(name)
  return TONE[name] or TONE.neutral
end

local function line_width(line, width)
  local w = 0
  for _, p in ipairs(line) do
    w = w + width(p.text)
  end
  return w
end

local function extend(to, lines)
  for _, l in ipairs(lines) do
    to[#to + 1] = l
  end
  return to
end

local function tint(lines, fg)
  for _, line in ipairs(lines) do
    for _, p in ipairs(line) do
      p.fg = p.fg
        or p.link and PALETTE.link
        or p.code and PALETTE.code
        or p.dim and PALETTE.subtle
        or fg
        or PALETTE.text
      p.dim = nil
    end
  end
  return lines
end

local function prose(text, limit, width, fg)
  return tint(markdown.lines(text, limit, width), fg)
end

local function hang(text, limit, width, first, style)
  local out, rest = {}, { text = (" "):rep(width(first.text)) }
  for raw in (text:gsub("\r", "") .. "\n"):gmatch("(.-)\n") do
    extend(out, markdown.wrap(markdown.inline(raw, style), limit, width, #out == 0 and first or rest, rest))
  end
  return tint(out)
end

local function surface(lines, limit, width, bg, left)
  local out = { { { text = ("▄"):rep(limit), fg = bg } } }
  for _, l in ipairs(lines) do
    local line = {}
    for _, p in ipairs(left) do
      line[#line + 1] = { text = p.text, fg = p.fg, bg = bg }
    end
    for _, p in ipairs(l) do
      p.bg = p.bg or bg
      line[#line + 1] = p
    end
    line[#line + 1] = { text = (" "):rep(math.max(0, limit - line_width(line, width))), bg = bg }
    out[#out + 1] = line
  end
  out[#out + 1] = { { text = ("▀"):rep(limit), fg = bg } }
  return out
end

local draw = {}

local function node_lines(node, limit, width, depth)
  return draw[node.type](node.props, limit, width, node.children, depth)
end

local function stack(children, limit, width, depth)
  local out = {}
  for i, child in ipairs(children) do
    if i > 1 and depth > 0 then out[#out + 1] = {} end
    extend(out, node_lines(child, limit, width, depth))
  end
  return out
end

function draw.Stack(_, limit, width, children, depth)
  return stack(children, limit, width, depth)
end

function draw.Card(props, limit, width, children, depth)
  local inner = math.max(8, limit - 4)
  local color = tone(props.tone)
  local badge = props.badge and { text = " " .. props.badge .. " ", fg = PALETTE.sunken, bg = color, bold = true }
  local room = badge and inner - width(badge.text) - 2 or inner
  local body = hang(props.title, inner, width, { text = "" }, { bold = true })
  local beside = badge and #body == 1 and line_width(body[1], width) <= room
  if beside then
    local gap = inner - line_width(body[1], width) - width(badge.text)
    extend(body[1], { { text = (" "):rep(gap) }, badge })
  elseif badge then
    body[#body + 1] = { badge }
  end
  if #children > 0 then
    body[#body + 1] = {}
    extend(body, stack(children, inner, width, depth + 1))
  end
  local bg = depth % 2 == 0 and PALETTE.surface or PALETTE.overlay
  return surface(body, limit, width, bg, { { text = "▎", fg = color }, { text = " " } })
end

function draw.Stats(props, limit, width)
  local out, row, used = {}, nil, 0
  for _, item in ipairs(props.items) do
    local w = math.max(width(item.value), width(item.label), 6) + 4
    local fg = item.tone and tone(item.tone) or PALETTE.text
    local tile = surface(
      { { { text = item.value, fg = fg, bold = true } }, { { text = item.label, fg = PALETTE.subtle } } },
      w,
      width,
      PALETTE.overlay,
      { { text = "  " } }
    )
    if not row or used + 1 + w > limit then
      row, used = tile, w
      extend(out, tile)
    else
      for i, l in ipairs(tile) do
        row[i][#row[i] + 1] = { text = " " }
        extend(row[i], l)
      end
      used = used + 1 + w
    end
  end
  return out
end

function draw.Text(props, limit, width)
  return prose(props.text, limit, width)
end

function draw.KeyValue(props, limit, width)
  local out, column = {}, 0
  for _, item in ipairs(props.items) do
    column = math.max(column, width(item.label))
  end
  column = math.min(column, math.floor(limit / 2))
  for _, item in ipairs(props.items) do
    if width(item.label) > column then
      extend(out, prose(item.label, limit, width, PALETTE.subtle))
      extend(out, hang(item.value, limit, width, { text = "  " }))
    else
      local label = item.label .. (" "):rep(column - width(item.label) + 2)
      extend(out, hang(item.value, limit, width, { text = label, fg = PALETTE.subtle }))
    end
  end
  return out
end

function draw.List(props, limit, width)
  local out = {}
  for _, item in ipairs(props.items) do
    extend(out, hang(item, limit, width, { text = "• ", fg = PALETTE.accent }))
  end
  return out
end

function draw.Links(props, limit, width)
  local out = {}
  for _, item in ipairs(props.items) do
    local pieces = { { text = item.label, link = item.url } }
    if item.note then pieces[2] = { text = "  " .. item.note, fg = PALETTE.subtle } end
    extend(out, tint(markdown.wrap(pieces, limit, width, { text = "↗ ", fg = PALETTE.link }, { text = "  " })))
  end
  return out
end

function draw.Callout(props, limit, width)
  local color = tone(props.tone or "info")
  local inner = math.max(8, limit - 4)
  local body = {}
  if props.title then
    body = hang(
      props.title,
      inner,
      width,
      { text = (ICON[props.tone] or "→") .. " ", fg = color },
      { bold = true, fg = color }
    )
  end
  extend(body, prose(props.text, inner, width))
  return surface(body, limit, width, PALETTE.overlay, { { text = "  " } })
end

function draw.Code(props, limit, width)
  local body = {}
  for text in (props.text:gsub("\n+$", "") .. "\n"):gmatch("(.-)\n") do
    extend(body, tint(markdown.wrap({ { text = text, fg = PALETTE.code } }, math.max(8, limit - 4), width)))
  end
  return surface(body, limit, width, PALETTE.sunken, { { text = "  " } })
end

function draw.Table(props, limit, width)
  local rows = { {} }
  for i, title in ipairs(props.columns) do
    rows[1][i] = { { text = title, fg = PALETTE.subtle } }
  end
  for r, row in ipairs(props.rows) do
    rows[r + 1] = {}
    for i, cell in ipairs(row) do
      rows[r + 1][i] = markdown.inline(cell)
    end
  end
  return tint(markdown.table(rows, limit, width))
end

function M.parts(parts, limit, width)
  local out = {}
  for i, part in ipairs(parts) do
    if i > 1 then out[#out + 1] = {} end
    extend(out, part.kind == "ui" and node_lines(part.root, limit, width, 0) or prose(part.text, limit, width))
  end
  return out
end

function M.request(request, label, limit, width)
  local waiting = request.state == "pending"
  local children = {}
  local items = {}
  for i, f in ipairs(request.fields) do
    items[i] = f
  end
  local target = request.target
  if target then
    local value = ("%s#%d (%s)"):format(target.repo, target.number, target.revision:sub(1, 7))
    items[#items + 1] = { label = "対象", value = value }
  end
  if #items > 0 then children[#children + 1] = { type = "KeyValue", props = { items = items } } end
  if #request.options > 0 then
    local options = {}
    for i, o in ipairs(request.options) do
      options[i] = i .. ". " .. o
    end
    children[#children + 1] = { type = "Text", props = { text = table.concat(options, "\n") } }
  end
  if request.note then children[#children + 1] = { type = "Text", props = { text = request.note } } end
  local props = { title = request.title, badge = label, tone = waiting and "warning" or "neutral" }
  return draw.Card(props, limit, width, children, 0)
end

local OWNER = "owner"

function M.message(message, note, limit, width)
  if message.author == "system" then
    return hang(message.text, limit, width, { text = "▲ ", fg = TONE.warning }, { fg = PALETTE.subtle })
  end
  if message.author ~= OWNER then
    local out = { { { text = "● ", fg = PALETTE.accent }, { text = note, fg = PALETTE.subtle } }, {} }
    return extend(out, M.parts(message.parts, limit, width))
  end
  local body = prose(message.text, math.max(8, math.floor(limit * 0.75) - 4), width)
  local widest = 0
  for _, l in ipairs(body) do
    widest = math.max(widest, line_width(l, width))
  end
  local out = surface(body, widest + 4, width, PALETTE.overlay, { { text = "  " } })
  out[#out + 1] = { { text = note, fg = PALETTE.subtle } }
  for _, l in ipairs(out) do
    table.insert(l, 1, { text = (" "):rep(math.max(0, limit - line_width(l, width))) })
  end
  return out
end

return M
