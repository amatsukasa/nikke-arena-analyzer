import assert from "node:assert/strict";
import test from "node:test";
import { bracketFingerprint, phaseBracket, scopedNodes, teamSignature } from "../src/lib/bulkMatchBracket.ts";
import { identifySide, proposeMatch, reviewBatch } from "../src/lib/bulkMatchAssignment.ts";
import { powerGlyphs } from "../src/lib/bulkMatchPower.ts";
import { DIGIT_BANK_VERSION } from "../src/lib/bulkMatchDigitBank.ts";
import { applyRoundAnalysis, assignReviewCard, availableResultMatches, editReviewDraft, minimumResultImages, newReviewDraft, placeReviewCard, placeUnmatchedBySelectionOrder, reviewEligibility, reviewPayload, suggestRemainingQuarterfinal } from "../src/lib/bulkMatchReview.ts";
import {
  MATCH_PROFILE_ALGORITHM, REFERENCE_FORMAT, confirmedDeckProfiles, type BracketNode, type BracketSnapshot, type CardFeatures,
  type MatchReference, type RoundWins, type ScannedMatch,
} from "../src/lib/bulkMatchTypes.ts";

function vector(length: number, seed: number) {
  return Uint8Array.from({length}, (_,index) => {
    const random=Math.imul(index+seed*77, 0x45d9f3b);
    return (random ^ (random >>> 13)) & 31 ? 0 : 255;
  });
}

function features(seed: number, digits: string): CardFeatures {
  return {power:{digits,templateVersion:DIGIT_BANK_VERSION,quality:"ok",count:7,score:.99,margin:.08},
    union:vector(88*24,seed),season:vector(112*28,seed),name:vector(88*24,seed+20),
    sideName:vector(72*24,seed),sideUnion:vector(72*24,seed+40)};
}

const one=features(1,"1234567"), two=features(2,"1234568");
const filter={stage:16,group:7} as const;
const node: BracketNode={
  key:"16:7",group:7,stage:16,registrationPhase:"initial",players:[1,2],deckVersions:[101,102],
  status:"ready",winnerId:null,resultVersion:null,upstream:"current",
};
const snapshot: BracketSnapshot={tournamentId:15,published:false,roster:[],nodes:[node]};
const image: ScannedMatch={index:0,digest:"digest",format:"result",screen:"promotion",winner:one,left:two,right:one,
  rounds:{overall:"right",rows:["right","right","left","right","left"]}};
const bracketOrderImage:ScannedMatch={...image,left:one,right:two,
  rounds:{overall:"left",rows:["left","left","right","left","right"]}};

function reference(playerId: number, card: CardFeatures): MatchReference {
  const deckVersion=100+playerId;
  return {id:String(playerId),format:REFERENCE_FORMAT,algorithm:MATCH_PROFILE_ALGORITHM,
    accountId:9,tournamentId:15,playerId,createdAt:0,expiresAt:100,
    source:{kind:"bulk-deck",group:7,registrationPhase:"initial",deckVersion,revision:"fingerprint",
      evidence:{tournamentId:15,group:7,stage:16,node:node.key,upstream:"current",deckVersion}},features:card};
}
const refs=[reference(1,one),reference(2,two)];

const quarterfinal={stage:8,group:null} as const;
const quarterfinalSnapshot:BracketSnapshot={...snapshot,registrationScope:"champion_8",nodes:[1,2,3,4].map(slot=>({
  ...node,key:`8:${slot}`,stage:8,group:null,players:[2*slot-1,2*slot],
}))};
const quarterfinalDrafts=quarterfinalSnapshot.nodes.map((match,index)=>newReviewDraft({
  index:index+1,digest:`image-${index}`,status:index===3 ? "review" : "likely",nodeKey:index===3 ? null : match.key,
  candidates:[],gap:null,imagePlayers:index===3 ? null : [match.players[0]!,match.players[1]!],
  roundEvidence:null,assignmentOnly:true,issues:[],
}));

