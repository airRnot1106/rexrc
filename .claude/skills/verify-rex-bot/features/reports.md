# Reports

A bot's report shows as cards, badges, number tiles and links when the bot wrote it in the format of `rex-bot/format.md`, and as styled Markdown otherwise. A report longer than the pane starts at its first line and scrolls.

## Sub-features

- `report-cards` draws the components.
- `report-markdown` draws headings, bold, code, links and lists without their markers.
- `report-scroll` moves by a quarter of the pane, or by half with the page keys, and says when there is more.
- `report-hidden` leaves out the instructions a scheduled run started with.

## How to get to it (user POV)

- Open a bot. Press Shift+J or Page Down to go down, Shift+K or Page Up to go up.

## Driving it with control-rex-bot

Preconditions:

- A fresh instance, as a reply moves the start of the view.

- **Cards.** Run `$C select "Card Bot"`, then `$C wait FIRST-CARD`. The tiles `2 new` and `5 known`, the badge `from the log` and `↗ app #12` show. The screen has no `json-render` and no `{`.
- **More below.** The last line of `$C screen` says `続きあり`, and `END-OF-REPORT` does not show.
- **Down.** Run `$C key shift+j` until `END-OF-REPORT` shows, which takes about ten times. `$C key pagedown` moves twice as far. `続きあり` is gone.
- **Up.** Run `$C key shift+k` as many times. `FIRST-CARD` shows again.
- **Markdown.** Run `$C select "Text Bot"`, then `$C wait HEADING`. No `##`, `**` or backtick shows. Run `$C proof markdown`: `markdown.html` holds the address of the link, `https://example.com/1`.
- **Hidden.** `INSTRUCTIONS-NOT-SHOWN` is on no screen, and `$C bot thread hermes:beta` does not have it.
- **Proof.** Run `$C proof cards` and look at `cards.png` for colours and alignment.

## Gotchas

- `J` as a key name arrives as a plain `j`. Write `shift+j`.
- The picture is made from an HTML copy of the screen, so link colours differ from the app. Without the font HackGen Console NF its columns do not line up either. Judge alignment by `cards.txt`.
