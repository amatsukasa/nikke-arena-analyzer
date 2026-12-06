import { expectedNodeCount, scopedNodes, type MatchFilter } from "./bulkMatchBracket.ts";
import type {
  BracketNode, BracketSnapshot, CardFeatures, ImageSide, MatchReference, ParticipantCard, RoundEvidence, RoundWins, ScannedMatch,
} from "./bulkMatchTypes";

export type MatchIssue = "invalid" | "partial" | "other" | "wrong-screen" | "no-cards" | "bracket-incomplete" |
  "opponent-unknown" | "registration-locked" | "published" | "no-reference" | "missing-comparable-reference" |
  "power-unreadable" | "power-conflict" | "power-collision" | "ambiguous" | "no-match" |
  "side-conflict" | "participant-mismatch" | "round-conflict" | "registered" | "duplicate-image" | "duplicate-card" | "stale" | "storage";
export type Candidate = { playerId: number; score: number; stable: number; union: number | null;
  season: number | null; power: "exact" | "different" | "unavailable" };
export type MatchProposal = {
  index: number;
  digest: string;
  status: "candidate" | "likely" | "review" | "manual";
  nodeKey: string | null;
  candidates: Candidate[];
  gap: number | null;
  imagePlayers: [number,number] | null;
  roundEvidence: RoundEvidence | null;
  assignmentOnly?: true;
  issues: MatchIssue[];
};

export function vectorSimilarity(a: Uint8Array | null, b: Uint8Array | null, width: number, height: number) {
  if (!a || !b || a.length!==width*height || b.length!==a.length) return null;
  let max = -1;
  for (let dy=-2;dy<=2;dy++) for (let dx=-2;dx<=2;dx++) {
    let aa=0,bb=0,ab=0;
    for(let y=2;y<height-2;y++) for(let x=2;x<width-2;x++) {
      const u=a[y*width+x], v=b[(y+dy)*width+x+dx];
      aa+=u*u; bb+=v*v; ab+=u*v;
    }
    if (aa>0 && bb>0) max=Math.max(max,ab/Math.sqrt(aa*bb));
  }
  return max<0 ? null : Math.min(max,1);
}

function compatibleProof(reference: MatchReference, node: BracketNode, tournamentId: number) {
  const proof=reference.source.evidence;
  const side=node.players.indexOf(reference.playerId);
  return !!proof && side>=0 && node.upstream!=="" && reference.source.registrationPhase===node.registrationPhase
    && proof.tournamentId===tournamentId && reference.tournamentId===tournamentId
    && proof.node===node.key && proof.stage===node.stage && proof.group===node.group
    && proof.upstream===node.upstream && proof.deckVersion===node.deckVersions[side]
    && proof.deckVersion===reference.source.deckVersion && Number.isSafeInteger(proof.deckVersion) && proof.deckVersion>0
    && (reference.source.kind!=="saved-result" || reference.source.resultRevision===node.resultVersion);
}

function powerDigits(card: CardFeatures, version = card.power.templateVersion) {
  const {power}=card;
  return !!version && power.templateVersion===version && power.quality==="ok" && power.count===7 && power.score>=.94 && power.margin>=.025
    && /^\d{7}$/.test(power.digits ?? "") ? power.digits : null;
}

