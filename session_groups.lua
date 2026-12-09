local home = os.getenv("HOME")
-- The Rex server runs with the bare system PATH.
local path = home .. "/.nix-profile/bin:/run/current-system/sw/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

local function exec(argv, timeout)
  local r, err = rex.exec(argv, { env = { PATH = path, GIT_TERMINAL_PROMPT = "0" }, timeout = timeout })
  return r or { ok = false, stdout = "", stderr = err }
end

local function output(r)
  if not r.ok then error(r.stderr, 0) end
  return r.stdout
end

local function sessions()
  local list, err = rex.call("session.list")
  if list == nil then error(err, 0) end
  return list.sessions or {}
end

-- Most session methods need the connection attached to the session. An action runs on the
-- calling client's connection, so detach only from sessions it was not attached to already.
local function with_session(session_id, fn)
  local view = rex.call("session.view", { session_id = session_id })
  local was_attached = view ~= nil
  if not was_attached then
    local attached, err = rex.call("session.attach", { session_id = session_id })
    if attached == nil then error(err, 0) end
    view = attached.view
  end
  local ok, result = pcall(fn, view)
  if not was_attached then rex.call("session.detach", { session_id = session_id }) end
  if not ok then error(result, 0) end
  return result
end

local function blocks_focused_first(view)
  local ids, seen = {}, {}
  local function add(id)
    if id ~= nil and not seen[id] then
      seen[id] = true
      ids[#ids + 1] = id
    end
  end
  for _, window in ipairs(view.windows or {}) do
    if window.window_id == view.active_window_id then add(window.focused_block_id) end
  end
  for _, window in ipairs(view.windows or {}) do
    for _, layer in ipairs(window.layers or {}) do
      for _, block in ipairs(layer.blocks or {}) do
        add(block.block_id)
      end
    end
  end
  return ids
end

local function block_cwd(session_id, block_id)
  local process = rex.call("block.method", { session_id = session_id, block_id = block_id, method = "process" })
  return process and process.foreground and process.foreground.cwd
end

local no_repo = ""

local function main_checkout_of(cwd)
  local r = exec { "git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir" }
  if not r.ok then return nil end
  return (r.stdout:gsub("%s+$", ""):gsub("/%.git$", ""))
end

local function repo_key(session_id, view)
  for _, block_id in ipairs(blocks_focused_first(view)) do
    local cwd = block_cwd(session_id, block_id)
    local repo = cwd and main_checkout_of(cwd)
    if repo then return repo end
  end
  return no_repo
end

local function sessions_with_repo()
  local entries = {}
  for _, session in ipairs(sessions()) do
    entries[#entries + 1] = {
      session_id = session.session_id,
      label = session.label,
      key = with_session(session.session_id, function(view)
        return repo_key(session.session_id, view)
      end),
    }
  end
  return entries
end

local function group_by_first_appearance(entries)
  local rank, position = {}, {}
  for i, entry in ipairs(entries) do
    rank[entry.key] = rank[entry.key] or i
    position[entry] = i
  end
  local sorted = { unpack(entries) }
  table.sort(sorted, function(a, b)
    if rank[a.key] ~= rank[b.key] then return rank[a.key] < rank[b.key] end
    return position[a] < position[b]
  end)
  return sorted
end

local function group_sessions()
  local entries = sessions_with_repo()
  local order = {}
  for i, entry in ipairs(entries) do
    order[i] = entry.session_id
  end
  local target = group_by_first_appearance(entries)
  for i, entry in ipairs(target) do
    if order[i] ~= entry.session_id then
      local before = order[i]
      with_session(entry.session_id, function()
        local _, err = rex.call("session.move", { session_id = entry.session_id, before_session_id = before })
        if err ~= nil then error(err, 0) end
      end)
      for j = i + 1, #order do
        if order[j] == entry.session_id then
          table.remove(order, j)
          break
        end
      end
      table.insert(order, i, entry.session_id)
    end
  end
  return target
end

local function group_name(key, ghq_root)
  if key == no_repo then return "other" end
  if ghq_root ~= "" and key:sub(1, #ghq_root + 1) == ghq_root .. "/" then return key:sub(#ghq_root + 2) end
  if key:sub(1, #home + 1) == home .. "/" then return "~" .. key:sub(#home + 1) end
  return key
end

local function pick_rows(entries)
  local ghq_root = exec({ "ghq", "root" }).stdout:gsub("%s+$", "")
  local rows = {}
  for _, entry in ipairs(entries) do
    rows[#rows + 1] = { id = entry.session_id, title = group_name(entry.key, ghq_root) .. "  " .. entry.label }
  end
  return rows
end

return {
  home = home,
  exec = exec,
  output = output,
  sessions = sessions,
  with_session = with_session,
  blocks_focused_first = blocks_focused_first,
  block_cwd = block_cwd,
  group_sessions = group_sessions,
  pick_rows = pick_rows,
}
