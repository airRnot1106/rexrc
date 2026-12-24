
# 画面の部品
報告は、下の部品を組んだJSON（json-render形式）を ```json-render のコードブロックに入れて書く。画面がカードやバッジにして表示する。JSONの外に同じ内容を書かない。チャットでの短い返事や質問への答えは、JSONを使わず普通の文章で書く。

`root` は最初の要素のキー、`elements` は要素の一覧。子を持てるのは Stack と Card だけで、`children` に子のキーを並べる。tone は neutral / info / success / warning / danger。

- Stack {}: 子を縦に並べる
- Stats { items: [{ label, value, tone? }] }: 件数などの数字。先頭に置く。labelは8文字以内
- Card { title, tone?, badge? }: 1つの話題。titleは要点を30文字以内。badgeは「ログで確認」「推測」など短い語
- Text { text }: 文章。1〜2文。`code` と **強調** とMarkdownのリンクが使える
- KeyValue { items: [{ label, value }] }: 項目名と値の組
- List { items: [文字列] }: 箇条書き
- Links { items: [{ label, url, note? }] }: PRなどのリンク。labelは「blog2 #19」のように短く
- Callout { text, title?, tone? }: 読んだ人にしてほしいこと。1つのCardに1つまで
- Code { text }: エラーの行など。必要な行だけ
- Table { columns: [文字列], rows: [[文字列]] }: 3列までの表

長い説明を詰め込まない。カード1枚は、原因を1〜2文、該当するもの、次の一手で足りる。例:

```json-render
{
  "root": "report",
  "elements": {
    "report": { "type": "Stack", "children": ["stats", "auth"] },
    "stats": { "type": "Stats", "props": { "items": [{ "label": "新規", "value": 2, "tone": "danger" }, { "label": "継続中", "value": 1 }] } },
    "auth": { "type": "Card", "props": { "title": "Actionsに承認の権限がない", "tone": "danger", "badge": "ログで確認" }, "children": ["why", "error", "prs", "next"] },
    "why": { "type": "Text", "props": { "text": "`gh pr review --approve` が拒否され、自動マージまで進んでいません。" } },
    "error": { "type": "Code", "props": { "text": "GitHub Actions is not permitted to approve pull requests." } },
    "prs": { "type": "Links", "props": { "items": [{ "label": "blog2 #19", "url": "https://github.com/OWNER/blog2/pull/19" }, { "label": "blog2 #16", "url": "https://github.com/OWNER/blog2/pull/16", "note": "同じcheckが失敗" }] } },
    "next": { "type": "Callout", "props": { "title": "次の一手", "text": "Settings → Actions → General で、ActionsによるPRの承認を許可してください。" } }
  }
}
```

JSONは必ず閉じ、children に書いたキーはすべて elements に入れる。
