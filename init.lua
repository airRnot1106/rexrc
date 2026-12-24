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

-- Every bot in one tab. Needs block plugins, so Rex 1.1. Built into ./result-bot-page by:
-- nix build .#bot-page -o result-bot-page
if rex.plugin then
  local bot_page_lua = os.getenv("HOME") .. "/.config/rex/result-bot-page/share/bot-page/lua/"
  package.path = bot_page_lua .. "?.lua;" .. bot_page_lua .. "?/init.lua;" .. package.path
  rex.plugin { name = "bot-page", module = "bot-page" }
  rex.action {
    name = "bots_open",
    title = "Bots: Open",
    run = function(ctx)
      local view = rex.session.view { session_id = ctx.session_id }
      for _, window in ipairs(view and view.windows or {}) do
        for _, layer in ipairs(window.layers) do
          for _, block in ipairs(layer.blocks) do
            if block.flavor == "dev.bot-page.inbox" then
              rex.session.focus_block { session_id = ctx.session_id, block_id = block.block_id }
              return
            end
          end
        end
      end
      local _, err = rex.session.new_window {
        session_id = ctx.session_id,
        window_label = "Bots",
        layout = rex.layout.block { flavor = "dev.bot-page.inbox" },
      }
      if err then error("can't open the bots: " .. tostring(err), 0) end
    end,
  }
  rex.bind("ctrl+b>ctrl+a", "bots_open")
end
