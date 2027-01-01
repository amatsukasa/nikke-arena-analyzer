import { emptyBoard, EMPTY_SLOT, type Board } from "./squadBuilder.ts";

export const EXCLUSIONS_KEY="nikkeari.squadExclusions.v1";
export function exclusionIds(raw:string|null):number[] {
  try {
    const values:unknown=JSON.parse(raw??"[]");
    return Array.isArray(values)?[...new Set<number>(values.filter(id=>
      Number.isSafeInteger(id)&&id>0&&id<=2147483647&&id!==EMPTY_SLOT))]:[];
  } catch {return []}
}
export const allowed=(row:readonly number[],excluded:ReadonlySet<number>)=>!row.some(id=>excluded.has(id));

export type Priority = "balance" | "wins" | "usage";
export type Metric = {
  canonical_id:string; character_ids?:number[]; win_count:number; total_matches:number;
  adoption_rate:number; composition_best_result?:string|null;
};
export type Metrics = Record<string, Metric>;
export type RequestPlan = {
  pool: (readonly number[])[];
  supplement?: (readonly number[])[];
  metrics: Metrics;
  priority: Priority;
  fixed: Board;
  previous?: Board;
};
export type Plan = {rows: Board; limited:boolean; repeated:boolean; supplemented?:number[]};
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
  const saved=new Set<string>();
  const orders=new Set<string>();
  function candidates(rows:RequestPlan["pool"], bookmark:boolean) {
    return rows.flatMap(row=>{
      if(!validRow(row)||row.some(id=>used.has(id)))return [];
      const key=row.join(",");
      const composition=compositionKey(row);
      // Each dashboard composition has just one representative order. Prefer
      // the actual saved order when the same five are also in the folder.
      if(orders.has(key)||(!bookmark&&saved.has(composition)))return [];
      orders.add(key);
      saved.add(composition);
      return [{row,key,bookmark,score:rank(metrics[composition],priority)}];
    }).sort((a,b)=>b.score-a.score);
  }
  const preferred=candidates(plan.pool,true);
  const choices=preferred.concat(candidates(plan.supplement??[],false));
  const signature=(keys:string[])=>keys.sort().join("/");
  const avoid=previous?signature(open.map(i=>previous[i]).filter(validRow).map(row=>row.join(","))):null;
  const picks:typeof choices=[];
  let best:typeof choices=[], bestScore=-1, bestSaved=-1, matchesPrevious=false;
  let limited=false;

  // Compare count first, then saved count. Rerolls only trade quality for
  // variety when both counts are the same.
  function consider(score:number, count:number) {
    if(picks.length<best.length)return;
    const same=avoid!==null && signature(picks.map(p=>p.key))===avoid;
    if(picks.length>best.length || count>bestSaved ||
      (count===bestSaved && ((matchesPrevious&&!same)||(matchesPrevious===same&&score>bestScore)))){
      best=picks.slice();bestScore=score;bestSaved=count;matchesPrevious=same;
    }
  }

  // Large overlapping pools can exhaust the search budget in the first
  // branch. Seed an alternative with low-conflict teams before exploring.
  if(choices.length>100 && budget>=choices.length){
    const frequency=new Map<number,number>();
    for(const c of choices)for(const id of c.row)frequency.set(id,(frequency.get(id)??0)+1);
    const sparse=choices.map(c=>({c,cost:c.row.reduce((n,id)=>n+frequency.get(id)!,0)}))
      .sort((a,b)=>a.cost-b.cost);
    const taken=new Set<number>();
    for(const {c} of sparse){
      if(picks.length===open.length)break;
      if(c.row.some(id=>taken.has(id)))continue;
      picks.push(c);
      for(const id of c.row)taken.add(id);
    }
    consider(picks.reduce((n,c)=>n+c.score,0),picks.filter(c=>c.bookmark).length);
    picks.length=0;
  }

  function visit(start:number,score:number,count:number) {
    const size=picks.length;
    consider(score,count);
    if(size===open.length)return;
    for(let i=start;i<choices.length;i++){
      if(--budget<0){limited=true;return}
      const upperCount=Math.min(open.length,size+choices.length-i);
      if(upperCount<best.length)break;
      if(upperCount===best.length){
        const remaining=upperCount-size;
        const upperSaved=count+Math.min(remaining,Math.max(0,preferred.length-i));
        if(upperSaved<bestSaved)break;
        if(upperSaved===bestSaved&&!matchesPrevious){
          // With the saved count fixed, both segments are sorted by score.
          let bound=score;
          for(let k=0;k<remaining;k++)bound+=choices[i+k].score;
          if(bound<=bestScore)break;
        }
      }
      const candidate=choices[i];
      if(candidate.row.some(id=>used.has(id)))continue;
      for(const id of candidate.row)used.add(id);
      picks.push(candidate);
      visit(i+1,score+candidate.score,count+Number(candidate.bookmark));
      picks.pop();
      for(const id of candidate.row)used.delete(id);
      if(limited)return;
    }
  }
  visit(0,0,0);
  const rows=fixed.map(r=>[...r]);
  const supplemented:number[]=[];
  best.forEach((c,n)=>{
    rows[open[n]]=[...c.row];
    if(!c.bookmark)supplemented.push(open[n]);
  });
  return {rows,limited,repeated:matchesPrevious,supplemented};
}

export function lockBoard(rows:Board,locks:number[]) {
  return emptyBoard().map((empty,i)=>locks.includes(i)?[...rows[i]]:empty);
}
