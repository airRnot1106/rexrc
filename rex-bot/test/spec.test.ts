import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { toParts, toTree } from "../src/spec.ts";

const fence = (spec: unknown) => `\`\`\`json-render\n${JSON.stringify(spec, null, 1)}\n\`\`\`\n`;
const text = (props: object) => ({ root: "a", elements: { a: { type: "Text", props } } });

describe("a message with UI in it", () => {
  it("is split into prose and trees, in order", () => {
    const spec = { root: "a", elements: { a: { type: "Card", props: { title: "T" }, children: ["b"] }, b: { type: "Text", props: { text: "x" } } } };
    assert.deepEqual(toParts(`before\n\n${fence(spec)}\nafter`), [
      { kind: "text", text: "before" },
      { kind: "ui", root: { type: "Card", props: { title: "T" }, children: [{ type: "Text", props: { text: "x" }, children: [] }] } },
      { kind: "text", text: "after" },
    ]);
  });

  it("keeps a fence that cannot be drawn as text", () => {
    for (const broken of ["```json-render\n{oops\n```", fence(text({})), "```json-render\n{}"]) {
      const parts = toParts(`before\n${broken}`);
      assert.equal(parts.length, 1);
      assert.match((parts[0] as { text: string }).text, /^before\n```json-render/);
    }
  });

  it("leaves other fences alone", () => {
    assert.deepEqual(toParts("```json\n{}\n```"), [{ kind: "text", text: "```json\n{}\n```" }]);
  });
});

describe("a spec", () => {
  it("is refused when an element is missing, holds itself, or is not in the catalog", () => {
    const stack = (children: string[], more = {}) => ({ root: "a", elements: { a: { type: "Stack", children }, ...more } });
    assert.throws(() => toTree(stack(["b"])), /no such element/);
    assert.throws(() => toTree(stack(["constructor"])), /no such element/);
    assert.throws(() => toTree(stack(["a"])), /holds itself/);
    assert.throws(() => toTree(stack(["b"], { b: { type: "Button", props: {} } })), /no such component/);
    assert.throws(() => toTree(null), /root and elements/);
  });

  it("is refused when it links to anything but the web", () => {
    const links = (url: string) => ({ root: "a", elements: { a: { type: "Links", props: { items: [{ label: "x", url }] } } } });
    assert.equal(toTree(links("https://example.com")).type, "Links");
    assert.throws(() => toTree(links("file:///etc/passwd")), /do not fit/);
  });

  it("is cleaned of what would break a line", () => {
    const items = [{ label: "a\nb", value: 3, tone: null }];
    assert.deepEqual(toTree({ root: "a", elements: { a: { type: "Stats", props: { items } } } }).props, { items: [{ label: "a b", value: "3" }] });
    assert.deepEqual(toTree(text({ text: "a\u001b[31m\nb" })).props, { text: "a[31m\nb" });
  });

  it("is refused when it grows without end", () => {
    const elements: Record<string, object> = { z: { type: "Text", props: { text: "x" } } };
    for (let i = 0; i < 12; i++) elements[`s${i}`] = { type: "Stack", children: i === 11 ? ["z"] : [`s${i + 1}`, `s${i + 1}`] };
    assert.throws(() => toTree({ root: "s0", elements }), /too many/);
  });

  it("is what the bots are shown as an example", () => {
    const format = readFileSync(new URL("../format.md", import.meta.url), "utf8");
    assert.deepEqual(toParts(format).map((part) => part.kind), ["text", "ui", "text"]);
  });
});
