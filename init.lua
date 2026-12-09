-- Rex configuration

rex.bind("ctrl+b>ctrl+t", "client.mode.enter", { name = "tab_mode" })
rex.bind("ctrl+b>ctrl+g", "client.mode.enter", { name = "pane_mode" })
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })

rex.mode("tab_mode", { exclusive = true })
rex.bind("tab_mode/q", "client.mode.exit")
rex.action {
  name = "new_tab_and_exit_mode",
  title = "New Tab and Exit Mode",
  run = function()
    rex.client.queue("client.mode.exit_all")
    rex.client.queue("client.tab.new")
  end,
}
rex.bind("tab_mode/n", "new_tab_and_exit_mode")
rex.bind("tab_mode/]", "client.tab.next")
rex.bind("tab_mode/[", "client.tab.previous")
rex.bind("tab_mode/l", "client.tab.next")
rex.bind("tab_mode/h", "client.tab.previous")
rex.bind("tab_mode/d", "client.tab.close")
for i = 1, 9 do
  rex.bind("tab_mode/" .. i, "client.tab.goto", { index = i })
end
rex.bind("tab_mode/shift+]", "client.tab.move", { direction = "forward" })
rex.bind("tab_mode/shift+[", "client.tab.move", { direction = "backward" })
rex.bind("tab_mode/r", "client.tab.rename")

rex.mode("pane_mode", { exclusive = true })
rex.bind("pane_mode/q", "client.mode.exit")
rex.bind("pane_mode/s", "pane.split", { direction = "down" })
rex.bind("pane_mode/v", "pane.split", { direction = "right" })
rex.bind("pane_mode/d", "pane.close")
rex.bind("pane_mode/h", "pane.focus", { direction = "left" })
rex.bind("pane_mode/j", "pane.focus", { direction = "down" })
rex.bind("pane_mode/k", "pane.focus", { direction = "up" })
rex.bind("pane_mode/l", "pane.focus", { direction = "right" })
rex.bind("pane_mode/z", "pane.zoom")
rex.bind("pane_mode/e", "pane.balance")
rex.bind("pane_mode/shift+h", "pane.resize", { direction = "left" })
rex.bind("pane_mode/shift+j", "pane.resize", { direction = "down" })
rex.bind("pane_mode/shift+k", "pane.resize", { direction = "up" })
rex.bind("pane_mode/shift+l", "pane.resize", { direction = "right" })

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

-- Returns the path of the worktree that has the task's branch checked out, creating it if needed.
local function ensure_worktree(task)
  local dir = output(exec { "ghq", "root" }):gsub("%s+$", "") .. "/" .. task.repo
  local function git(...)
    return exec { "git", "-C", dir, ... }
  end
  local function has_ref(ref)
    return git("rev-parse", "--verify", "--quiet", ref).ok
  end

  output(git("check-ref-format", "--branch", task.branch))

  for entry in output(git("worktree", "list", "--porcelain")):gmatch("(.-)\n\n") do
    if (entry .. "\n"):find("\nbranch refs/heads/" .. task.branch .. "\n", 1, true) then
      local existing = entry:match("^worktree ([^\n]+)")
      if not entry:find("\nprunable", 1, true) then
        -- Fails if a locked worktree's directory is missing; the shell would silently start in $HOME.
        output(git("-C", existing, "rev-parse"))
        return existing
      end
      output(git("worktree", "remove", existing))
    end
  end

  -- Best effort: offline, the local refs are good enough.
  exec({ "git", "-C", dir, "fetch", "origin" }, 15)

  if has_ref("refs/heads/" .. task.branch) then
    output(git("worktree", "add", task.worktree, task.branch))
  elseif has_ref("refs/remotes/origin/" .. task.branch) then
    output(git("worktree", "add", "--track", "-b", task.branch, task.worktree, "origin/" .. task.branch))
  else
    local base = has_ref("refs/remotes/origin/HEAD") and "origin/HEAD" or "HEAD"
    output(git("worktree", "add", "--no-track", "-b", task.branch, task.worktree, base))
  end
  return task.worktree