test("result image capacity follows editable matches in the selected group and stage",()=>{
  const all={stage:64,group:null} as const;
  const nodes:BracketNode[]=Array.from({length:32},(_,i)=>({
    ...node,key:`64:${i+1}`,stage:64,group:Math.floor(i/4)+1,players:[2*i+1,2*i+2],
  }));
  const tournament:BracketSnapshot={...snapshot,registrationScope:"full_64",
    nodes:nodes.map(match=>match.group===3 ? match : {...match,status:"locked"})};
  const count=(value:BracketSnapshot,group:number|null=null)=>availableResultMatches(value,{...all,group}).length;
  assert.equal(count(tournament),4);
  assert.equal(count(tournament,3),4);
  assert.equal(count(tournament,4),0);
  assert.equal(count({...tournament,nodes}),32);
  assert.equal(count({...tournament,published:true}),0);
  assert.equal(count({...tournament,nodes:tournament.nodes.slice(1)}),0);
  const completed={...nodes[8],status:"complete" as const,winnerId:nodes[8].players[0],resultVersion:10};
  assert.equal(count({...tournament,nodes:tournament.nodes.map(match=>match.key===completed.key ? completed : match)}),3);
});

test("a single remaining quarterfinal is suggested without accepting or unlocking it",()=>{
  const checks=reviewEligibility(quarterfinalDrafts,quarterfinalSnapshot,quarterfinal,false);
  const tentative=suggestRemainingQuarterfinal(quarterfinalSnapshot,quarterfinal,checks,false);
  assert.deepEqual(tentative,{imageIndex:4,nodeKey:"8:4"});
  assert.equal(quarterfinalDrafts[3].nodeKey,null);
  assert.ok(checks.rows[3].assignmentBlocking.includes("unassigned"));
  const accepted=placeReviewCard(quarterfinalDrafts,4,"8:4",tentative);
  assert.equal(accepted[3].nodeKey,"8:4");
  assert.deepEqual(reviewEligibility(accepted,quarterfinalSnapshot,quarterfinal,false).rows[3].assignmentBlocking,[]);
});

test("two saved quarterfinals permit two to four images and a confirmed replacement",()=>{
  const current:BracketSnapshot={...quarterfinalSnapshot,nodes:quarterfinalSnapshot.nodes.map((match,index)=>index<2
    ? {...match,status:"complete",winnerId:match.players[0],resultVersion:index+10,canOverwrite:true} : match)};
  const matches=availableResultMatches(current,quarterfinal);
  assert.equal(matches.length,4);
  assert.equal(minimumResultImages(matches),2);
  assert.equal(minimumResultImages(quarterfinalSnapshot.nodes),1);
  const confirmed={...applyRoundAnalysis(quarterfinalDrafts[0],
    {overall:"left",rows:["left","left","left","right","right"]}),confirmed:true};
  const [review]=reviewEligibility([confirmed],current,quarterfinal,false).rows;
  assert.equal(review.ready,true);
  assert.equal(reviewPayload(confirmed,matches[0],current.tournamentId)?.resultVersion,10);
  const protectedMatch={...matches[0],canOverwrite:false};
  assert.equal(reviewPayload(confirmed,protectedMatch,current.tournamentId),null);
  const dependent={...current,nodes:[{...matches[0],dependentResults:{"4:1":21,"2:1":23}},...current.nodes.slice(1)]};
  const reversed={...applyRoundAnalysis(quarterfinalDrafts[0],
    {overall:"right",rows:["right","right","right","left","left"]}),confirmed:true};
  const [unchanged]=reviewEligibility([confirmed],dependent,quarterfinal,false).rows;
  assert.equal(unchanged.ready,true);
  assert.deepEqual(unchanged.invalidatedResults,{});
  const [corrected]=reviewEligibility([reversed],dependent,quarterfinal,false).rows;
  assert.equal(corrected.ready,true);
  assert.deepEqual(corrected.invalidatedResults,{"4:1":21,"2:1":23});
  assert.equal(reviewPayload(reversed,dependent.nodes[0],current.tournamentId)?.winnerId,dependent.nodes[0].players[1]);
});

