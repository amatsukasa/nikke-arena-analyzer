import assert from "node:assert/strict";
import { test } from "node:test";
import { postIntent, shareDate, shareImage, sharePath, shareRate, validTeamToken } from "./teamShare.ts";

const example = "1.7-8.32-34-33-47-52.all.30-56-15-33.29978585." + "a".repeat(43);

test("shared page and image use the identical ordered token", () => {
  assert.ok(validTeamToken(example));
  assert.equal(sharePath(example), "/share/" + example);
  assert.equal(shareImage(example), "/api/team-share?token=" + example);
  for (const value of ["", "../", example + "/other", example + "?note=abc", example.repeat(40)]) {
    assert.equal(validTeamToken(value), false);
  }
});

test("post composer keeps a share URL separate from editable text", () => {
  const link = "https://nikkeari.cc" + sharePath(example);
  const text = "おすすめ 53.6% & #NIKKE";
  const target = new URL(postIntent(link, text));
  assert.equal(target.searchParams.get("url"), link);
  assert.equal(target.searchParams.get("text"), text);
  assert.equal(shareRate(null), "—");
  assert.equal(shareRate(0), "0%");
  assert.equal(shareDate(Date.UTC(2026, 11, 31, 15, 6)), "2026-12-31 15:06 UTC");
});