end

local function sessions()
  local list, err = rex.call("session.list")
  if list == nil then error(err, 0) end
  return list.sessions or {}
end

local function ensure_session(label, cwd, initial_input)
  for _, session in ipairs(sessions()) do
    if session.label == label then return session.session_id end
  end

  local session, err = rex.call("session.create", {
    label = label,
    initial_windows = {
      {
        layout = rex.layout.block {
          flavor = "com.superlogical.terminal.shell",
          options = { cwd = cwd, initial_input = initial_input },
        },
      },
    },
  })
  if session == nil then error(err, 0) end
  return session.session_id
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

rex.action {
  name = "new_task",
  title = "New Task…",
  args = { repo = "string?", branch = "string?" },
  run = function(_, args)
    local repo = args.repo
    if repo == nil then
      local repos = {}
      for line in output(exec { "ghq", "list" }):gmatch("[^\n]+") do
        repos[#repos + 1] = line
      end
      repo = rex.ui.pick { title = "Repository", items = repos }
    end
    if repo == nil or repo == "" then return end
    local branch = args.branch or rex.ui.input { title = "Branch" }
    if branch == nil or branch == "" then return end

    local task = {
      repo = repo,
      branch = branch,
      worktree = home .. "/worktrees/" .. repo .. "/" .. branch,
      label = repo:match("[^/]+$") .. "/" .. branch,
    }
    local worktree = ensure_worktree(task)
    -- Typed into a normal shell, so direnv applies and quitting nvim leaves a prompt.
    local session_id = ensure_session(task.label, worktree, "nvim\n")
    -- Raises when run from the CLI without a client.
    pcall(rex.client.queue, "session.select", { session_id = session_id })
    return { session_id = session_id, worktree = worktree }
  end,
}
rex.bind("ctrl+b>ctrl+n", "new_task")

rex.action {
  name = "group_sessions",
  title = "Group Sessions by Repository",
  run = function()
    local titles = {}
    for _, row in ipairs(pick_rows(group_sessions())) do
      titles[#titles + 1] = row.title
    end
    return titles
  end,
}
rex.bind("ctrl+b>ctrl+o", "group_sessions")

rex.action {
  name = "switch_session",
  title = "Switch Session…",
  run = function()
    local session_id = rex.ui.pick { title = "Session", items = pick_rows(group_sessions()) }
    if session_id == nil then return end
    rex.client.queue("session.select", { session_id = session_id })
  end,
}
rex.bind("ctrl+b>ctrl+s", "switch_session")

rex.action {
  name = "new_derived_session",
  title = "New Derived Session…",
  args = { purpose = "string?" },
  run = function(ctx, args)
    local purpose = args.purpose or rex.ui.input { title = "Purpose" }
    if purpose == nil or purpose == "" then return end

    local parent, next_id
    local list = sessions()
    for i, session in ipairs(list) do
      if session.session_id == ctx.session_id then
        parent = session
        next_id = list[i + 1] and list[i + 1].session_id
      end
    end
    if parent == nil then error("no current session", 0) end
    local cwd = with_session(parent.session_id, function(view)
      for _, block_id in ipairs(blocks_focused_first(view)) do
        local dir = block_cwd(parent.session_id, block_id)
        if dir then return dir end
      end
      error("no terminal in the current session", 0)
    end)

    local session_id = ensure_session(parent.label .. ":" .. purpose, cwd)
    if next_id ~= session_id then
      with_session(session_id, function()
        local _, err = rex.call("session.move", { session_id = session_id, before_session_id = next_id })
        if err ~= nil then error(err, 0) end
      end)
    end
    -- Raises when run from the CLI without a client.
    pcall(rex.client.queue, "session.select", { session_id = session_id })
    return { session_id = session_id, cwd = cwd }
  end,
}
rex.bind("ctrl+b>ctrl+d", "new_derived_session")