function candidate(playerId: number, winner: CardFeatures, refs: MatchReference[], nodes: BracketNode[], tournamentId: number) {
  const eligible=refs.filter(ref => ref.playerId===playerId);
  const version=winner.power.templateVersion;
  const relevant=version ? eligible.filter(ref => nodes.some(node => compatibleProof(ref,node,tournamentId))
    && powerDigits(ref.features,version)) : [];
  const values=new Set(relevant.map(ref=>powerDigits(ref.features,version)));
  const reading=powerDigits(winner);
  const power: Candidate["power"] = reading && values.size===1 ? (values.has(reading) ? "exact" : "different") : "unavailable";
  // When power is comparable, corroborate using records from the same evidence scope.
  const options=relevant.length ? relevant : eligible;
  const ranked=options.map(({features}): Candidate => {
    const union=vectorSimilarity(features.union,winner.union,88,24);
    const season=vectorSimilarity(features.season,winner.season,112,28);
    const name=vectorSimilarity(features.name,winner.name,88,24);
    const stable=.67*(union ?? 0)+.33*(season ?? 0);
    const score=stable+(power==="exact" ? .55 : 0)+.05*Math.max(0,((name ?? 0)-.93)/.07);
    return {playerId,score,stable,union,season,power};
  }).sort((a,b)=>b.score-a.score);
  return ranked[0] ?? {playerId,score:0,stable:0,union:null,season:null,power:"unavailable" as const};
}

export function sideScores(card: ParticipantCard, features: ParticipantCard) {
  const name=vectorSimilarity(features.sideName,card.sideName,72,24);
  const union=vectorSimilarity(features.sideUnion,card.sideUnion,72,24);
  return {name,union,score:.6*(name ?? 0)+.4*(union ?? 0)};
}

export function majorityOfRows(rows:RoundWins):ImageSide|null {
  if (rows.length!==5 || rows.some(side=>side!=="left" && side!=="right")) return null;
  return rows.filter(side=>side==="left").length>=3 ? "left" : "right";
}

function clearSideMatch(own?:ReturnType<typeof sideScores>,rival?:ReturnType<typeof sideScores>) {
  return !!own && !!rival && own.name!==null && own.union!==null
    && own.name>=.75 && own.union>=.69 && own.score-rival.score>=.22;
}

export function identifySide(card: ParticipantCard, expected: number, opponent: number, refs: MatchReference[]) {
  const own=refs.filter(ref=>ref.playerId===expected).map(ref=>sideScores(card,ref.features))
    .sort((a,b)=>b.score-a.score)[0];
  const rival=refs.filter(ref=>ref.playerId===opponent).map(ref=>sideScores(card,ref.features))
    .sort((a,b)=>b.score-a.score)[0];
  // The two participant areas have a different scale, alignment and polarity.
  // Hold if either participant lacks an independently usable lower-card comparison.
  return clearSideMatch(own,rival);
}

function strongestSidePlayer(card:ParticipantCard,refs:MatchReference[]) {
  if (!card.sideName || !card.sideUnion) return null;
  const byPlayer=new Map<number,ReturnType<typeof sideScores>>();
  for (const reference of refs) {
    const score=sideScores(card,reference.features);
    const previous=byPlayer.get(reference.playerId);
    if (!previous || score.score>previous.score) byPlayer.set(reference.playerId,score);
  }
  const [best,second]=[...byPlayer].sort((a,b)=>b[1].score-a[1].score);
  return best && clearSideMatch(best[1],second?.[1]) ? best[0] : null;
}

function checkUnassignedParticipants(proposal:MatchProposal,scan:Extract<ScannedMatch,{format:"result"}>,
    nodes:BracketNode[],references:MatchReference[]) {
  if (proposal.status!=="review" || references.length<2) return proposal;
  const left=strongestSidePlayer(scan.left,references);
  const right=strongestSidePlayer(scan.right,references);
  if (left===null || right===null || left===right) return proposal;
  proposal.imagePlayers=[left,right];
  const [winner,runner]=proposal.candidates;
  const clearWinner=winner && runner && winner.union!==null && winner.union>=.88 &&
    winner.season!==null && winner.season>=.88 && winner.score-runner.score>=.10;
  if (!nodes.some(node=>node.players.includes(left) && node.players.includes(right)) ||
    (clearWinner && winner.playerId!==left && winner.playerId!==right)) {
    proposal.issues.push("participant-mismatch");
  }
  return proposal;
}

