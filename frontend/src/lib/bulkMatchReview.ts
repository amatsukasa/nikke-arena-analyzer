import { majorityOfRows, type MatchIssue, type MatchProposal } from "./bulkMatchAssignment.ts";
import { expectedNodeCount, scopedNodes, type MatchFilter } from "./bulkMatchBracket.ts";
import type { BracketNode, BracketSnapshot, ImageSide, RoundEvidence, RoundWins } from "./bulkMatchTypes";
import { invalidatedByWinner } from "./resultCorrection.ts";

export type ReviewDraft = {
  proposal: MatchProposal;
  nodeKey: string | null;
  manuallyAssigned: boolean;
  provisionalPlacement?: boolean;
  overall: ImageSide | null;
  rounds: RoundWins;
  confirmed: boolean;
  roundAnalysis: "pending" | "failed" | "ready";
};
export type BlockingReason = "replace-image" | "stale" | "unassigned" | "published" | "bracket-incomplete" |
  "registration-locked" | "registered" | "duplicate-image" | "duplicate-card" | "image-order" | "rounds" | "round-unreadable" |
  "provisional-placement";

function completeMatchScope(nodes:BracketNode[],filter:MatchFilter) {
  return nodes.length===expectedNodeCount(filter) && new Set(nodes.map(node=>node.key)).size===nodes.length;
}

function resultRegistrationBlocker(node:BracketNode) {
  if (!node.players[0] || !node.players[1] || node.players[0]===node.players[1]) return "registration-locked";
  if (node.status==="complete" && node.canOverwrite && node.resultVersion!==null) return null;
  if (node.status==="complete" || node.resultVersion!==null || node.winnerId!==null) return "registered";
  if (node.status!=="ready") return "registration-locked";
  return null;
}

export function availableResultMatches(snapshot:BracketSnapshot,filter:MatchFilter) {
  if (snapshot.published) return [];
  const nodes=scopedNodes(snapshot,filter);
  return completeMatchScope(nodes,filter) ? nodes.filter(node=>!resultRegistrationBlocker(node)) : [];
}

export function minimumResultImages(matches:BracketNode[]) {
  const newMatches=matches.filter(node=>node.status==="ready").length;
  return matches.length>newMatches ? Math.max(1,newMatches) : 1;
}

const emptyRounds=():RoundWins=>[null,null,null,null,null];

export function newReviewDraft(proposal: MatchProposal): ReviewDraft {
  const nodeKey=proposal.status==="candidate" || proposal.status==="likely" ? proposal.nodeKey : null;
  return {proposal,nodeKey,manuallyAssigned:false,
    overall:proposal.roundEvidence?.overall ?? null, rounds:proposal.roundEvidence?.rows ?? emptyRounds(),
    confirmed:false,roundAnalysis:proposal.roundEvidence ? "ready" : "pending"};
}

export function editReviewDraft(draft:ReviewDraft, patch:Partial<Omit<ReviewDraft,"proposal"|"confirmed">>) {
  return {...draft,...patch,confirmed:false};
}

export function assignReviewCard(draft:ReviewDraft, nodeKey:string|null) {
  return editReviewDraft(draft,{nodeKey,manuallyAssigned:nodeKey!==null});
}

function imageOrderConflict(draft:ReviewDraft,node:BracketNode) {
  const order=draft.proposal.imagePlayers;
  return order!==null && order[0]===node.players[1] && order[1]===node.players[0];
}

export function canCorrectImage(draft:ReviewDraft) {
  return !!(draft.proposal.roundEvidence || draft.proposal.assignmentOnly) && !draft.proposal.issues.includes("wrong-screen");
}

export function applyRoundAnalysis(draft:ReviewDraft, evidence:RoundEvidence|null) {
  return editReviewDraft(draft,{provisionalPlacement:false,roundAnalysis:evidence ? "ready" : "failed",
    overall:evidence?.overall ?? null,rounds:evidence?.rows ?? emptyRounds()});
}

