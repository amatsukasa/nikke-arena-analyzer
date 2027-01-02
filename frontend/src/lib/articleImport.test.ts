import assert from "node:assert/strict";
import test from "node:test";
import { format, isArticlePackage, parseArticlePackage, uploadArticlePackage } from "./articleImport.ts";

const a = "859b3611-3e7c-4af1-91f4-515d0a116a70";
const b = "2430891b-914a-4094-9a6d-d7877a527ffe";
const text = { type: "text", text: "保存", marks: [{ type: "bold" }, { type: "link", attrs: { href: "/?tab=bookmarks" } }] };
const paragraph = { type: "paragraph", content: [text] };
const image = (caption: string, bytes = "a") => ({
  type: "articleImage", attrs: { src: "data:image/jpeg;base64," + btoa("\xff\xd8\xff" + bytes), caption },
});
function pack(content: unknown[], other = {}) {
  return JSON.stringify({ format, kind: "guide", title: "例", body: { type: "doc", content }, ...other });
}

test("recognize the package only, preserving ordinary paste", () => {
  assert.equal(isArticlePackage("普通の原稿"), false);
  assert.equal(isArticlePackage('{"title":"x"}'), false);
  assert.equal(isArticlePackage(" \n" + pack([paragraph])), true);
  assert.equal(isArticlePackage(pack([paragraph], {format:"nikkeari.article.v2"})), true);
  assert.throws(() => parseArticlePackage(pack([paragraph], {format:"nikkeari.article.v2"})));
});

test("preserve text marks, headings, lists, image order and separate captions", async () => {
  const heading = { type: "heading", attrs: { level: 2 }, content: [text] };
  const list = { type: "bulletList", content: [{ type: "listItem", content: [paragraph] }] };
  const plan = parseArticlePackage(pack([heading, image("first"), list, image("second")]));
  assert.equal(plan.images.length, 1);
  assert.equal(plan.placements, 2);
  assert.equal(plan.bytes, 4);
  let calls = 0;
  const draft = await uploadArticlePackage(plan, [], async () => { calls++; return a; }, () => {});
  assert.equal(calls, 1);
  assert.deepEqual(draft.body.content, [heading, { type: "articleImage", attrs: { imageId: a, caption:"first" } },
    list, { type: "articleImage", attrs: { imageId: a, caption:"second" } }]);
  assert.equal(JSON.stringify(draft).includes("base64"), false);
});

test("stop on failure and retry only unfinished uploads", async () => {
  const plan = parseArticlePackage(pack([image("one"), image("two","b")]));
  const calls: number[] = [], ids: string[] = [], progress: number[] = [];
  const send = async (_: Blob, index: number) => {
    calls.push(index);
    if (calls.length === 2) throw Error("offline");
    return index ? b : a;
  };
  const run = () => uploadArticlePackage(plan, ids, send, n => progress.push(n));
  await assert.rejects(run(), /offline/);
  assert.deepEqual(ids, [a]);
  assert.throws(() => plan.materialize(ids));
  const draft = await run();
  assert.deepEqual(calls, [0, 1, 1]);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(draft.body.content?.[1].attrs?.imageId, b);
});

test("season import intentionally leaves the championship to the editor", () => {
  const draft = parseArticlePackage(pack([paragraph], {kind:"season"})).materialize([]);
  assert.equal(draft.kind, "season");
  assert.equal(draft.championship_id, null);
  assert.equal(draft.reference_scope, undefined);
});

test("reject remote or forged image references, unsafe links, oversized or malformed input", () => {
  for (const node of [
    {type:"articleImage", attrs:{src:"https://outside.invalid/image.png"}},
    {type:"articleImage", attrs:{imageId:a}},
    {type:"articleImage", attrs:{src:"data:image/png;base64,QUJD"}},
    {type:"paragraph", content:[{...text, marks:[{type:"link",attrs:{href:"javascript:alert(1)"}}]}]},
    {type:"paragraph", content:[{...text, text:"x".repeat(100001)}]},
    {type:"script"}, {type:"listItem"}, image("x".repeat(301)),
  ]) assert.throws(() => parseArticlePackage(pack([node])));
  assert.throws(() => parseArticlePackage(pack(Array(31).fill(image("")))));
  assert.throws(() => parseArticlePackage(pack([paragraph], { publish:true })));
  assert.throws(() => parseArticlePackage(pack([paragraph], { title:" " })));
  assert.throws(() => parseArticlePackage(pack([], { kind:"unknown" })));
});
