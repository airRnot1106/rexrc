-- What the pane shows for a snapshot. Pure, so it runs outside Rex too.
local M = {}

M.WAITING = { pending = true }
M.UNSETTLED = { pending = true, approved = true, executing = true, unknown = true }

local STATE_LABEL = {
  pending = "承認待ち",
  approved = "実行待ち",
  executing = "実行中",
  done = "完了",
  rejected = "却下",
  failed = "失敗",
  invalidated = "対象が変更",
  unknown = "結果不明",
}

function M.state_label(request)
  if request.state == "pending" and request.kind == "question" then return "回答待ち" end
  return STATE_LABEL[request.state] or request.state
end

-- The request a bot shows: the oldest one that waits for the owner, else the
-- oldest one that has not settled.
function M.request_of(snapshot, bot_id)
  local waiting, unsettled
  for _, r in ipairs(snapshot.requests) do
    if r.botId == bot_id then
      if M.WAITING[r.state] and (not waiting or r.createdAt < waiting.createdAt) then waiting = r end
      if M.UNSETTLED[r.state] and (not unsettled or r.createdAt < unsettled.createdAt) then unsettled = r end
    end
  end
  return waiting or unsettled
end

local function rank(row)
  if row.request and M.WAITING[row.request.state] then return 1 end
  if row.request then return 2 end
  if row.bot.activity == "overdue" then return 3 end
  if row.bot.activity == "working" then return 4 end
  if row.bot.unread > 0 then return 5 end
  return 6
end

local function status(row)
  if row.request then return M.state_label(row.request) end
  if row.bot.activity == "overdue" then return "予定超過" end
  if row.bot.activity == "working" then return "作業中" end
  if row.bot.unread > 0 then return "新着" .. row.bot.unread end
  return "待機"
end

-- The bots, the ones that need the owner first, and otherwise in the order given.
function M.rows(snapshot)
  local rows = {}
  for i, bot in ipairs(snapshot.bots) do
    local row = { bot = bot, order = i, request = M.request_of(snapshot, bot.id) }
    row.rank, row.status = rank(row), status(row)
    rows[i] = row
  end
  table.sort(rows, function(a, b)
    if a.rank ~= b.rank then return a.rank < b.rank end
    return a.order < b.order
  end)
  return rows
end

function M.index_of(rows, bot_id)
  for i, row in ipairs(rows) do
    if row.bot.id == bot_id then return i end
  end
  return 1
end

-- Requests that wait now and did not in the snapshot before, oldest first.
function M.arrived(before, now)
  local known, new = {}, {}
  for _, r in ipairs(before and before.requests or {}) do
    if M.WAITING[r.state] then known[r.id] = true end
  end
  for _, r in ipairs(now.requests) do
    if M.WAITING[r.state] and not known[r.id] then new[#new + 1] = r end
  end
  table.sort(new, function(a, b)
    return a.createdAt < b.createdAt
  end)
  return new
end

function M.count(snapshot)
  local waiting, unread = 0, 0
  for _, r in ipairs(snapshot.requests) do
    if M.WAITING[r.state] then waiting = waiting + 1 end
  end
  for _, b in ipairs(snapshot.bots) do
    unread = unread + b.unread
  end
  return waiting, unread
end

return M
