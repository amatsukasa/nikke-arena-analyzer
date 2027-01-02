import { articleIdPattern, isArticleLink, type ArticleDraft, type ArticleMark, type ArticleNode } from "./articles.ts";

export const format = "nikkeari.article.v1";
export const maxPackageBytes = 32 * 1024 * 1024;
const maxImageBytes = 10 * 1024 * 1024;
const maxImages = 30;

export function isArticlePackage(text: string) {
  // Ordinary text and rich HTML must still be handled by the editor.
  return /^\s*\{\s*"format"\s*:\s*"nikkeari\.article\./.test(text);
}

function expect(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid article package");
}
function record(value: unknown, keys: string[]): Record<string, unknown> {
  expect(value && typeof value === "object" && !Array.isArray(value));
  expect(Object.keys(value).every(key => keys.includes(key)));
  return value as Record<string, unknown>;
}
function mark(value: unknown): ArticleMark {
  const { type, attrs } = record(value, ["type", "attrs"]);
  if (type === "bold" && attrs === undefined) return { type };
  const { href } = record(attrs, ["href"]);
  expect(type === "link" && typeof href === "string" && isArticleLink(href));
  return { type, attrs: { href } };
}

function imageBlob(src: string): Blob {
  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(src);
  expect(prefix && src.length <= 4 * Math.ceil(maxImageBytes / 3) + prefix[0].length);
  const encoded = src.slice(prefix[0].length);
  expect(encoded.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(encoded));
  const decoded = atob(encoded);
  expect(decoded.length <= maxImageBytes && btoa(decoded) === encoded);
  const kind = prefix[1];
  const valid = kind === "png" ? decoded.startsWith("\x89PNG\r\n\x1a\n")
    : kind === "jpeg" ? decoded.startsWith("\xff\xd8\xff")
    : decoded.startsWith("RIFF") && decoded.slice(8, 12) === "WEBP";
  expect(valid);
  return new Blob([Uint8Array.from(decoded, c => c.charCodeAt(0))], { type: "image/" + kind });
}

export type ImportPlan = {
  title: string;
  kind: ArticleDraft["kind"];
  images: Blob[];
  placements: number;
  bytes: number;
  // Resolve references only after every upload succeeds. No embedded data goes into the editor.
  materialize: (ids: string[]) => ArticleDraft;
};

export function parseArticlePackage(input: string): ImportPlan {
  expect(input.length <= maxPackageBytes && new Blob([input]).size <= maxPackageBytes);
  const data = record(JSON.parse(input.trim()), ["format", "kind", "title", "body"]);
  const { kind, title } = data;
  expect(data.format === format && (kind === "season" || kind === "guide"));
  expect(typeof title === "string" && title.trim() && title.length <= 200);
  const images: Blob[] = [];
  const indexes = new Map<string, number>();
  let placements = 0, nodes = 0, textSize = 0;

  function parse(value: unknown, parent: string, depth: number): ArticleNode {
    expect(++nodes <= 4000 && depth <= 18);
    const { type, content, attrs, text, marks } = record(value, ["type", "content", "attrs", "text", "marks"]);
    expect(typeof type === "string");
    if (parent === "paragraph" || parent === "heading") {
      if (type === "hardBreak") return { type };
      expect(type === "text" && typeof text === "string" && text.length > 0);
      textSize += text.length;
      expect(textSize <= 100000);
      if (marks === undefined) return { type, text };
      expect(Array.isArray(marks) && marks.length <= 2);
      const safe = marks.map(mark);
      expect(new Set(safe.map(m => m.type)).size === safe.length);
      return { type, text, marks: safe };
    }
    if (parent === "root") expect(type === "doc");
    else if (parent === "bulletList") expect(type === "listItem");
    else expect(["paragraph", "heading", "bulletList", "articleImage"].includes(type));
    if (type === "articleImage") {
      expect(++placements <= maxImages && parent === "doc");
      const { src, caption = "" } = record(attrs, ["src", "caption"]);
      expect(typeof src === "string" && typeof caption === "string" && caption.length <= 300);
      if (!indexes.has(src)) {
        indexes.set(src, images.length);
        images.push(imageBlob(src));
      }
      return { type, attrs: { index: indexes.get(src), caption } };
    }
    const inline = type === "paragraph" || type === "heading";
    const list = content === undefined && inline ? [] : content;
    expect(Array.isArray(list) && list.length <= 1000 && (inline || list.length > 0));
    const children = list.map(n => parse(n, type, depth + 1));
    if (type === "listItem") expect(children[0].type === "paragraph");
    if (type === "heading") expect(record(attrs, ["level"]).level === 2);
    return { type, ...(type === "heading" ? { attrs: { level: 2 } } : {}), content: children };
  }

  const body = parse(data.body, "root", 0);
  expect(images.length || textSize);
  return {
    title: title.trim(), kind, images, placements,
    bytes: images.reduce((sum, image) => sum + image.size, 0),
    materialize(ids) {
      expect(ids.length === images.length && ids.every(id => articleIdPattern.test(id)));
      const content = body.content!.map(node => node.type === "articleImage"
        ? { type: node.type, attrs: { imageId: ids[Number(node.attrs!.index)], caption: node.attrs!.caption } }
        : node);
      return { title: title.trim(), kind, championship_id: null, character_ids: [], body: { type: "doc", content } };
    },
  };
}

// A retry receives the same completed list, so it starts at the failed image.
export async function uploadArticlePackage(
  plan: ImportPlan, completed: string[],
  upload: (blob: Blob, index: number) => Promise<string>,
  progress: (count: number) => void,
) {
  while (completed.length < plan.images.length) {
    const index = completed.length;
    const id = await upload(plan.images[index], index);
    expect(typeof id === "string" && articleIdPattern.test(id));
    completed.push(id);
    progress(completed.length);
  }
  return plan.materialize(completed);
}
