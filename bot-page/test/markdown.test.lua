-- usage: luajit test/markdown.test.lua, from bot-page
package.path = "lua/?.lua;" .. package.path
local markdown = require("bot-page.markdown")

-- Wide enough for the test: three-byte characters take two columns, apart from the ones Rex draws in one
local function width(s)
  local n = 0
  for c in s:gmatch("[%z\1-\127\194-\244][\128-\191]*") do
    n = n + ((#c < 3 or c == "•" or c == "│" or c == "─") and 1 or 2)
  end
  return n
end

local function plain(text, limit)
  local out = {}
  for i, line in ipairs(markdown.lines(text, limit or 40, width)) do
    out[i] = ""
    for _, p in ipairs(line) do
      out[i] = out[i] .. p.text
    end
    assert(width(out[i]) <= (limit or 40), "too wide: " .. out[i])
  end
  return table.concat(out, "\n")
end

local failed = 0
local function check(name, expected, got)
  if expected == got then return print("ok    " .. name) end
  failed = failed + 1
  print(("FAIL  %s\n--- expected\n%s\n--- got\n%s"):format(name, expected, got))
end

check("markers are not shown", "a bold code b", plain("a **bold** `code` b"))
check("text without markers stays", "2 * 3 ** 4 [x] _y_", plain("2 * 3 ** 4 [x] _y_"))
check("a marker inside code stays", "**x**", plain("`**x**`"))
check("a list hangs", "• あいう\n  えお", plain("- あいうえお", 8))
check("a numbered list hangs", "1. abc\n   def", plain("1. abc def", 7))
check("punctuation does not start a line", "あい\nう。", plain("あいう。", 6))
check("an opening bracket does not end a line", "あい\n（う）", plain("あい（う）", 6))
check("a word is not cut", "ab\ncdef", plain("ab cdef", 5))
check("a word wider than the line is cut", "abcde\nfg", plain("abcdefg", 5))
check("a blank line stays", "a\n\nb", plain("a\n\nb"))
check("a fence keeps its text", "│ **a**  b", plain("```text\n**a**  b\n```"))
check("a table lines up", "名前  数\nab    1", plain("| 名前 | 数 |\n|---|---|\n| ab | 1 |"))
check("a wide table wraps", "名前 /\n  数\nab / 1", plain("| 名前 | 数 |\n|---|---|\n| ab | 1 |", 7))

local bold_link = markdown.inline("**blog [#1](https://example.com/1)**")
check(
  "a link inside bold keeps both",
  "#1 https://example.com/1 true",
  ("%s %s %s"):format(bold_link[2].text, bold_link[2].link, tostring(bold_link[2].bold))
)
check(
  "a bare address ends before the full stop",
  "https://example.com/a",
  markdown.inline("https://example.com/a.")[1].link
)
check("only web addresses become links", "[x](file:///etc/passwd)", plain("[x](file:///etc/passwd)"))

-- What the bots wrote, when a file is given
if arg[1] then
  local f = assert(io.open(arg[1]))
  local text = f:read("*a")
  f:close()
  for limit = 20, 120 do
    plain(text, limit)
  end
  print("ok    every width from 20 to 120")
end
os.exit(failed == 0 and 0 or 1)
