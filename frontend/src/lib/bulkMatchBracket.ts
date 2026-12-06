import type { BracketNode, BracketSnapshot, MatchStage } from "./bulkMatchTypes";
import type { ResultCorrectionState } from "./resultCorrection";

export const MATCH_STAGES: MatchStage[] = [64,32,16,8,4,2];
export type MatchFilter = { stage: MatchStage; group: number | null };
type ApiPlayer = { id: number | null; name: string; seed?: number; has_deck?: boolean; icon_url?: string | null };
type ApiTree = { players: ApiPlayer[]; qf_winners: (number | null)[]; sf_winners: (number | null)[]; winner: number | null };
type ApiGroup = ApiTree & { group_id: number };
type ApiNode = ResultCorrectionState & {
  key: string; remaining: MatchStage; slot: number; phase: BracketNode["registrationPhase"];
  participants: BracketNode["players"]; registration_ids: BracketNode["deckVersions"];
  status: BracketNode["status"]; winner_id: number | null; revision_id: number | null;
  teams?: unknown[];
  result_registration_ids?: BracketNode["deckVersions"];
  result_phase?: BracketNode["registrationPhase"];
  legacy_match_id?: number | null; upstream: string; rounds?: number[];
};
type LegacyChampionMatch = {
  bracket_stage: "quarterfinal" | "semifinal" | "final"; bracket_slot: number;
  attacker: ApiPlayer | null; defender: ApiPlayer | null; winner: ApiPlayer | null;
  status: BracketNode["status"]; match_id: number | null; upstream: string[];
  round_results: { round_number: number; winner_id: number }[];
};

const positiveId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

export function teamSignature(value: unknown) {
  if (!Array.isArray(value) || value.length!==5 || value.some(team => !team ||
    !Array.isArray(team.characters) || team.characters.length!==5)) return null;
  const ordered=value.toSorted((a,b)=>a.team_number-b.team_number);
  if (!ordered.every((team,i)=>team.team_number===i+1 && team.characters.every(slot=>slot && positiveId(slot.id)))) return null;
  return JSON.stringify(ordered.map(team=>team.characters.map(slot=>[slot.id,slot.collection_level ?? null])));
}

export function nodeGroup(stage: MatchStage, slot: number): number | null {
  return stage >= 16 ? Math.floor((slot-1)/(stage/16))+1 : null;
}

export function phaseBracket(tournamentId: number, published: boolean, payload: {
  players: ApiPlayer[]; matches: ApiNode[]; bulk_result_revisions?: Record<string,string>;
  bulk_result_overwrite_keys?: string[];
}): BracketSnapshot {
  if (!Array.isArray(payload.players) || !Array.isArray(payload.matches)) throw new Error("Invalid phase bracket");
  const overwrite = new Set(payload.bulk_result_overwrite_keys ?? []);
  const nodes = payload.matches.map((match): BracketNode => {
    if (!MATCH_STAGES.includes(match.remaining) || !positiveId(match.slot)
      || match.slot > match.remaining/2 || match.key !== `${match.remaining}:${match.slot}`
      || !Array.isArray(match.participants) || match.participants.length !== 2
      || !Array.isArray(match.registration_ids) || match.registration_ids.length !== 2
      || !["initial","best8","final"].includes(match.phase)
      || !["locked","ready","complete"].includes(match.status) || typeof match.upstream !== "string") {
      throw new Error("Invalid bracket node");
    }
    return {
      key: match.key, stage: match.remaining, group: nodeGroup(match.remaining,match.slot),
      registrationPhase: match.phase, players: match.participants, deckVersions: match.registration_ids,
      teamSignatures: [teamSignature(match.teams?.[0]),teamSignature(match.teams?.[1])],
      resultDeckVersions: match.result_registration_ids,
      resultRegistrationPhase: match.result_phase,
      status: match.status, winnerId: match.winner_id, resultVersion: match.revision_id,
      canOverwrite: overwrite.has(match.key),
      dependentResults: match.dependent_results,
      needsReview: match.result_needs_review,
      needsReregistration: match.result_needs_reregistration,
      upstream: match.upstream,
    };
  });
  return { tournamentId, published, roster: rosterOf(payload.players), nodes, bulkResultRevisions:payload.bulk_result_revisions };
}