export function proposeMatch(
  scan: ScannedMatch, snapshot: BracketSnapshot, filter: MatchFilter, references: MatchReference[],
): MatchProposal {
  const output: MatchProposal = {index:scan.index,digest:scan.digest,status:"review",nodeKey:null,
    candidates:[],gap:null,imagePlayers:null,roundEvidence:null,issues:[]};
  if (scan.format!=="result") { output.issues.push(scan.format); return output; }
  if (scan.roundsDeferred) output.assignmentOnly=true;
  else {
    output.roundEvidence=scan.rounds;
    if (!scan.rounds.overall || majorityOfRows(scan.rounds.rows)!==scan.rounds.overall) output.issues.push("round-conflict");
  }
  if ((filter.stage>=16 ? "promotion" : "championship")!==scan.screen) {
    output.issues.push("wrong-screen");
    return output;
  }
  const nodes=scopedNodes(snapshot,filter);
  if (!nodes.length) { output.issues.push("no-cards"); return output; }
  if (nodes.length!==expectedNodeCount(filter) || new Set(nodes.map(node=>node.key)).size!==nodes.length) {
    output.issues.push("bracket-incomplete");
  }
  if (snapshot.published) output.issues.push("published");
  if (nodes.some(node=>node.players.some(id=>id===null) || node.players[0]===node.players[1])) {
    output.issues.push("opponent-unknown");
  }
  const playerIds=[...new Set(nodes.flatMap(node=>node.players.filter((id): id is number=>id!==null)))];
  const localRefs=references.filter(ref=>ref.tournamentId===snapshot.tournamentId);
  output.candidates=playerIds.map(id=>candidate(id,scan.winner,localRefs,nodes,snapshot.tournamentId))
    .sort((a,b)=>b.score-a.score || a.playerId-b.playerId);
  const [top,second]=output.candidates;
  output.gap=second ? top.score-second.score : null;
  if (!top || !localRefs.some(ref=>playerIds.includes(ref.playerId))) {
    output.issues.push("no-reference");
    return checkUnassignedParticipants(output,scan,nodes,localRefs);
  }
  // Detect known matches and lower-side contradictions for suggestions too.
  const possible=nodes.filter(node=>node.players.includes(top.playerId));
  if (possible.length!==1) { output.issues.push("no-match"); return output; }
  const node=possible[0];
  if (node.status==="complete" && !node.canOverwrite) output.issues.push("registered");
  if (node.status==="locked") output.issues.push("registration-locked");
  const opponent=node.players.find(id=>id!==top.playerId);
  let directWinner=false, bothSides=false, missingOpponentReference=false;
  if (opponent) {
    const orientations:ImageSide[]=scan.roundsDeferred ? ["left","right"] : scan.rounds.overall ? [scan.rounds.overall] : [];
    // During assignment compare the upper card with the lower participants,
    // without using WIN/LOSE badges to decide which player is on each side.
    const matches=orientations.map((winnerSide)=>{
      const left=winnerSide==="left" ? top.playerId : opponent;
      const right=left===top.playerId ? opponent : top.playerId;
      const own=identifySide(scan.left,left,right,localRefs), other=identifySide(scan.right,right,left,localRefs);
      const winning=winnerSide==="left" ? scan.left : scan.right;
      const losing=winnerSide==="left" ? scan.right : scan.left;
      const direct=sideScores(winning,scan.winner), opposite=sideScores(losing,scan.winner);
      const directWinner=direct.name!==null && direct.name>=.72 && direct.union!==null && direct.union>=.65
        && opposite.name!==null && direct.score-opposite.score>=.16;
      return {left,right,directWinner,bothSides:own && other,loserMatches:winnerSide==="left" ? other : own};
    });
    missingOpponentReference=!localRefs.some(ref=>ref.playerId===opponent && ref.features.sideName && ref.features.sideUnion);
    const confirmedOrder=matches.filter(match=>match.bothSides || (match.directWinner && match.loserMatches));
    directWinner=matches.filter(match=>match.directWinner).length===1;
    bothSides=confirmedOrder.length===1 && confirmedOrder[0].bothSides;
    if (confirmedOrder.length===1) {
      const {left,right}=confirmedOrder[0];
      output.imagePlayers=[left,right];
      output.nodeKey=node.key;
    } else {
      output.issues.push("side-conflict");
    }
  }
  if (!powerDigits(scan.winner)) output.issues.push("power-unreadable");
  if (output.candidates.some(c=>c.power==="unavailable")) output.issues.push("missing-comparable-reference");
  if (output.candidates.filter(c=>c.power==="exact").length>1) output.issues.push("power-collision");
  if (top.power==="different") output.issues.push("power-conflict");
  const stableScore=(item: Candidate)=>item.stable+(item.power==="exact" ? .55 : 0);
  const stableGap=second ? stableScore(top)-Math.max(...output.candidates.slice(1).map(stableScore)) : null;
  if (top.union===null || top.union<.88 || top.season===null || top.season<.90
      || stableGap===null || stableGap<.10) output.issues.push("ambiguous");
  if (top.power==="exact" && bothSides && output.nodeKey && output.issues.length===0) output.status="candidate";
  else {
    const visualRunner=output.candidates.slice(1).filter(item=>item.union!==null && item.season!==null);
    const visualGap=visualRunner.length ? top.stable-Math.max(...visualRunner.map(item=>item.stable)) : null;
    const usableTopReference=localRefs.some(ref=>ref.playerId===top.playerId &&
      (ref.source.evidence ? compatibleProof(ref,node,snapshot.tournamentId)
        : ref.source.registrationPhase===node.registrationPhase && (node.group===null || ref.source.group===node.group)));
    const enoughVisualEvidence=usableTopReference && top.union>=.88 && top.season>=.88 && visualGap!==null && visualGap>=.10;
    const contradictory=output.issues.some(issue=>["power-conflict","power-collision"].includes(issue));
    if ((node.status==="ready" || node.canOverwrite) && !snapshot.published && !output.issues.includes("bracket-incomplete")
      && !contradictory && enoughVisualEvidence && (output.nodeKey || (missingOpponentReference && directWinner))) {
      output.nodeKey=node.key;
      output.status="likely";
    }
  }
  return checkUnassignedParticipants(output,scan,nodes,localRefs);
}