test("remaining-slot fallback holds unfinished, stale, duplicate and ineligible batches",()=>{
  const evaluate=(drafts=quarterfinalDrafts,snapshot=quarterfinalSnapshot,stale=false)=>
    suggestRemainingQuarterfinal(snapshot,quarterfinal,reviewEligibility(drafts,snapshot,quarterfinal,stale),stale);
  assert.equal(evaluate(quarterfinalDrafts.slice(1)),null);
  assert.equal(evaluate(quarterfinalDrafts,quarterfinalSnapshot,true),null);
  assert.equal(evaluate(quarterfinalDrafts,{...quarterfinalSnapshot,published:true}),null);
  assert.equal(evaluate(quarterfinalDrafts,{...quarterfinalSnapshot,registrationScope:"full_64"}),null);
  assert.equal(evaluate(quarterfinalDrafts,{...quarterfinalSnapshot,nodes:[...quarterfinalSnapshot.nodes.slice(0,3),
    {...quarterfinalSnapshot.nodes[3],status:"complete",winnerId:7}]}),null);
  const last=quarterfinalDrafts[3];
  assert.equal(evaluate([...quarterfinalDrafts.slice(0,3),{...last,proposal:{...last.proposal,digest:quarterfinalDrafts[0].proposal.digest}}]),null);
  assert.equal(evaluate([...quarterfinalDrafts.slice(0,3),{...last,proposal:{...last.proposal,issues:["wrong-screen"]}}]),null);
  assert.equal(evaluate([...quarterfinalDrafts.slice(0,3),{...last,proposal:{...last.proposal,imagePlayers:[8,7]}}]),null);
});

test("swapping a residual candidate with an occupied slot resets checks on both images",()=>{
  const drafts=quarterfinalDrafts.map((draft,index)=>index===1 ? {...draft,confirmed:true} : draft);
  const switched=placeReviewCard(drafts,4,"8:2",{imageIndex:4,nodeKey:"8:4"});
  assert.deepEqual(switched.map(item=>item.nodeKey),["8:1","8:4","8:3","8:2"]);
  for (const index of [1,3]) assert.equal(switched[index].confirmed,false);
});

test("provisional placements use the selected stage and group size and require explicit confirmation",()=>{
  for (const [stage,group,count] of [[64,null,32],[64,1,4],[32,3,2],[16,6,1],[8,null,4],[4,null,2],[2,null,1]] as const) {
    const scoped={stage,group};
    const nodes=Array.from({length:count},(_,i)=>({...node,key:`${stage}:${(group===null ? 0 : (group-1)*count)+i+1}`,
      stage,group:stage>=16 && group===null ? Math.floor(i/(stage/16))+1 : group,
      players:[2*i+1,2*i+2] as BracketNode["players"]}));
    const tournament:BracketSnapshot={...snapshot,registrationScope:stage>=16 ? "full_64" : "champion_8",nodes:nodes.toReversed()};
    const records=nodes.map((_,index)=>newReviewDraft({...quarterfinalDrafts[3].proposal,index:count-index,
      digest:`result-${index}`,issues:["no-reference"]}));
    assert.equal(placeUnmatchedBySelectionOrder(records.slice(1),tournament,scoped).some(draft=>draft.nodeKey),false);
    const placed=placeUnmatchedBySelectionOrder(records,tournament,scoped);
    assert.deepEqual(placed.map(draft=>draft.nodeKey),nodes.map(match=>match.key));
    assert.ok(placed.every(draft=>draft.provisionalPlacement && !draft.confirmed));
    const evidence={overall:"left",rows:["left","right","left","right","left"]} as const;
    const flagged={...placed[0],confirmed:true,roundAnalysis:"ready" as const,overall:evidence.overall,rounds:[...evidence.rows] as typeof placed[0]["rounds"]};
    assert.deepEqual(reviewEligibility([flagged],tournament,scoped,false).rows[0].blocking,["provisional-placement"]);
    assert.equal(reviewPayload(flagged,nodes[0],tournament.tournamentId),null);
    const accepted={...applyRoundAnalysis(placed[0],{overall:evidence.overall,rows:[...evidence.rows]}),confirmed:true};
    assert.equal(reviewPayload(accepted,nodes[0],tournament.tournamentId)?.winnerId,1);
    if (count>1) {
      const swapped=placeReviewCard(placed,placed[0].proposal.index,nodes[1].key,null);
      assert.deepEqual(swapped.slice(0,2).map(draft=>draft.nodeKey),[nodes[1].key,nodes[0].key]);
      assert.ok(swapped.every(draft=>draft.provisionalPlacement && !draft.confirmed));
    }
  }
});