function rosterOf(players: ApiPlayer[]) {
  return Array.from(new Map(players.flatMap(({id,name,icon_url}) =>
    positiveId(id) ? [[id,{id,label:name,iconUrl:icon_url ?? null}] as const] : [])).values());
}

export function legacyFullBracket(tournamentId: number, published: boolean,
    payload: { groups: ApiGroup[]; champion_finals: ApiTree }): BracketSnapshot {
  if (!Array.isArray(payload.groups) || !payload.champion_finals) throw new Error("Invalid tournament bracket");
  const roster = rosterOf(payload.groups.flatMap(group => group.players));
  const ready = new Set(payload.groups.flatMap(g => g.players).filter(p => p.has_deck).map(p => p.id));
  const nodes: BracketNode[] = [];
  // The endpoint already supplies every advancement. Only map its rows to
  // displayable nodes. No result prediction or independent advancement here.
  for (const section of [...payload.groups, payload.champion_finals]) {
    const group = "group_id" in section && positiveId(section.group_id) ? section.group_id : null;
    const stages = group == null ? [8,4,2] as const : [64,32,16] as const;
    const entrants = [section.players.map(p => p.id), section.qf_winners, section.sf_winners];
    const outcomes = [section.qf_winners, section.sf_winners, [section.winner]];
    for (const [index,stage] of stages.entries()) for (let pair = 0; pair < 4 / (2 ** index); pair++) {
      const players: BracketNode["players"] = [entrants[index][pair*2] ?? null, entrants[index][pair*2+1] ?? null];
      const winnerId = outcomes[index][pair] ?? null, slot = group == null ? pair+1 : (group-1)*(stage/16)+pair+1;
      nodes.push({
        key: `${stage}:${slot}`, stage, group, registrationPhase: stage===2 ? "final" : stage<=8 ? "best8" : "initial",
        players, deckVersions: [null,null], winnerId, resultVersion: null,
        status: winnerId ? "complete" : players.every(id => ready.has(id)) ? "ready" : "locked",
        upstream: JSON.stringify([players,winnerId]),
      });
    }
  }
  return { tournamentId,published,roster,nodes };
}

export function legacyChampionBracket(tournamentId: number, published: boolean,
    payload: { tournament_id: number; matches: LegacyChampionMatch[] }): BracketSnapshot {
  if (payload.tournament_id !== tournamentId || !Array.isArray(payload.matches)) throw new Error("Invalid champion bracket");
  const stageMap = {quarterfinal:8,semifinal:4,final:2} as const;
  const roster = rosterOf(payload.matches.flatMap(m => [m.attacker,m.defender].filter(Boolean)));
  const nodes = payload.matches.map((m): BracketNode => {
    const stage = stageMap[m.bracket_stage];
    if (!stage || !positiveId(m.bracket_slot) || m.bracket_slot>stage/2) throw new Error("Invalid match slot");
    return {
      key:`${stage}:${m.bracket_slot}`, stage, group:null, registrationPhase: stage===2 ? "final" : "initial",
      players: [m.attacker?.id ?? null,m.defender?.id ?? null], deckVersions:[null,null],
      status:m.status,winnerId:m.winner?.id ?? null,resultVersion:m.match_id,
      upstream:JSON.stringify([m.upstream,m.round_results]),
    };
  });
  return { tournamentId,published,roster,nodes };
}

export function scopedNodes(snapshot: BracketSnapshot, {stage,group}: MatchFilter) {
  return snapshot.nodes.filter(node => node.stage===stage && (group===null || node.group===group));
}

export function expectedNodeCount({stage,group}: MatchFilter) {
  return stage>=16 && group!==null ? stage/16 : stage/2;
}

export function bracketFingerprint(snapshot: BracketSnapshot, filter: MatchFilter) {
  return JSON.stringify([snapshot.tournamentId,snapshot.registrationScope,snapshot.published,filter,
    scopedNodes(snapshot,filter).toSorted((a,b)=>a.key.localeCompare(b.key)),
    snapshot.bulkResultRevisions?.[`${filter.stage}:${filter.group ?? 0}`] ?? null]);
}
