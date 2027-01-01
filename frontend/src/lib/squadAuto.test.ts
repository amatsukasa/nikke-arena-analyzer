import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyBoard, positions } from "./squadBuilder.ts";
import { compositionKey, fullBoard, generate, lockBoard, rank, readSharedBoard, squadPath, validRow, type RequestPlan } from "./squadAuto.ts";

const pool = Array.from({ length: 6 }, (_,i)=>[5,2,4,3,1].map(n=>n+5*i));
const first = pool.slice(0,5);
const plan:RequestPlan = {pool:first, metrics:{}, fixed:emptyBoard(), priority:"balance"};
const stats = (row:number[],win_count:number,total_matches:number,adoption_rate:number) =>
  ({canonical_id:compositionKey(row),win_count,total_matches,adoption_rate});

test("Prefer five whole teams over a high-scoring team blocking all five",()=>{
  const blocker = first.map(r=>r[0]);
  const m=stats(blocker,100,100,100);
  const result=generate({...plan,pool:[blocker,...first],metrics:{[m.canonical_id]:m}});
  assert.deepEqual(result.rows,first);
  assert.ok(fullBoard(result.rows));
  assert.equal(result.limited,false);
});
test("Fixed positions survive rerolls and do not have to be bookmarked",()=>{
  const fixed=lockBoard(first,[1,4]);
  const rows=generate({...plan,pool:[pool[0],pool[2],pool[3],pool[5]],fixed,previous:first}).rows;
  assert.deepEqual(rows[1],first[1]);
  assert.deepEqual(rows[4],first[4]);
  assert.ok(fullBoard(rows));
  assert.deepEqual(rows[3],pool[5]);
  assert.throws(()=>generate({...plan,fixed:[...first.slice(0,4),first[0]]}));
});
test("Reordering squads alone is not an alternative",()=>{
  const result=generate({...plan,previous:[...first].reverse()});
  assert.ok(result.repeated);
  assert.ok(fullBoard(result.rows));
  assert.equal(generate({...plan,pool,previous:first}).repeated,false);
});
test("Ignore incomplete, repeated and malformed teams and exclude only occupied IDs",()=>{
  const rows=generate({...plan,pool:[...first.slice(0,4),first[0],[1,2],[0,22,23,24,25],[21,22,23,24,9999],[21,22,23,24,24]]}).rows;
  assert.equal(rows.filter(validRow).length,4);
  assert.deepEqual([...positions(rows).keys()],first.slice(0,4).flat());
  assert.throws(()=>squadPath(rows));
  assert.ok(generate(plan,2).limited);
});
test("Popularity, smoothed win rate and balanced ranking use composition keys",()=>{
  const a=stats(pool[0],1,1,95),b=stats(pool[1],70,100,2);
  assert.ok(rank(a,"wins")<rank(b,"wins"));
  assert.ok(rank(a,"usage")>rank(b,"usage"));
  assert.equal(rank(b,"balance"),.6*74/108+.25*.02+.15*100/120);
  const metrics={[a.canonical_id]:a,[b.canonical_id]:b};
  assert.deepEqual(generate({...plan,metrics,priority:"usage"}).rows[0],pool[0]);
  assert.deepEqual(generate({...plan,metrics,priority:"wins"}).rows[0],pool[1]);
});
test("Share URL contains only the tab and versioned 25 positions, rejects invalid input",()=>{
  const query=new URL(squadPath(first),"https://example.org").searchParams;
  assert.deepEqual([...query.keys()],["tab","squad"]);
  const value=query.get("squad")!;
  assert.deepEqual(readSharedBoard(value),first);
  for(const v of [null,value+"-1",value.replace("1.","2."),value.replace("5-","2-"),value.replace("5-","9999-"),"1.3-4"])assert.equal(readSharedBoard(v),null);
});