test("provisional placements preserve existing choices and avoid malformed, duplicate and conflicting images",()=>{
  const records=quarterfinalDrafts.map(draft=>newReviewDraft({...draft.proposal,status:"review",nodeKey:null,
    imagePlayers:null,issues:["no-reference"]}));
  const locked={...quarterfinalSnapshot,nodes:[{...quarterfinalSnapshot.nodes[0],status:"locked" as const},...quarterfinalSnapshot.nodes.slice(1)]};
  assert.equal(placeUnmatchedBySelectionOrder(records,locked,quarterfinal),records);
  assert.equal(placeUnmatchedBySelectionOrder(records,{...quarterfinalSnapshot,published:true},quarterfinal),records);
  for (const changes of [{issues:["wrong-screen"]}, {issues:["power-conflict"]}, {issues:["participant-mismatch"]},
    {digest:records[0].proposal.digest}, {imagePlayers:[8,7]}, {digest:""}] as const) {
    const candidate=[...records.slice(0,3),{...records[3],proposal:{...records[3].proposal,...changes}}] as typeof records;
    assert.equal(placeUnmatchedBySelectionOrder(candidate,quarterfinalSnapshot,quarterfinal),candidate);
  }
  const current={...quarterfinalSnapshot,nodes:quarterfinalSnapshot.nodes.map((match,index)=>index===3
    ? {...match,status:"complete" as const,winnerId:match.players[0],resultVersion:21,canOverwrite:true} : match)};
  const chosen=assignReviewCard(records[1],"8:1");
  const partial=[records[0],chosen,records[2]];
  const placed=placeUnmatchedBySelectionOrder(partial,current,quarterfinal);
  assert.deepEqual(placed.map(draft=>draft.nodeKey),["8:2","8:1","8:3"]);
  assert.equal(placed[1],chosen);
});

test("a full batch with saved references and only weak evidence is placed provisionally",()=>{
  const weak={...bracketOrderImage,screen:"championship" as const,roundsDeferred:true as const,
    winner:{...one,union:null,season:null,power:{...one.power,digits:null}},
    left:{sideName:null,sideUnion:null},right:{sideName:null,sideUnion:null}};
  const records=quarterfinalSnapshot.nodes.map((_,i)=>newReviewDraft(
    proposeMatch({...weak,index:i+1,digest:`weak-${i}`},quarterfinalSnapshot,quarterfinal,refs)));
  assert.ok(records.every(draft=>draft.nodeKey===null && draft.proposal.issues.includes("side-conflict") &&
    !draft.proposal.issues.includes("no-reference")));
  const placed=placeUnmatchedBySelectionOrder(records,quarterfinalSnapshot,quarterfinal);
  assert.deepEqual(placed.map(draft=>draft.nodeKey),["8:1","8:2","8:3","8:4"]);
  assert.ok(placed.every(draft=>draft.provisionalPlacement && !draft.confirmed));

  const identified={...records[0],proposal:{...records[0].proposal,imagePlayers:[7,8] as [number,number]}};
  const reordered=placeUnmatchedBySelectionOrder([identified,...records.slice(1)],quarterfinalSnapshot,quarterfinal);
  assert.deepEqual(reordered.map(draft=>draft.nodeKey),["8:4","8:1","8:2","8:3"]);
});

test("positive evidence of different participants or power keeps a result out of provisional placement",()=>{
  const disjoint=(column:number)=>Uint8Array.from({length:72*24},(_,i)=>i%72===column ? 255 : 0);
  const a={...features(3,"2345678"),sideName:disjoint(10),sideUnion:disjoint(20)};
  const b={...features(4,"2345679"),sideName:disjoint(40),sideUnion:disjoint(50)};
  const known=[...refs,reference(3,a),reference(4,b)];
  const differentPair=newReviewDraft(proposeMatch({...bracketOrderImage,left:a,right:b,winner:a},snapshot,filter,known));
  assert.ok(differentPair.proposal.issues.includes("participant-mismatch"));
  const otherGroup=newReviewDraft(proposeMatch({...bracketOrderImage,left:a,right:b,winner:a},snapshot,filter,known.slice(2)));
  assert.ok(otherGroup.proposal.issues.includes("participant-mismatch"));
  const inconsistentPower=newReviewDraft(proposeMatch({...bracketOrderImage,
    winner:{...one,power:{...one.power,digits:"9999999"}}},snapshot,filter,refs));
  assert.ok(inconsistentPower.proposal.issues.includes("power-conflict"));
  for (const draft of [differentPair,otherGroup,inconsistentPower]) {
    assert.equal(placeUnmatchedBySelectionOrder([draft],snapshot,filter)[0].nodeKey,null);
  }
});

