import test from "node:test";
import assert from "node:assert/strict";
import { conflicts, selectionDraft, emptyBoard, newLibrary, parseSquads, place, positions, swap, writeSquads, SQUAD_KEY } from "./squadBuilder.ts";

test("search drafts keep pick order and pad only open slots without using excluded Nikkes", () => {
  assert.deepEqual(selectionDraft([9, 2], [5]), {slots:[9, 2, 9999, 9999, 9999], excluded:[5]});
  assert.deepEqual(selectionDraft([9, 2, 3, 4, 1], [])?.slots, [9, 2, 3, 4, 1]);
  for (const ids of [[], [5], [9999], [1, 1], [1, 2, 3, 4, 6, 7]]) {
    assert.equal(selectionDraft(ids, [5]), undefined);
  }
});

test("copy bookmarks, swap teams and slots without mutating the source", () => {
  const source = [5, 3, 4, 1, 2] as const;
  const rows = place(emptyBoard(), 4, source);
  const moved = swap(rows, 4, 0);
  assert.deepEqual(moved[0], source);
  assert.deepEqual(swap(moved, 0, 0, 0, 3)[0], [1, 3, 4, 5, 2]);
  const partial = swap(moved, 0, 2, 0, 4);
  assert.equal(partial[2][4], 5);
  assert.equal(partial[0][0], 9999);
  assert.deepEqual(rows[4], source);
  assert.equal(rows[0][0], 9999);
});
test("exclude only the target, ignore empty slots, detect duplicate slots and duplicate teams", () => {
  const rows = place(place(emptyBoard(), 1, [1,2,3,4,5]), 4, [2,3,3,9999,9999]);
  assert.deepEqual(positions(rows).get(3), [2,5,5]);
  assert.equal(positions(rows).has(9999), false);
  assert.deepEqual(conflicts([9999,9999,2,4,5], positions(rows,1)), [2]);
  assert.deepEqual(conflicts([1,1,8,9,10],positions(rows,1)),[1]);
  assert.deepEqual(positions(rows,4,1).get(3), [2,5]);
});
test("backups preserve unfinished, duplicate and ordered lineups, reject invalid replacements", () => {
  const data = newLibrary("A");
  data.sets.push({name:"B", rows:place(emptyBoard(), 1, [4,4,9999,3,2])});
  data.selected = 1;
  assert.deepEqual(parseSquads(JSON.stringify(data)),data);
  for (const invalid of [{...data,selected:2},{...data,version:2},{...data,sets:[data.sets[0],data.sets[0]]},
      {...data,sets:[{name:"A",rows:emptyBoard().slice(1)}]}]) {
    assert.throws(()=>parseSquads(JSON.stringify(invalid)));
  }
  data.sets[0].rows[4][3]=-1;
  assert.throws(()=>parseSquads(JSON.stringify(data)));
});
test("a stale edit cannot replace data saved in another tab", () => {
  const storage = new Map<string,string>();
  const io={getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>{ storage.set(k,v); }};
  assert.ok(writeSquads(io,null,newLibrary("A")));
  assert.equal(writeSquads(io,null,newLibrary("B")),false);
  assert.equal(parseSquads(storage.get(SQUAD_KEY)!).sets[0].name,"A");
});
