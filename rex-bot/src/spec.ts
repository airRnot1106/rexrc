export type Node = { type: string; props: Record<string, unknown>; children: Node[] };
export type Part = { kind: "text"; text: string } | { kind: "ui"; root: Node };

type Check = (value: unknown) => boolean;

const text: Check = (v) => typeof v === "string" || typeof v === "number";
const tone: Check = (v) => ["neutral", "info", "success", "warning", "danger"].includes(v as string);
const url: Check = (v) => typeof v === "string" && /^https?:\/\/\S+$/.test(v);
const list = (item: Check): Check => (v) => Array.isArray(v) && v.every(item);
const shape = (needs: Record<string, Check>, may: Record<string, Check> = {}): Check => (v) => {
  if (typeof v !== "object" || v === null) return false;
  const given = v as Record<string, unknown>;
  return (
    Object.entries(needs).every(([key, check]) => check(given[key])) &&
    Object.entries(may).every(([key, check]) => given[key] === undefined || given[key] === null || check(given[key]))
  );
};

const COMPONENTS: Record<string, Check> = {
  Stack: shape({}),
  Card: shape({ title: text }, { tone, badge: text }),
  Stats: shape({ items: list(shape({ label: text, value: text }, { tone })) }),
  Text: shape({ text }),
  KeyValue: shape({ items: list(shape({ label: text, value: text })) }),
  List: shape({ items: list(text) }),
  Links: shape({ items: list(shape({ label: text, url }, { note: text })) }),
  Callout: shape({ text }, { title: text, tone }),
  Code: shape({ text }),
  Table: shape({ columns: list(text), rows: list(list(text)) }),
};

const PARENTS = ["Stack", "Card"];
const MAX_ELEMENTS = 200;

function clean(value: unknown, key = ""): unknown {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const printable = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
    return key === "text" ? printable : printable.replace(/\s+/g, " ").trim();
  }
  if (Array.isArray(value)) return value.map((item) => clean(item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, clean(v, k)]),
  );
}

export function toTree(spec: unknown): Node {
  const { root, elements } = (spec ?? {}) as { root?: unknown; elements?: Record<string, unknown> };
  if (typeof root !== "string" || typeof elements !== "object" || elements === null) throw new Error("a spec needs root and elements");
  let count = 0;
  const build = (key: unknown, above: readonly unknown[]): Node => {
    if (typeof key !== "string" || !Object.hasOwn(elements, key)) throw new Error(`no such element: ${key}`);
    if (above.includes(key)) throw new Error(`${key} holds itself`);
    if (++count > MAX_ELEMENTS) throw new Error("too many elements");
    const { type, props = {}, children = [] } = elements[key] as { type?: unknown; props?: unknown; children?: unknown };
    if (typeof type !== "string" || !Object.hasOwn(COMPONENTS, type)) throw new Error(`no such component: ${type}`);
    if (!COMPONENTS[type]?.(props)) throw new Error(`${key}: the props do not fit ${type}`);
    if (!Array.isArray(children) || (children.length > 0 && !PARENTS.includes(type))) throw new Error(`${key} cannot have these children`);
    return { type, props: clean(props) as Record<string, unknown>, children: children.map((child) => build(child, [...above, key])) };
  };
  return build(root, []);
}

export function toParts(message: string): Part[] {
  const parts: Part[] = [];
  const addText = (piece: string) => {
    const last = parts.at(-1);
    if (last?.kind === "text") last.text += piece;
    else if (piece.trim() !== "") parts.push({ kind: "text", text: piece });
  };
  let from = 0;
  for (const fence of message.matchAll(/^```json-render[^\n]*\n(.*?)^```[ \t]*$\n?/gms)) {
    addText(message.slice(from, fence.index));
    from = fence.index + fence[0].length;
    try {
      parts.push({ kind: "ui", root: toTree(JSON.parse(fence[1] ?? "")) });
    } catch {
      addText(fence[0]);
    }
  }
  addText(message.slice(from));
  return parts.map((part) => (part.kind === "text" ? { ...part, text: part.text.trim() } : part));
}
