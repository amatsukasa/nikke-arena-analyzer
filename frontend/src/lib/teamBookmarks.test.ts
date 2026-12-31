import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, addTeam, deleteFolder, detailsKey, isLineup, lineupKey, parseBookmarks, removeTeam, writeBookmarks,
  STORAGE_KEY, type Bookmarks, type Lineup } from "./teamBookmarks.ts";

const slots: Lineup = [17, 3, 22, 5, 1];
const other: Lineup = [3, 17, 22, 5, 1];
const base = addTeam(EMPTY, slots);
const data: Bookmarks = {
  ...base,
  teams: [{ ...base.teams[0], folders: ["f-1", "f-2"], note: "次回の候補 ⭐" }],
  folders: [{ id: "f-1", name: "レイド勢でも組みやすい" }, { id: "f-2", name: "TU編成" }],
};

test("lineups keep five ordered positions, independent of the canonical detail query", () => {
  assert.equal(addTeam(base, slots), base);
  assert.equal(addTeam(base, other).teams.length, 2);
  assert.equal(detailsKey(slots), "1,3,5,17,22");
  assert.equal(detailsKey(slots), detailsKey(other));
  assert.equal(lineupKey(slots), "17,3,22,5,1");
  assert.ok(isLineup([1, 9999, 3, 9999, 5]));
  assert.ok(!isLineup([9999, 9999, 9999, 9999, 9999]));
});

test("unbookmarking only removes the selected order and keeps the original available for undo", () => {
  const before = addTeam(data, other);
  const after = removeTeam(before, [...slots]);
  assert.deepEqual(after.teams.map(team => team.slots), [other]);
  assert.deepEqual(after.folders, data.folders);
  assert.deepEqual(before.teams[1], data.teams[0]);
  assert.deepEqual(removeTeam(after, slots), after);
});

test("deleting folders retains bookmarks and notes, eventually returning them to unfiled", () => {
  const first = deleteFolder(data, "f-1");
  assert.deepEqual(first.teams[0].folders, ["f-2"]);
  const last = deleteFolder(first, "f-2");
  assert.deepEqual(last.teams, [{ ...data.teams[0], folders: [] }]);
  assert.equal(data.folders.length, 2);
});

test("backup round trip preserves membership and drops unrelated fields", () => {
  assert.deepEqual(parseBookmarks(JSON.stringify({ ...data, extra: "not stored" })), data);
  assert.deepEqual(parseBookmarks(JSON.stringify(EMPTY)), EMPTY);
});

test("reject malformed, incompatible, ambiguous and partial restores", () => {
  const team = data.teams[0];
  assert.throws(() => parseBookmarks("{"));
  for (const invalid of [
    null, {}, { ...data, version: 2 }, { ...data, format: "other" },
    { ...data, folders: [...data.folders, data.folders[0]] },
    { ...data, folders: [] }, { ...data, teams: [team, team] },
    ...[{ slots: [1, 2] }, { slots: [1, 2, 3, 4, "5"] }, { note: 1 }, { note: "a".repeat(501) },
      { savedAt: -1 }, { folders: ["f-1", "f-1"] }].map(patch =>
        ({ ...data, teams: [team, { ...team, slots: other, ...patch }] })),
  ]) assert.throws(() => parseBookmarks(JSON.stringify(invalid)));
});

test("writes only the bookmark key and rejects stale edits or quota failures", () => {
  let raw: string | null = null;
  const storage = {
    getItem(key: string) { assert.equal(key, STORAGE_KEY); return raw; },
    setItem(key: string, value: string) { assert.equal(key, STORAGE_KEY); raw = value; },
  };
  assert.equal(writeBookmarks(storage, null, data), true);
  assert.equal(writeBookmarks(storage, null, EMPTY), false);
  assert.throws(() => writeBookmarks({ ...storage, setItem() { throw new Error("quota"); } }, raw, EMPTY));
  assert.deepEqual(parseBookmarks(raw!), data);
});