test("card assignment uses participant evidence before any win badges are available", () => {
  const scan:ScannedMatch={...bracketOrderImage,roundsDeferred:true,rounds:{overall:null,rows:[null,null,null,null,null]}};
  const proposal=proposeMatch(scan,snapshot,filter,refs);
  assert.equal(proposal.status,"candidate");
  assert.equal(proposal.roundEvidence,null);
  assert.deepEqual(proposal.imagePlayers,[1,2]);
  const assignment=newReviewDraft(proposal);
  const inspect=(draft:typeof assignment)=>reviewEligibility([draft],snapshot,filter,false).rows[0];
  assert.deepEqual(inspect(assignment).assignmentBlocking,[]);
  assert.deepEqual(inspect(assignment).blocking,["rounds"]);
  assert.equal(reviewPayload({...assignment,confirmed:true},node,snapshot.tournamentId),null);
  assert.deepEqual(inspect(applyRoundAnalysis(assignment,null)).blocking,["round-unreadable"]);
  const analyzed=applyRoundAnalysis(assignment,bracketOrderImage.rounds);
  assert.equal(inspect(analyzed).ready,false);
  assert.equal(inspect({...analyzed,confirmed:true}).ready,true);
  const contradicted=applyRoundAnalysis(assignment,image.rounds);
  assert.equal(inspect(contradicted).winnerConflict,true);
});

test("unbound power can suggest a match while its visual counterpart is independently checked", () => {
  const unbound=refs.map(ref=>({...ref,source:{...ref.source,kind:"bulk-deck" as const,evidence:null}}));
  const result=proposeMatch(image,snapshot,filter,unbound);
  assert.equal(result.status,"likely");
  assert.deepEqual(result.imagePlayers,[2,1]);
  assert.deepEqual(result.candidates.map(candidate=>candidate.power),["unavailable","unavailable"]);
  assert.equal(newReviewDraft(result).confirmed,false);
  const old={...image,winner:{...one,power:{...one.power,templateVersion:undefined}}};
  assert.notEqual(proposeMatch(old,snapshot,filter,refs).status,"candidate");
});

test("manual image assignment maps left and right wins to the bracket order", () => {
  const initial=newReviewDraft(proposeMatch({...image,left:one,right:two,winner:two},snapshot,filter,[]));
  const assigned=assignReviewCard(initial,node.key);
  const draft={...assigned,confirmed:true};
  assert.equal(reviewEligibility([draft],snapshot,filter,false).rows[0].ready,true);
  const preview=reviewPayload(draft,node,snapshot.tournamentId);
  assert.deepEqual([preview?.attackerId,preview?.defenderId,preview?.winnerId],[1,2,2]);
  assert.deepEqual(preview?.rounds.map(row=>row.winnerId),[2,2,1,2,1]);
});

test("a missing or invalid round winner blocks a confirmed bulk result even with a majority", () => {
  const assignment=assignReviewCard(newReviewDraft(proposeMatch(bracketOrderImage,snapshot,filter,[])),node.key);
  for (const invalid of [null,"invalid" as unknown as RoundWins[4]]) {
    const draft={...assignment,confirmed:true,rounds:["left","left","left","right",invalid] as RoundWins};
    const [review]=reviewEligibility([draft],snapshot,filter,false).rows;
    assert.equal(review.ready,false);
    assert.ok(review.blocking.includes("rounds"));
    assert.equal(reviewPayload(draft,node,snapshot.tournamentId),null);
  }
});

test("a detected reversed player order blocks analysis and the payload", () => {
  const draft={...newReviewDraft(proposeMatch(image,snapshot,filter,refs)),confirmed:true};
  const row=reviewEligibility([draft],snapshot,filter,false).rows[0];
  assert.deepEqual(row.assignmentBlocking,["image-order"]);
  assert.equal(row.ready,false);
  assert.equal(reviewPayload(draft,node,snapshot.tournamentId),null);
});

test("a manual move to a different inferred pair can continue but needs individual confirmation",()=>{
  const drafts=placeReviewCard(quarterfinalDrafts,1,"8:2",null);
  const rows=reviewEligibility(drafts,quarterfinalSnapshot,quarterfinal,false).rows;
  assert.equal(rows[0].assignmentConflict,true);
  assert.equal(rows[1].assignmentConflict,true);
  assert.deepEqual(rows[0].assignmentBlocking,[]);
  const withoutReference=newReviewDraft({...quarterfinalDrafts[3].proposal,imagePlayers:null});
  const assigned=assignReviewCard(withoutReference,"8:4");
  assert.equal(reviewEligibility([assigned],quarterfinalSnapshot,quarterfinal,false).rows[0].assignmentConflict,false);
});

