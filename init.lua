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
rex.bind("tab_mode/j", "client.tab.next")
rex.bind("tab_mode/k", "client.tab.previous")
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

local session_groups = require("session_groups")
local home = session_groups.home
local exec = session_groups.exec
local output = session_groups.output
local sessions = session_groups.sessions
local with_session = session_groups.with_session
local blocks_focused_first = session_groups.blocks_focused_first
local block_cwd = session_groups.block_cwd
local group_sessions = session_groups.group_sessions
local pick_rows = session_groups.pick_rows

local function checkout_of(repo)
  return output(exec { "ghq", "root" }):gsub("%s+$", "") .. "/" .. repo
end

local function ensure_checkout(repo)
  local dir = checkout_of(repo)
  if not exec({ "test", "-d", dir }).ok then output(exec({ "ghq", "get", repo }, 300)) end
  return dir
end

local function task_of(repo, branch)
  return {
    repo = repo,
    branch = branch,
    dir = checkout_of(repo),
    worktree = home .. "/worktrees/" .. repo .. "/" .. branch,
    label = repo:match("[^/]+$") .. "/" .. branch,
  }
end

local function git_in(dir)
  return function(...)
    return exec { "git", "-C", dir, ... }
  end
end

-- Returns the path of the worktree that has the task's branch checked out, creating it if needed.
local function ensure_worktree(task)
  local dir = ensure_checkout(task.repo)
  local git = git_in(dir)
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

-- `rex do` without -C delivers a queued client action only to a sole connected app,
-- and exits 1 when there is none even though the action succeeded.
local function select_session(ctx, session_id)
  local list = rex.call("client.list")
  local apps, caller_is_app = 0, false
  for _, client in ipairs(list and list.clients or {}) do
    if client.info and client.info.kind == "app" then
      apps = apps + 1
      if client.client_id == ctx.client_id then caller_is_app = true end
    end
  end
  if caller_is_app or apps == 1 then rex.client.queue("session.select", { session_id = session_id }) end
end

-- The result tells a caller which pane to split to show output in the new session.
local function open_session(ctx, session_id, result)
  select_session(ctx, session_id)
  result.session_id = session_id
  result.block_id = with_session(session_id, function(view)
    return blocks_focused_first(view)[1]
  end)
  return result
end

local function pick_repo()
  local repos = {}
  for line in output(exec { "ghq", "list" }):gmatch("[^\n]+") do
    repos[#repos + 1] = line
  end
  return rex.ui.pick { title = "Repository", items = repos }
end

rex.action {
  name = "new_repo_session",
  title = "New Repository Session…",
  args = { repo = "string?" },
  run = function(ctx, args)
    local repo = args.repo or pick_repo()
    if repo == nil or repo == "" then return end

    local dir = ensure_checkout(repo)
    local session_id = ensure_session(repo:match("[^/]+$"), dir)
    return open_session(ctx, session_id, { cwd = dir })
  end,
}
rex.bind("ctrl+b>ctrl+r", "new_repo_session")

rex.action {
  name = "new_task",
  title = "New Task…",
  args = { repo = "string?", branch = "string?", command = "string?" },
  run = function(ctx, args)
    local repo = args.repo or pick_repo()
    if repo == nil or repo == "" then return end
    local branch = args.branch or rex.ui.input { title = "Branch" }
    if branch == nil or branch == "" then return end

    local task = task_of(repo, branch)
    local worktree = ensure_worktree(task)
    -- Typed into a normal shell, so direnv applies and quitting the command leaves a prompt.
    local session_id = ensure_session(task.label, worktree, (args.command or "nvim") .. "\n")
    return open_session(ctx, session_id, { worktree = worktree })
  end,
}
rex.bind("ctrl+b>ctrl+n", "new_task")

-- Undoes new_task. Git refuses to drop uncommitted changes or unpushed commits, and then the
-- error names what is left; running it again after a partial run finishes the rest.
rex.action {
  name = "close_task",
  title = "Close Task",
  args = { repo = "string", branch = "string" },
  run = function(_, args)
    local task = task_of(args.repo, args.branch)
    local git = git_in(task.dir)
    local result = { sessions = {}, worktree_removed = false, branch_deleted = false }

    if exec({ "test", "-d", task.worktree }).ok then
      output(git("worktree", "remove", task.worktree))
      result.worktree_removed = true
    end

    for _, session in ipairs(sessions()) do
      if session.label == task.label or session.label:sub(1, #task.label + 1) == task.label .. ":" then
        with_session(session.session_id, function()
          local _, err = rex.call("session.destroy", { session_id = session.session_id })
          if err ~= nil then error(err, 0) end
        end)
        result.sessions[#result.sessions + 1] = session.label
      end
    end

    if git("rev-parse", "--verify", "--quiet", "refs/heads/" .. task.branch).ok then
      exec({ "git", "-C", task.dir, "fetch", "origin" }, 15)
      -- Without an upstream, `branch -d` compares with HEAD and refuses a pushed branch.
      git("branch", "--set-upstream-to=origin/" .. task.branch, task.branch)
      output(git("branch", "-d", task.branch))
      result.branch_deleted = true
    end
    return result
  end,
}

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
    return open_session(ctx, session_id, { cwd = cwd })
  end,
}
rex.bind("ctrl+b>ctrl+d", "new_derived_session")
rex.bind("ctrl+b>ctrl+u", "client.navigate.back")
