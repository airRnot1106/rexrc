-- The Rex block: every bot in one pane, with its conversation or what it asks the owner.
-- Loaded as a block plugin: rex.plugin{ name = "bot-page", module = "bot-page" }
local view = require("bot-page.view")
local markdown = require("bot-page.markdown")

local BIN = os.getenv("BOT_PAGE_BIN") or os.getenv("HOME") .. "/.config/rex/result-bot-page/bin/bot-page"
local POLL_SECONDS = 1
-- Times pass without a file changing, such as when a run becomes overdue
local REREAD_SECONDS = 30
local STALE_SECONDS = 15
-- A card that has just appeared takes no decision, as the key was meant for what was there before
local GUARD_SECONDS = 0.8
local TWO_COLUMNS = 72

local style = rex.tui.style
local bold, dim = style { bold = true }, style { dim = true }
local alert, good, bad = style { bold = true, fg = "yellow" }, style { fg = "green" }, style { fg = "red" }
local chosen = style { reverse = true }
local SPINNER = { "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏" }

local function now()
  return rex.time.monotonic()
end

-- Runs the CLI. Returns what it prints, or nil and why it failed.
local function cli(...)
  local r, err = rex.exec({ BIN, ... }, { timeout = 20 })
  if r == nil then return nil, tostring(err) end
  local ok, out = pcall(rex.json.decode, r.stdout)
  if ok and type(out) == "table" and out.error then return nil, out.error end
  if not r.ok then return nil, r.stderr end
  if not ok then return nil, "bot-page printed something that is not JSON" end
  return out
end

local function current(self)
  local rows = self.cache.rows
  if not rows or #rows == 0 then return end
  return rows[view.index_of(rows, self.state.bot)]
end

-- Selects a bot, and notes when the card on screen became another one.
local function show(self, bot_id)
  self.state.bot = bot_id
  local row = current(self)
  local id = row and row.request and row.request.id .. row.request.state
  if id ~= self.cache.card then
    self.cache.card, self.cache.card_since = id, now()
  end
end

local function load_thread(self)
  local row = current(self)
  if not row then return end
  local id = row.bot.id
  local thread = cli("thread", id)
  if thread and self.state.bot == id then self.cache.thread = thread end
end