test("publishing, stale brackets, registered results and duplicate inputs block confirmed drafts", () => {
  const auto=newReviewDraft(proposeMatch(bracketOrderImage,snapshot,filter,refs));
  const draft={...auto,confirmed:true};
  const testEligibility=(terms:Parameters<typeof reviewEligibility>)=>reviewEligibility(...terms).rows[0];
  const blocked=[
    testEligibility([[draft],{...snapshot,published:true},filter,false]),
    testEligibility([[draft],snapshot,filter,true]),
    testEligibility([[draft],{...snapshot,nodes:[{...node,resultVersion:20}]},filter,false]),
    testEligibility([[draft,draft],snapshot,filter,false]),
  ];
  assert.deepEqual(blocked.map(row=>row.blocking),[["published"],["stale"],["registered"],["duplicate-image","duplicate-card"]]);
  assert.ok(blocked.every(row=>!row.ready));
});

test("unknown round badges can be corrected, while the wrong screen requires replacement", () => {
  const scan:ScannedMatch={...bracketOrderImage,rounds:{...bracketOrderImage.rounds,rows:[null,"left","right","left","right"]}};
  const initial=newReviewDraft(proposeMatch(scan,snapshot,filter,[]));
  const row=(draft:typeof initial)=>reviewEligibility([draft],snapshot,filter,false).rows[0];
  assert.ok(row(initial).blocking.includes("rounds"));
  const fixed=editReviewDraft(assignReviewCard(initial,node.key),{rounds:bracketOrderImage.rounds.rows});
  assert.equal(row({...fixed,confirmed:true}).ready,true);
  const wrong=newReviewDraft(proposeMatch({...scan,screen:"championship"},snapshot,filter,refs));
  assert.ok(row(wrong).blocking.includes("replace-image"));
});

test("unique scoped power plus both sides gives a proposal in image order", () => {
  const result=proposeMatch(image,snapshot,filter,refs);
  assert.equal(result.status,"candidate");
  assert.equal(result.nodeKey,"16:7");
  assert.deepEqual(result.imagePlayers,[2,1]);
  assert.equal(result.roundEvidence?.overall,"right");
  assert.equal(result.candidates[1].power,"different");
  assert.equal(identifySide(image.left,1,2,refs),false);
});

test("mutable name can favor another person without excluding the correct player", () => {
  const result=proposeMatch({...image,winner:{...one,name:two.name}},snapshot,filter,refs);
  assert.equal(result.status,"candidate");
  assert.equal(result.candidates[0].playerId,1);
});

test("known power collisions abstain even with corroboration or cosmetic similarities", () => {
  const collision=reference(2,{...two,power:one.power});
  for (const shape of [collision,{...collision,features:one}]) {
    const result=proposeMatch(image,snapshot,filter,[refs[0],shape]);
    assert.equal(result.status,"review");
    assert.ok(result.issues.includes("power-collision"));
  }
  const sameSeasonAndUnion=reference(2,{...two,union:one.union,season:one.season});
  assert.equal(proposeMatch(image,snapshot,filter,[refs[0],sameSeasonAndUnion]).status,"candidate");
});

test("earlier stage, other edition, incomplete store and unknown groups stay in review", () => {
  const previous=refs.map(ref=>({...ref,source:{...ref.source,evidence:{...ref.source.evidence!,stage:32 as const}}}));
  for (const records of [previous,refs.slice(0,1),refs.map(ref=>({...ref,tournamentId:42})),[]]) {
    const result=proposeMatch(image,snapshot,filter,records);
    assert.equal(result.status,"review");
    assert.ok(result.issues.includes("no-reference") || result.issues.includes("missing-comparable-reference"));
    assert.ok(!result.issues.includes("power-conflict"));
  }
  const otherGroup=proposeMatch(image,snapshot,{...filter,group:5},refs);
  assert.ok(otherGroup.issues.includes("no-cards"));
  assert.ok(proposeMatch({...image,screen:"championship"},snapshot,filter,refs).issues.includes("wrong-screen"));
  const changed={...snapshot,nodes:[{...node,deckVersions:[201,202] as BracketNode["deckVersions"]}]};
  assert.notEqual(bracketFingerprint(snapshot,filter),bracketFingerprint(changed,filter));
  assert.ok(proposeMatch(image,changed,filter,refs).issues.includes("missing-comparable-reference"));
});