export function reviewEligibility(drafts:ReviewDraft[], snapshot:BracketSnapshot, filter:MatchFilter, stale:boolean) {
  const nodes=scopedNodes(snapshot,filter);
  const bracketComplete=completeMatchScope(nodes,filter);
  const byFile=new Map<string,number>(), byNode=new Map<string,number>();
  for (const {proposal,nodeKey} of drafts) {
    if (proposal.digest) byFile.set(proposal.digest,(byFile.get(proposal.digest)??0)+1);
    if (nodeKey) byNode.set(nodeKey,(byNode.get(nodeKey)??0)+1);
  }
  const rows=drafts.map(draft=>{
    const node=nodes.find(item=>item.key===draft.nodeKey);
    const blocking:BlockingReason[]=[];
    if (!canCorrectImage(draft)) blocking.push("replace-image");
    if (snapshot.published) blocking.push("published");
    if (stale) blocking.push("stale");
    if (!bracketComplete) blocking.push("bracket-incomplete");
    const registrationBlocker=node ? resultRegistrationBlocker(node) : "unassigned";
    if (registrationBlocker) blocking.push(registrationBlocker);
    if ((byFile.get(draft.proposal.digest)??0)>1) blocking.push("duplicate-image");
    if (draft.nodeKey && (byNode.get(draft.nodeKey)??0)>1) blocking.push("duplicate-card");
    if (node && imageOrderConflict(draft,node)) blocking.push("image-order");
    const assignmentBlocking=[...blocking];
    if (draft.provisionalPlacement) blocking.push("provisional-placement");
    const majority=majorityOfRows(draft.rounds);
    if (draft.roundAnalysis==="failed") blocking.push("round-unreadable");
    else if (draft.roundAnalysis!=="ready" || !majority || majority!==draft.overall) blocking.push("rounds");
    const observedWinner=draft.overall ? node?.players[draft.overall==="left" ? 0 : 1] : null;
    const invalidatedResults=node && observedWinner && draft.roundAnalysis==="ready" && majority===draft.overall ? invalidatedByWinner({
      revision_id:node.resultVersion,winner_id:node.winnerId,dependent_results:node.dependentResults,
    },observedWinner!==node.winnerId) : {};
    const proposedWinner=draft.proposal.nodeKey===draft.nodeKey && ["candidate","likely"].includes(draft.proposal.status)
      ? draft.proposal.candidates[0]?.playerId : null;
    const winnerConflict=!!observedWinner && !!proposedWinner && observedWinner!==proposedWinner;
    const inferredPlayers=draft.proposal.imagePlayers;
    const assignmentConflict=!!node && draft.manuallyAssigned && (
      (inferredPlayers!==null && inferredPlayers.some(id=>!node.players.includes(id))) ||
      (["candidate","likely"].includes(draft.proposal.status) && draft.proposal.nodeKey!==node.key)
    );
    return {draft,node,assignmentBlocking,blocking,winnerConflict,assignmentConflict,invalidatedResults,
      ready:!!node && draft.confirmed && blocking.length===0};
  });
  const assigned=new Set(drafts.map(draft=>draft.nodeKey));
  return { rows,missing:nodes.filter(node=>!resultRegistrationBlocker(node) && !assigned.has(node.key)) };
}

const inconclusiveIssues:ReadonlySet<MatchIssue>=new Set([
  "no-reference","missing-comparable-reference","power-unreadable","power-collision","ambiguous","side-conflict",
]);

function canPlaceForReview(draft:ReviewDraft) {
  return !!draft.proposal.digest && canCorrectImage(draft) &&
    draft.proposal.issues.every(issue=>inconclusiveIssues.has(issue));
}

function fitsKnownPlayers(draft:ReviewDraft,node:BracketNode) {
  const order=draft.proposal.imagePlayers;
  return order===null || (order[0]===node.players[0] && order[1]===node.players[1]);
}

