import type { MatchFilter } from "./bulkMatchBracket";
import { availableResultMatches, minimumResultImages, reviewEligibility, reviewPayload, type ReviewDraft } from "./bulkMatchReview";
import { retainSavedResultReference, type ReferenceSession } from "./bulkMatchStorage";
import type { BracketNode, BracketSnapshot, CardFeatures, ImageSide } from "./bulkMatchTypes";
import type { InvalidatedResults } from "./resultCorrection";

type SaveImage = {draft:ReviewDraft;winnerFeatures?:CardFeatures;observedOverall?:ImageSide|null};
type SaveMatch = {
  match_key:string;registration_phase:BracketNode["registrationPhase"];upstream:string;
  attacker_id:number;defender_id:number;registration_ids:[number,number];revision_id:number|null;
  winner_id:number;rounds:{round_number:number;winner_id:number}[];
};
type Receipt = {match_key:string;winner_id:number;revision_id:number;registration_ids:[number,number]};
export type SavedResults = {status:"saved"|"already_saved";matches:Receipt[];invalidated:InvalidatedResults};

export function resultScopeRevision(snapshot:BracketSnapshot,filter:MatchFilter) {
  return snapshot.bulkResultRevisions?.[`${filter.stage}:${filter.group ?? 0}`];
}

export function makeSavePlan(images:SaveImage[],snapshot:BracketSnapshot,filter:MatchFilter) {
  const revision=resultScopeRevision(snapshot,filter);
  const available=availableResultMatches(snapshot,filter);
  if (!revision || images.length<minimumResultImages(available) || images.length>available.length || images.length>32) return null;
  const {rows}=reviewEligibility(images.map(image=>image.draft),snapshot,filter,false);
  const matches:SaveMatch[]=[];
  const invalidatedResults:InvalidatedResults={};
  const references=new Map<string,{node:BracketNode;features:CardFeatures}>();
  for (const [index,row] of rows.entries()) {
    if (!row.ready || !row.node) return null;
    const data=reviewPayload(row.draft,row.node,snapshot.tournamentId);
    const [left,right]=row.node.deckVersions;
    if (!data || !left || !right) return null;
    Object.assign(invalidatedResults,row.invalidatedResults);
    matches.push({match_key:data.matchKey,registration_phase:data.registrationPhase,upstream:data.upstream,
      attacker_id:data.attackerId,defender_id:data.defenderId,registration_ids:[left,right],revision_id:data.resultVersion,
      winner_id:data.winnerId,rounds:data.rounds.map(round=>({round_number:round.roundNumber,winner_id:round.winnerId}))});
    const {winnerFeatures,observedOverall}=images[index];
    if (winnerFeatures && observedOverall===row.draft.overall && !row.assignmentConflict && !row.winnerConflict) {
      references.set(data.matchKey,{node:row.node,features:winnerFeatures});
    }
  }
  return {tournamentId:snapshot.tournamentId,body:{stage:filter.stage,group:filter.group,bracket_revision:revision,
    matches,invalidated_results:invalidatedResults},references};
}

export type SavePlan = NonNullable<ReturnType<typeof makeSavePlan>>;

export class BulkSaveRejected extends Error {
  constructor(public status:number,public matchKeys:string[],public code?:string) {
    super("Bulk result request rejected");
  }
}

export async function requestBulkSave(plan:SavePlan,verify:boolean,signal:AbortSignal):Promise<SavedResults|"not_saved"> {
  const suffix=verify ? "/verify" : "";
  const response=await fetch(`/api/tournaments/${plan.tournamentId}/arena-phases/bulk-results${suffix}`,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(plan.body),cache:"no-store",
    signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),
  });
  if (!response.ok) {
    if (response.status>=500 || response.status===408) throw new Error("Bulk result outcome unknown");
    const data=await response.json().catch(()=>null);
    const keys=data?.detail?.match_keys;
    throw new BulkSaveRejected(response.status,Array.isArray(keys) ? keys.filter(key=>typeof key==="string") : [],
      typeof data?.detail?.code==="string" ? data.detail.code : undefined);
  }
  const result=await response.json();
  if (verify && result?.status==="not_saved") return "not_saved";
  if (!["saved","already_saved"].includes(result?.status) || !Array.isArray(result?.matches) ||
      result.matches.length!==plan.body.matches.length) throw new Error("Invalid bulk result receipt");
  const byKey=new Map<string,Receipt>();
  for(const saved of result.matches as Receipt[]) {
    const request=plan.body.matches.find(row=>row.match_key===saved?.match_key);
    if (!request || byKey.has(saved.match_key) || saved.winner_id!==request.winner_id ||
        !Number.isSafeInteger(saved.revision_id) || saved.revision_id<=0 ||
        !Array.isArray(saved.registration_ids) || saved.registration_ids.length!==2 ||
        saved.registration_ids.some((id,index)=>id!==request.registration_ids[index])) {
      throw new Error("Invalid bulk result match receipt");
    }
    byKey.set(saved.match_key,saved);
  }
  return {status:result.status,matches:[...byKey.values()],invalidated:plan.body.invalidated_results};
}

export async function storeBulkResultReferences(session:ReferenceSession,plan:SavePlan,saved:SavedResults) {
  await Promise.allSettled(saved.matches.map(async item=>{
    const captured=plan.references.get(item.match_key);
    if (!captured) return;
    await retainSavedResultReference(session,{confirmedByUser:true,tournamentId:plan.tournamentId,
      winnerId:item.winner_id,savedResultVersion:item.revision_id,
      node:{...captured.node,status:"complete",winnerId:item.winner_id,resultVersion:item.revision_id,
        resultDeckVersions:item.registration_ids,resultRegistrationPhase:captured.node.registrationPhase}},captured.features);
  }));
}
