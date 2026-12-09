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

local function ensure_session(label, cwd)
  local list, list_err = rex.call("session.list")
  if list == nil then error(list_err, 0) end
  for _, session in ipairs(list.sessions or {}) do
    if session.label == label then return session.session_id end
  end

  local session, err = rex.call("session.create", {
    label = label,
    initial_windows = {
      {
        layout = rex.layout.block {
          flavor = "com.superlogical.terminal.shell",
          -- Typed into a normal shell, so direnv applies and quitting nvim leaves a prompt.
          options = { cwd = cwd, initial_input = "nvim\n" },
        },
      },
    },
  })
  if session == nil then error(err, 0) end
  return session.session_id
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
    local session_id = ensure_session(task.label, worktree)
    -- Raises when run from the CLI without a client.
    pcall(rex.client.queue, "session.select", { session_id = session_id })
    return { session_id = session_id, worktree = worktree }
  end,
}
rex.bind("ctrl+b>ctrl+n", "new_task")
