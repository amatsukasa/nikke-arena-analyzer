import { emptyBoard, EMPTY_SLOT, type Board } from "./squadBuilder.ts";

export type Priority = "balance" | "wins" | "usage";
export type Metric = {
  canonical_id:string; win_count:number; total_matches:number;
  adoption_rate:number; composition_best_result?:string|null;
};
export type Metrics = Record<string, Metric>;
export type RequestPlan = {
  pool: (readonly number[])[];
  metrics: Metrics;
  priority: Priority;
  fixed: Board;
  previous?: Board;
};
export type Plan = {rows: Board; limited:boolean; repeated:boolean};
export const compositionKey = (row:readonly number[]) => [...row].sort((a,b)=>a-b).join(",");
export function validRow(row:readonly number[]) {
  return row.length===5 && new Set(row).size===5 && row.every(id=>Number.isInteger(id)&&id>0&&id<=2147483647&&id!==EMPTY_SLOT);
}
export function fullBoard(rows:Board) {
  return rows.length===5 && rows.every(validRow) && new Set(rows.flat()).size===25;
}
export function squadPath(rows:Board) {
  if(!fullBoard(rows)) throw new Error("Incomplete squad");
  return "/?tab=builder&squad=1."+rows.flat().join("-");
}
export function readSharedBoard(value:string|null):Board|null {
  if(!value || value.length>280 || !/^1\.[1-9]\d{0,9}(?:-[1-9]\d{0,9}){24}$/.test(value))return null;
  const ids=value.slice(2).split("-").map(Number);
  const board=Array.from({length:5},(_,i)=>ids.slice(i*5,i*5+5));
  return fullBoard(board)?board:null;
}

// Eight prior rounds split evenly dampen small samples. No history is a fallback.
export function rank(metric: Metric|undefined, priority:Priority) {
  if(!metric)return 0;
  const {total_matches:n,win_count:w,adoption_rate:rate}=metric;
  const wins=n?(w+4)/(n+8):0;
  const usage=rate/100;
  if(priority==="usage")return usage;
  if(priority==="wins")return wins;
  return .6*wins+.25*usage+.15*n/(n+20);
}

export function generate(plan:RequestPlan, budget=1500000): Plan {
  const {fixed,priority,metrics,previous}=plan;
  const reserved=fixed.flat().filter(id=>id!==EMPTY_SLOT);
  const used=new Set(reserved);
  if(used.size!==reserved.length || fixed.length!==5 ||
    fixed.some(row=>row.length!==5 || (!validRow(row)&&row.some(id=>id!==EMPTY_SLOT))))throw new Error("Bad lock");
  const open=fixed.flatMap((row,i)=>row[0]===EMPTY_SLOT?[i]:[]);
  const unique=new Set<string>();
  const choices=plan.pool.flatMap(row=>{
    if(!validRow(row)||row.some(id=>used.has(id)))return [];
    const key=row.join(",");
    if(unique.has(key))return [];
    unique.add(key);
    return [{row,key,score:rank(metrics[compositionKey(row)],priority)}];
  }).sort((a,b)=>b.score-a.score);
  const signature=(keys:string[])=>keys.sort().join("/");
  const avoid=previous?signature(open.map(i=>previous[i]).filter(validRow).map(r=>r.join(","))):null;
  const picks:typeof choices=[];
  let best:typeof choices=[], bestScore=-1, matchesPrevious=false;
  let limited=false;
  // Lexicographic objective: most complete squads, then a different combination
  // on reroll, then total quality. Keep a valid partial result even on timeout.
  function visit(start:number,score:number) {
    const size=picks.length;
    if(size>=best.length){
      const same=avoid!==null && signature(picks.map(p=>p.key))===avoid;
      if(size>best.length || (matchesPrevious&&!same) || (matchesPrevious===same&&score>bestScore)){
        best=picks.slice();bestScore=score;matchesPrevious=same;
      }
    }
    if(size===open.length)return;
    for(let i=start;i<choices.length;i++){
      if(--budget<0){limited=true;return}
      const upperCount=Math.min(open.length,size+choices.length-i);
      if(upperCount<best.length)break;
      if(!matchesPrevious && upperCount===best.length){
        let bound=score;
        for(let k=0;k<upperCount-size;k++)bound+=choices[i+k].score;
        if(bound<=bestScore)break;
      }
      const candidate=choices[i];
      if(candidate.row.some(id=>used.has(id)))continue;
      for(const id of candidate.row)used.add(id);
      picks.push(candidate);
      visit(i+1,score+candidate.score);
      picks.pop();
      for(const id of candidate.row)used.delete(id);
      if(limited)return;
    }
  }
  visit(0,0);
  const rows=fixed.map(r=>[...r]);
  best.forEach((c,n)=>{rows[open[n]]=[...c.row]});
  return {rows,limited,repeated:matchesPrevious};
}

export function lockBoard(rows:Board,locks:number[]) {
  return emptyBoard().map((empty,i)=>locks.includes(i)?[...rows[i]]:empty);
}