test("contradictory sides, unreadable power, published and already registered cards stay in review", () => {
  assert.ok(proposeMatch({...image,left:one,right:two},snapshot,filter,refs).issues.includes("side-conflict"));
  const unreadable={...image,winner:{...one,power:{...one.power,count:6}}};
  assert.ok(proposeMatch(unreadable,snapshot,filter,refs).issues.includes("power-unreadable"));
  assert.ok(proposeMatch(image,{...snapshot,published:true},filter,refs).issues.includes("published"));
  const complete={...snapshot,nodes:[{...node,status:"complete" as const,winnerId:1,resultVersion:12}]};
  assert.ok(proposeMatch(image,complete,filter,refs).issues.includes("registered"));
});

test("manual fallback, repeats, and staleness do not overwrite a match", () => {
  const held=proposeMatch(image,snapshot,filter,[]);
  assert.equal(reviewBatch([held],snapshot,filter,{0:node.key},false).rows[0].status,"manual");
  assert.deepEqual(reviewBatch([held],snapshot,filter,{},false).missing,[node.key]);
  const duplicate=reviewBatch([held,{...held,index:1},{...held,index:2,digest:"retaken"}],snapshot,filter,
    {0:node.key,1:node.key,2:node.key},false);
  assert.ok(duplicate.rows.slice(0,2).every(row=>row.issues.includes("duplicate-image")));
  assert.ok(duplicate.rows.every(row=>row.status==="review"&&row.issues.includes("duplicate-card")));
  const stale=reviewBatch([held],snapshot,filter,{0:node.key},true);
  assert.equal(stale.rows[0].status,"review");
  assert.ok(stale.rows[0].issues.includes("stale"));
});

test("all seven digits, their start position and band width must be visible", () => {
  const pixels=new Uint8ClampedArray(222*54).fill(255);
  for (let glyph=0;glyph<7;glyph++) for(let y=10;y<45;y++) for(let x=100+glyph*14;x<110+glyph*14;x++) {
    pixels[y*222+x]=40;
  }
  assert.equal(powerGlyphs(pixels).glyphs?.length,7);
  for (const index of [0,3,6]) {
    const cut=pixels.slice();
    for(let y=10;y<45;y++) cut.fill(255,y*222+100+index*14,y*222+110+index*14);
    assert.equal(powerGlyphs(cut).glyphs,null);
  }
});

test("uses authoritative group and phase data and normalizes saved team order", () => {
  const teams=Array.from({length:5},(_,i)=>({team_number:i+1,characters:Array.from({length:5},(_,j)=>
    ({id:i*5+j+1,collection_level:"unknown"}))}));
  assert.equal(teamSignature(teams),teamSignature(teams.toReversed()));
  const parsed=phaseBracket(15,false,{players:[],matches:[{
    key:"16:7",remaining:16,slot:7,phase:"initial",participants:[1,2],registration_ids:[101,102],
    status:"ready",winner_id:null,revision_id:null,upstream:"current",teams:[teams,teams],
  }]});
  assert.equal(scopedNodes(parsed,filter)[0].teamSignatures?.[0],teamSignature(teams));
  assert.deepEqual(scopedNodes(parsed,{...filter,group:6}),[]);
});

test("only the final confirmed files are associated after row, cell and image replacements",()=>{
  const oldA=new File([],"old-round-one"), b=new File([],"row-two"), moved=new File([],"moved-cell");
  const replacement=new File([],"replacement");
  const final=[{file:b,playerId:1},{file:replacement,playerId:1},{file:moved,playerId:2}];
  const images=[
    {file:oldA,frame:{matchProfile:one}}, {file:b,frame:{matchProfile:two}},
    {file:moved,frame:{matchProfile:one}}, {file:replacement,frame:{matchProfile:two}},
  ];
  assert.deepEqual(confirmedDeckProfiles(final,images).map(row=>[row.playerId,row.features.power.digits]),
    [[1,"1234568"],[1,"1234568"],[2,"1234567"]]);
});