export function placeUnmatchedBySelectionOrder(drafts:ReviewDraft[],snapshot:BracketSnapshot,filter:MatchFilter) {
  const open=availableResultMatches(snapshot,filter).filter(node=>node.status==="ready");
  if (!drafts.length || drafts.length!==open.length) return drafts;
  const {rows}=reviewEligibility(drafts,snapshot,filter,false);
  const openKeys=new Set(open.map(node=>node.key));
  if (rows.some(({draft,assignmentBlocking})=>assignmentBlocking.some(reason=>reason!=="unassigned") ||
    (draft.nodeKey ? !openKeys.has(draft.nodeKey) : !canPlaceForReview(draft)))) return drafts;

  const assigned=new Set(drafts.map(draft=>draft.nodeKey));
  const known=new Map<ReviewDraft,string>();
  for (const draft of drafts) {
    if (draft.nodeKey || !draft.proposal.imagePlayers) continue;
    const match=open.find(node=>!assigned.has(node.key) && fitsKnownPlayers(draft,node));
    if (!match) return drafts;
    known.set(draft,match.key);
    assigned.add(match.key);
  }
  const slots=open.filter(node=>!assigned.has(node.key))
    .toSorted((a,b)=>Number(a.key.split(":")[1])-Number(b.key.split(":")[1]));
  if (!slots.length && !known.size) return drafts;
  let slotIndex=0;
  return drafts.map(draft=>draft.nodeKey ? draft : editReviewDraft(draft,{
    nodeKey:known.get(draft) ?? slots[slotIndex++].key,manuallyAssigned:true,provisionalPlacement:true,
  }));
}

export type RemainingMatch = {imageIndex:number;nodeKey:string};

export function suggestRemainingQuarterfinal(snapshot:BracketSnapshot,filter:MatchFilter,
  checks:ReturnType<typeof reviewEligibility>,stale:boolean):RemainingMatch|null {
  if (snapshot.registrationScope!=="champion_8" || filter.stage!==8 || filter.group!==null || snapshot.published || stale) return null;
  if (checks.rows.length!==4 || checks.missing.length!==1) return null;
  const [missing]=checks.missing;
  if (resultRegistrationBlocker(missing)) return null;
  const loose=checks.rows.filter(row=>!row.draft.nodeKey);
  if (loose.length!==1) return null;
  const [unassigned]=loose;
  if (!canPlaceForReview(unassigned.draft) || unassigned.assignmentBlocking.some(reason=>reason!=="unassigned") ||
    !fitsKnownPlayers(unassigned.draft,missing)) return null;
  const others=checks.rows.filter(row=>row!==unassigned);
  if (others.some(row=>row.assignmentBlocking.length>0)) return null;
  // A remaining card is only a display suggestion. It cannot unlock round analysis.
  return {imageIndex:unassigned.draft.proposal.index,nodeKey:missing.key};
}

export function placeReviewCard(drafts:ReviewDraft[],imageIndex:number,nodeKey:string|null,tentative:RemainingMatch|null) {
  const assignedKey=(draft:ReviewDraft)=>draft.nodeKey ?? (tentative?.imageIndex===draft.proposal.index ? tentative.nodeKey : null);
  const current=drafts.find(draft=>draft.proposal.index===imageIndex);
  if (!current || current.nodeKey===nodeKey) return drafts;
  const from=assignedKey(current);
  const occupants=nodeKey && from && from!==nodeKey ? drafts.filter(draft=>draft!==current && assignedKey(draft)===nodeKey) : [];
  const swap=occupants.length===1 && !drafts.some(draft=>draft!==current && assignedKey(draft)===from)
    ? occupants[0] : null;
  return drafts.map(draft=>draft===current ? assignReviewCard(draft,nodeKey) : draft===swap ? assignReviewCard(draft,from) : draft);
}

/** Preview future input only. The fixed order comes from the current bracket. */
export function reviewPayload(draft:ReviewDraft,node:BracketNode,tournamentId:number) {
  const [attackerId,defenderId]=node.players;
  if (resultRegistrationBlocker(node) || !attackerId || !defenderId
    || draft.provisionalPlacement || !draft.confirmed || draft.roundAnalysis!=="ready" || draft.nodeKey!==node.key || imageOrderConflict(draft,node)
    || !draft.overall || majorityOfRows(draft.rounds)!==draft.overall) return null;
  const winnerId=(side:ImageSide) => side==="left" ? attackerId : defenderId;
  return { tournamentId, matchKey:node.key, matchStage:node.stage, group:node.group,
    registrationPhase:node.registrationPhase, upstream:node.upstream, deckVersions:node.deckVersions,
    resultVersion:node.resultVersion, attackerId,defenderId,winnerId:winnerId(draft.overall),
    rounds:draft.rounds.map((side,index)=>({roundNumber:index+1,winnerId:winnerId(side)})) };
}
