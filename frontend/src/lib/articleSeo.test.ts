import test from "node:test";
import assert from "node:assert/strict";
import { articleCover, descriptionOf, origin, relatedTo, safeJsonLd } from "./articleSeo.ts";
import type { ArticlePreview } from "./articles.ts";

test("article descriptions keep readable text and do not split emoji", () => {
  const text = "編".repeat(135) + "🌸続き";
  assert.equal(descriptionOf({content: [
    {type: "heading", content: [{type:"text", text:"Heading"}]},
    {type: "paragraph", content: [{type:"text", text:"a"}, {type:"hardBreak"}, {type:"text", text:"b"}]},
    {type: "paragraph", content: [{type:"text", text}]},
  ]}), "a b " + "編".repeat(135) + "🌸");
});

test("JSON-LD cannot end its script early and retains the original headline", () => {
  const obj = { headline: "</script><script>test</script>" };
  const output = safeJsonLd(obj);
  assert.equal(output.includes("<"), false);
  assert.deepEqual(JSON.parse(output), obj);
});

test("preview image uses an article asset or the common cover", () => {
  const id = "63067356-b98f-44e4-9450-13644561ef2c";
  const body = (imageId: string) => ({content: [{type:"articleImage", attrs:{ imageId }}]});
  assert.equal(articleCover(body(id)), origin + "/api/articles/images/" + id);
  assert.equal(articleCover(body("../other")), origin + "/article-cover");
});

test("related links favor the same season, then kind, maintaining publication order", () => {
  const row = (id: string, season: number | null): ArticlePreview => ({
    id, championship_id:season, title:id, kind:season === null ? "guide" : "season",
    excerpt:"", published_at:"", updated_at:"",
  });
  const current = row("self",1);
  const items = [current,row("guide",null),row("other",2),row("same",1),row("older",2)];
  assert.deepEqual(relatedTo(current,items).map(a=>a.id), ["same","other","older"]);
  assert.equal(items[0],current);
});
