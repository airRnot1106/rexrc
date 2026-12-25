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

-- Built into ./result-rex-bot by: nix build ~/dev/github.com/airRnot1106/rex-bot#rex-bot -o result-rex-bot
local rex_bot = os.getenv("HOME") .. "/.config/rex/result-rex-bot"
local rex_bot_lua = rex_bot .. "/share/rex-bot/lua/"
package.path = rex_bot_lua .. "?.lua;" .. rex_bot_lua .. "?/init.lua;" .. package.path
require("rex-bot").setup {
  bin = rex_bot .. "/bin/rex-bot",
  merge_tool = os.getenv("HOME") .. "/.hermes/rex-bot-merge",
  task = {
    repos = os.getenv("HOME") .. "/dev/github.com",
    worktrees = os.getenv("HOME") .. "/dev/worktrees",
    command = { os.getenv("HOME") .. "/.nix-profile/bin/claude" },
  },
}
rex.bind("ctrl+b>ctrl+a", "bots_open")