export function reviewBatch(proposals: MatchProposal[], snapshot: BracketSnapshot, filter: MatchFilter,
    manual: Readonly<Record<number,string>>, stale: boolean) {
  const nodes=scopedNodes(snapshot,filter);
  const output = proposals.map(proposal => {
    const choice=nodes.find(node=>node.key===manual[proposal.index] && node.players.every(id=>id!==null)
      && node.players[0]!==node.players[1]);
    const row={...proposal,issues:[...proposal.issues]};
    if (choice && proposal.roundEvidence) {
      row.status="manual";
      row.nodeKey=choice.key;
      if (choice.key!==proposal.nodeKey) row.imagePlayers=null;
      if (choice.status==="complete" && !choice.canOverwrite && !row.issues.includes("registered")) row.issues.push("registered");
    }
    if (stale) { row.issues.push("stale"); row.status="review"; }
    return row;
  });
  const byDigest=new Map<string,number>(), byCard=new Map<string,number>();
  for (const row of output) {
    if (row.digest) byDigest.set(row.digest,(byDigest.get(row.digest) ?? 0)+1);
    if (row.nodeKey) byCard.set(row.nodeKey,(byCard.get(row.nodeKey) ?? 0)+1);
  }
  for (const row of output) {
    if ((byDigest.get(row.digest) ?? 0)>1) row.issues.push("duplicate-image");
    if (row.nodeKey && (byCard.get(row.nodeKey) ?? 0)>1) row.issues.push("duplicate-card");
    if (row.issues.includes("duplicate-image") || row.issues.includes("duplicate-card")) row.status="review";
  }
  const assigned=new Set(output.filter(row=>row.status!=="review").map(row=>row.nodeKey));
  return {rows:output, missing:nodes.filter(node=>node.status!=="complete" && !assigned.has(node.key)).map(node=>node.key)};
}