local function refresh(self)
  if self.cache.loading then return end
  self.cache.loading = true
  -- Not in a pcall: before Rex 1.1.0-preview.4 waiting inside one stops the whole plugin
  local snapshot, err = cli("snapshot")
  self.cache.loading = false
  self.cache.error = not snapshot and (err or "unknown error") or nil
  if not snapshot then return end
  local arrived = view.arrived(self.cache.snapshot, snapshot)
  self.cache.snapshot, self.cache.rows, self.cache.loaded = snapshot, view.rows(snapshot), now()
  local row = current(self)
  local busy = self.cache.typing or (row and row.request and view.WAITING[row.request.state])
  show(self, #arrived > 0 and not busy and arrived[1].botId or row and row.bot.id)
  load_thread(self)
end

-- The modification times of what a snapshot is made from. Reading them costs about 1 ms, a snapshot 90.
local function stamps(snapshot)
  local r = rex.exec(
    { "sh", "-c", [[stat -c %.Y "$@" 2>/dev/null || stat -f %Fm "$@" 2>/dev/null]], "sh", unpack(snapshot.watch) },
    { timeout = 5 }
  )
  return r and r.stdout
end

local function poll(self)
  if self.cache.loading then return end
  local snapshot = self.cache.snapshot
  local seen = snapshot and stamps(snapshot)
  if seen and seen == self.cache.stamps and now() - self.cache.read < REREAD_SECONDS and not self.cache.error then
    self.cache.loaded = now()
    return
  end
  -- Taken before the read, so a change during it is read again next time
  self.cache.stamps, self.cache.read = seen, now()
  refresh(self)
end

local function act(self, ...)
  local result, err = cli(...)
  self.cache.notice = not result and err or nil
  if result then
    -- Claims what is approved, whoever approved it and whenever
    local _, work_err = cli("work")
    self.cache.notice = work_err
  end
  self.cache.loading = false
  refresh(self)
end

local function move(self, by)
  local rows = self.cache.rows
  if not rows or #rows == 0 then return end
  local i = (view.index_of(rows, self.state.bot) - 1 + by) % #rows + 1
  self.cache.thread = nil
  show(self, rows[i].bot.id)
  load_thread(self)
end

local function ask(self, title)
  self.cache.typing = true
  local text = self:input { title = title }
  self.cache.typing = false
  if text and text ~= "" then return text end
end

local function decide(self, verdict)
  local row = current(self)
  local r = row and row.request
  if not r or r.state ~= "pending" or r.kind ~= "review" then return end
  if now() - (self.cache.card_since or 0) < GUARD_SECONDS then
    self.cache.notice = "カードが切り替わった直後のため、キーを無視しました"
    return
  end
  if verdict == "approve" and not self.cache.card_fits then
    self.cache.notice = "カード全体が見えるまで承認できません"
    return
  end
  act(self, "decide", r.id, verdict)
end

local function reply(self)
  local row = current(self)
  if not row then return end
  local r = row.request
  if r and r.state == "pending" and r.kind == "question" then
    local text = ask(self, "回答")
    if text then act(self, "answer", r.id, text) end
    return
  end
  local text = ask(self, row.bot.name .. " に返事")
  if text then act(self, "reply", row.bot.id, text) end
end

local KEYS = {
  j = function(self)
    move(self, 1)
  end,
  k = function(self)
    move(self, -1)
  end,
  y = function(self)
    decide(self, "approve")
  end,
  n = function(self)
    decide(self, "reject")
  end,
  r = reply,
}
KEYS.down, KEYS.up = KEYS.j, KEYS.k

local function clock(at)
  if not at then return "—" end
  local t = rex.time.parse(at)
  if not t then return at end
  local today = os.date("%Y%m%d", t) == os.date("%Y%m%d", rex.time.now())
  return os.date(today and "%H:%M" or "%m/%d %H:%M", t)
end

local function draw_header(self, frame)
  local snapshot = self.cache.snapshot
  local waiting, unread = view.count(snapshot)
  frame:print(2, 1, bold("Bots"))
  if waiting > 0 then
    frame:print(8, 1, alert("承認・回答待ち " .. waiting))
  elseif unread > 0 then
    frame:print(8, 1, "新着 " .. unread)
  end
  local age = now() - (self.cache.loaded or 0)
  local broken = self.cache.error
  for _, s in ipairs(snapshot.sources) do
    if not s.ok then broken = s.id .. ": " .. (s.error or "読めません") end
  end
  if broken then
    frame:print_right(1, bad("取得できません " .. rex.text.truncate(broken, 40)))
  elseif age > STALE_SECONDS then
    frame:print_right(1, bad(("%d秒前の情報"):format(age)))
  end
end

local function mark(row, tick)
  if row.request and view.WAITING[row.request.state] then return alert("!") end
  if row.request and row.request.state == "unknown" or row.bot.activity == "overdue" then return bad("?") end
  if row.request or row.bot.activity == "working" then return good(SPINNER[tick % #SPINNER + 1]) end
  return row.bot.unread > 0 and good("●") or dim("○")
end

local function draw_list(self, frame)
  local items = {}
  for i, row in ipairs(self.cache.rows) do
    items[i] = { mark(row, self.cache.tick), row.bot.name, row.status }
  end
  frame:list {
    items = items,
    columns = { 2, "auto", { width = "auto", align = "right" } },
    selected = view.index_of(self.cache.rows, self.state.bot),
    selected_style = chosen,
  }
end

local function draw_card(self, request, frame)
  local top, rest = frame:cut_top(2)
  local waiting = request.state == "pending"
  top:print(1, 1, (waiting and alert or bold)(view.state_label(request)))
  local lines = { request.title, "" }
  for _, f in ipairs(request.fields) do
    lines[#lines + 1] = f.label .. ": " .. f.value
  end
  for i, o in ipairs(request.options) do
    lines[#lines + 1] = i .. ". " .. o
  end
  if request.target then lines[#lines + 1] = "対象のcommit: " .. request.target.revision:sub(1, 7) end
  if request.note then
    lines[#lines + 1] = ""
    lines[#lines + 1] = request.note
  end
  local shown = {}
  for _, l in ipairs(lines) do
    for _, part in ipairs(l == "" and { "" } or rex.text.wrap(l, rest.width)) do
      shown[#shown + 1] = part
    end
  end
  self.cache.card_fits = #shown <= rest.height
  for y = 1, math.min(#shown, rest.height) do
    rest:print(1, y, shown[y])
  end
  if not self.cache.card_fits then
    rest:print(1, rest.height, bad("続きが見えません。ペインを広げてください"))
  end
end

local function styled(p)
  return style {
    bold = p.bold,
    dim = p.dim,
    underline = p.link and true or nil,
    fg = p.link and "cyan" or p.code and "magenta" or nil,
    link = p.link,
  }(p.text)
end

-- The lines of a conversation. Kept until it is read again or the width changes, as a frame is drawn often.
local function thread_lines(self, width)
  local thread, kept = self.cache.thread, self.cache.lines
  if kept and kept.thread == thread and kept.width == width then return kept end
  kept = { thread = thread, width = width }
  for _, m in ipairs(thread and thread.messages or {}) do
    local who = m.author == "owner" and "あなた" or m.author == "bot" and "bot" or "system"
    local note = " " .. clock(m.at) .. (m.delivery == "queued" and "  未送信" or "")
    kept[#kept + 1] = { { text = who, bold = true }, { text = note, dim = true } }
    for _, l in ipairs(markdown.lines(m.text, width, rex.text.width)) do
      kept[#kept + 1] = l
    end
    kept[#kept + 1] = {}
  end
  self.cache.lines = kept
  return kept
end

-- The end of the conversation, as many whole lines as fit.
local function draw_thread(self, frame)
  local lines = thread_lines(self, frame.width)
  if #lines == 0 then
    return frame:print(1, 1, dim(self.cache.thread and "会話はまだありません" or "読み込み中…"))
  end
  local first = math.max(1, #lines - frame.height)
  for y = 0, math.min(frame.height, #lines) - 1 do
    local spans = {}
    for i, p in ipairs(lines[first + y] or {}) do
      spans[i] = styled(p)
    end
    if #spans > 0 then frame:print(1, y + 1, unpack(spans)) end
  end
end

local function draw_detail(self, frame)
  local row = current(self)
  if not row then return end
  local top, rest = frame:cut_top(3)
  top:print(1, 1, bold(row.bot.name))
  top:print(1, 2, dim("最終成功 " .. clock(row.bot.lastSuccessAt) .. "  次回 " .. clock(row.bot.nextRunAt)))
  if row.request then
    draw_card(self, row.request, rest)
  else
    draw_thread(self, rest)
  end
end

local function hints(self)
  local row = current(self)
  local r = row and row.request
  if r and r.state == "pending" and r.kind == "review" then
    return {
      { key = "y", label = "承認" },
      { key = "n", label = "却下" },
      { key = "r", label = "返事" },
      { key = "j/k", label = "移動" },
    }
  end
  return {
    { key = "r", label = r and r.kind == "question" and "回答" or "返事" },
    { key = "j/k", label = "移動" },
  }
end

rex.block_type {
  name = "dev.bot-page.inbox",
  title = "Bots",
  description = "Every bot in one pane, with its conversation and what waits for your approval.",

  create = function(self)
    self.cache.tick = 0
    self:after(0, function(s)
      -- What was approved before a crash or a restart
      cli("work")
      refresh(s)
    end)
    self:every(POLL_SECONDS, poll)
    self:every(0.12, function(s)
      for _, row in ipairs(s.cache.rows or {}) do
        if row.bot.activity == "working" or row.request and row.request.state ~= "pending" then
          s.cache.tick = s.cache.tick + 1
          return
        end
      end
    end)
  end,

  key = function(self, ev)
    local run = KEYS[ev.key]
    if not run then return end
    self.cache.notice = nil
    -- Only a key shows that someone is looking. An open pane alone marks nothing as read
    local row = current(self)
    if row and row.bot.unread > 0 and not row.request and self.cache.thread then cli("seen", row.bot.id) end
    run(self)
  end,

  draw = function(self, frame)
    if not self.cache.snapshot then
      frame:print(
        2,
        1,
        self.cache.error and bad(rex.text.truncate(self.cache.error, frame.width - 2)) or dim("読み込み中…")
      )
      return
    end
    local header, foot, list, detail
    header, frame = frame:cut_top(2)
    frame, foot = frame:cut_bottom(1)
    draw_header(self, header)
    if self.cache.notice then
      foot:print(2, 1, bad(rex.text.truncate(self.cache.notice, foot.width - 2)))
    else
      foot:hints(hints(self))
    end
    if frame.width >= TWO_COLUMNS then
      list, frame = frame:cut_left(math.max(34, math.floor(frame.width * 0.32)))
      local _
      _, detail = frame:cut_left(2)
    else
      list, frame = frame:cut_top(math.min(#self.cache.rows, math.floor(frame.height / 3)))
      local _
      _, detail = frame:cut_top(1)
    end
    draw_list(self, list)
    draw_detail(self, detail)
  end,
}
