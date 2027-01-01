import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyBoard, positions } from "./squadBuilder.ts";
import { allowed, exclusionIds, compositionKey, fullBoard, generate, lockBoard, rank, readSharedBoard, squadPath, validRow, type RequestPlan } from "./squadAuto.ts";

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

test("Zero bookmarks can produce 25 distinct Nikkes from tournament teams in each mode",()=>{
  const a=stats(pool[0],5,20,99), b=stats(pool[1],18,20,5);
  const metrics={[a.canonical_id]:a,[b.canonical_id]:b};
  for(const priority of ["balance","wins","usage"] as const){
    const result=generate({...plan,priority,metrics,pool:[],supplement:pool});
    assert.ok(fullBoard(result.rows));
    assert.deepEqual(result.supplemented,[0,1,2,3,4]);
    assert.deepEqual(result.rows[0],priority==="usage"?pool[0]:pool[1]);
  }
});

test("Preserve bookmark order and maximize saved teams before strength, even on reroll",()=>{
  const other=stats(pool[5],100,100,99);
  const input={...plan,pool:first.slice(0,4),supplement:[...pool.map(r=>[...r].reverse()),pool[5]],
    metrics:{[other.canonical_id]:other}};
  const chosen=generate(input);
  assert.deepEqual(chosen.rows.slice(0,4),first.slice(0,4));
  assert.deepEqual(chosen.supplemented,[4]);
  assert.deepEqual(chosen.rows[4],[...pool[5]].reverse());
  const reroll=generate({...input,previous:chosen.rows});
  assert.deepEqual(reroll.rows.slice(0,4),first.slice(0,4));
  assert.deepEqual(reroll.rows[4],[...pool[4]].reverse());
  assert.equal(generate({...plan,supplement:pool,previous:first}).repeated,true);
});

test("Skip a blocking bookmark to finish five, but never replace a locked row",()=>{
  const blocker=first.map(row=>row[0]);
  const input={...plan,pool:[blocker,first[0]],supplement:first};
  const chosen=generate(input);
  assert.deepEqual(chosen.rows,first);
  assert.deepEqual(chosen.supplemented,[1,2,3,4]);
  const fixed=emptyBoard();
  fixed[3]=blocker;
  const partial=generate({...input,fixed});
  assert.deepEqual(partial.rows,fixed);
  assert.deepEqual(partial.supplemented,[]);
});

test("Fill only open positions and reject placeholder or duplicate Team Search members",()=>{
  const fixed=lockBoard(first,[0,1,3,4]);
  const invalid=[[0,2,3,4,5],[11,12,13,14,9999],[11,12,13,14,14]];
  const result=generate({...plan,pool:[],supplement:[...invalid,...first],fixed});
  assert.deepEqual(result.rows,first);
  assert.deepEqual(result.supplemented,[2]);
  assert.deepEqual(generate({...plan,pool:[],supplement:invalid,fixed}).rows,fixed);
});

test("Find a complete seed even if a crowded first branch hits the search limit",()=>{
  const blockers=Array.from({length:200},(_,i)=>[1,6,11,16,100+i]);
  const result=generate({...plan,pool:blockers,supplement:first},250);
  assert.ok(fullBoard(result.rows));
  assert.ok(result.limited);
});

test("Exclusions survive storage, filter both pools and release conflicting locks",()=>{
  const excluded=new Set(exclusionIds(JSON.stringify([1,1,9999,0,"2",null,-1])));
  assert.deepEqual([...excluded],[1]);
  assert.deepEqual(exclusionIds("corrupt"),[]);
  const keep=(row:readonly number[])=>allowed(row,excluded);
  const fixed=lockBoard(first,[0,1].filter(i=>keep(first[i])));
  const {rows}=generate({...plan,fixed,pool:first.filter(keep),supplement:pool.filter(keep)});
  assert.ok(fullBoard(rows));
  assert.deepEqual(rows[1],first[1]);
  assert.ok(!rows.flat().includes(1));
});
