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

-- Built into ./result by: nix build .#rex-workspaces -o result
local workspaces_dir = os.getenv("HOME") .. "/.config/rex/result"
local workspaces_lua = workspaces_dir .. "/share/rex-workspaces/lua/"
package.path = workspaces_lua .. "?.lua;" .. workspaces_lua .. "?/init.lua;" .. package.path
local ok, workspaces = pcall(require, "rex-workspaces")
if ok then
  workspaces.setup {
    bin = workspaces_dir .. "/bin/rex-workspaces",
    repos = "ghq list --full-path",
  }
  rex.bind("ctrl+b>ctrl+r", "workspaces_open_repo")
  rex.bind("ctrl+b>ctrl+n", "workspaces_open")
end

if rex.plugin then
  local rex_bot_lua = os.getenv("HOME") .. "/.config/rex/result-rex-bot/share/rex-bot/lua/"
  if not io.open(rex_bot_lua .. "rex-bot/init.lua") then
    rex.log("rex-bot is not built. Run: nix build .#rex-bot -o result-rex-bot")
  end
  package.path = rex_bot_lua .. "?.lua;" .. rex_bot_lua .. "?/init.lua;" .. package.path
  rex.plugin { name = "rex-bot", module = "rex-bot" }
  local rex_bot_bin = os.getenv("HOME") .. "/.config/rex/result-rex-bot/bin/rex-bot"
  local ACTIVITY_LABEL = "Bots activity"
  local function find_bots()
    local listed, err = rex.session.list {}
    if not listed then error("can't list the sessions: " .. tostring(err), 0) end
    for _, session in ipairs(listed.sessions or {}) do
      local view = rex.session.view { session_id = session.session_id }
      for _, window in ipairs(view and view.windows or {}) do
        for _, layer in ipairs(window.layers) do
          for _, block in ipairs(layer.blocks) do
            if block.flavor == "dev.rex-bot.inbox" then return session.session_id, window.window_id, block.block_id end
          end
        end
      end
    end
  end
  local function has_label(session_id, label)
    local view = rex.session.view { session_id = session_id }
    for _, window in ipairs(view and view.windows or {}) do
      for _, layer in ipairs(window.layers) do
        for _, block in ipairs(layer.blocks) do
          if block.label == label then return true end
        end
      end
    end
    return false
  end
  -- Rex's activity view takes the OSC 7501 reports of a program in a terminal, so the bots' states
  -- come from a small terminal under the pane rather than from the pane itself.
  local function add_activity(session_id, anchor_id)
    if has_label(session_id, ACTIVITY_LABEL) then return end
    local _, err = rex.session.new_split {
      session_id = session_id,
      anchor_id = anchor_id,
      direction = "vertical",
      side = "after",
      ratio = 0.95,
      layout = rex.layout.block {
        flavor = "com.superlogical.terminal.shell",
        label = ACTIVITY_LABEL,
        -- Rex keeps no status from a program it starts through the login wrapper
        options = { shell = "none", login = false, command = { rex_bot_bin, "activity" } },
      },
    }
    if err then error(tostring(err), 0) end
  end
  local function put_first(session_id)
    local listed = rex.session.list {}
    local first = listed and listed.sessions[1]
    if not first or first.session_id == session_id then return end
    local _, err = rex.session.move { session_id = session_id, before_session_id = first.session_id }
    if err then rex.log("can't move the bots to the top: " .. tostring(err)) end
  end
  rex.action {
    name = "bots_open",
    title = "Bots: Open",
    run = function()
      local session_id, window_id, block_id = find_bots()
      if not session_id then
        local made, err = rex.session.create {
          label = "Bots",
          initial_windows = {
            { window_label = "Bots", layout = rex.layout.block { flavor = "dev.rex-bot.inbox" } },
          },
        }
        if not made then error("can't open the bots: " .. tostring(err), 0) end
        session_id, window_id = made.session_id, made.initial_windows[1].window_id
        block_id = made.initial_windows[1].block_ids[1]
      end
      local added, activity_err = pcall(add_activity, session_id, block_id)
      if not added then rex.log("can't add the activity terminal: " .. tostring(activity_err)) end
      put_first(session_id)
      rex.client.queue("session.select", { session_id = session_id, window_id = window_id })
    end,
  }
  rex.bind("ctrl+b>ctrl+a", "bots_open")
end
