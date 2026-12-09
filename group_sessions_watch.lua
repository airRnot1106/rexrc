-- Regroups sessions by repository whenever one is created. Run with `rex do <this file> --all`.
local session_groups = require("session_groups")

-- session_created fires before the new terminal's shell starts, so its cwd is not known yet.
local function wait_for_cwd(session_id)
  session_groups.with_session(session_id, function(view)
    for _ = 1, 30 do
      for _, block_id in ipairs(session_groups.blocks_focused_first(view)) do
        if session_groups.block_cwd(session_id, block_id) then return end
      end
      rex.sleep(0.1)
    end
  end)
end

-- Sessions restored after a server restart fire no session_created.
session_groups.group_sessions()

rex.on("session_created", function(_, ev)
  wait_for_cwd(ev.session.session_id)
  session_groups.group_sessions()
end)
