import type { BulkDeckPhase } from "./bulkDeckScope";
import type { InvalidatedResults } from "./resultCorrection";

export const BULK_MATCH_ENABLED = process.env.NEXT_PUBLIC_BULK_MATCH_LAB === "1";
export const BULK_MATCH_SAVE_ENABLED = process.env.NEXT_PUBLIC_BULK_MATCH_SAVE === "1";
export const REFERENCE_FORMAT = 1;
export const MATCH_PROFILE_ALGORITHM = "nikke-card-ja-v1";
export const REFERENCE_TTL = 30 * 24 * 60 * 60 * 1000;

export type MatchStage = 64 | 32 | 16 | 8 | 4 | 2;
export type ImageSide = "left" | "right";
export type PowerReading = {
  templateVersion?: string;
  digits: string | null;
  quality: "ok" | "no-template" | "incomplete" | "uncertain";
  count: number;
  score: number | null;
  margin: number | null;
};
export type CardFeatures = {
  power: PowerReading;
  union: Uint8Array | null;
  season: Uint8Array | null;
  name: Uint8Array | null;
  sideName: Uint8Array | null;
  sideUnion: Uint8Array | null;
};
export type ParticipantCard = Pick<CardFeatures, "sideName" | "sideUnion">;
export type EvidenceScope = {
  tournamentId: number;
  group: number | null;
  stage: MatchStage;
  node: string;
  upstream: string;
  deckVersion: number;
};
type SourceBase = {
  group: number | null;
  registrationPhase: BulkDeckPhase;
  deckVersion: number | null;
  revision: string;
  snapshotRevision?: string;
};
export type ReferenceSource =
  | SourceBase & { kind: "bulk-deck"; evidence: EvidenceScope | null }
  | SourceBase & { kind: "saved-result"; evidence: EvidenceScope; resultRevision: number };

export type MatchReference = {
  id: string;
  format: typeof REFERENCE_FORMAT;
  algorithm: typeof MATCH_PROFILE_ALGORITHM;
  accountId: number;
  tournamentId: number;
  playerId: number;
  source: ReferenceSource;
  features: CardFeatures;
  createdAt: number;
  expiresAt: number;
};

export type BracketNode = {
  key: string;
  stage: MatchStage;
  group: number | null;
  registrationPhase: BulkDeckPhase;
  players: [number | null, number | null];
  deckVersions: [number | null, number | null];
  teamSignatures?: [string | null, string | null];
  resultDeckVersions?: [number | null, number | null];
  resultRegistrationPhase?: BulkDeckPhase;
  status: "locked" | "ready" | "complete";
  winnerId: number | null;
  resultVersion: number | null;
  canOverwrite?: boolean;
  dependentResults?: InvalidatedResults;
  needsReview?: boolean;
  needsReregistration?: boolean;
  upstream: string;
};
export type BracketSnapshot = {
  tournamentId: number;
  registrationScope?: "full_64" | "champion_8";
  published: boolean;
  roster: { id: number; label: string; iconUrl?: string | null }[];
  nodes: BracketNode[];
  bulkResultRevisions?: Record<string,string>;
};

export type RoundWins = [ImageSide | null, ImageSide | null, ImageSide | null, ImageSide | null, ImageSide | null];
export type BadgeLabel = "WIN" | "LOSE";
export type RoundBadgePair = { left: BadgeLabel | null; right: BadgeLabel | null; aligned: boolean };
export type RoundEvidence = {
  overall: ImageSide | null;
  rows: RoundWins;
  badges?: { overall: RoundBadgePair; rounds: RoundBadgePair[] };
};

export function confirmedDeckProfiles(
  assignments: readonly {file:File;playerId:number}[],
  images: readonly {file:File;frame:{matchProfile?:CardFeatures}}[],
) {
  const byFile=new Map(images.map(item=>[item.file,item.frame.matchProfile]));
  return assignments.flatMap(({file,playerId})=>{
    const features=byFile.get(file);
    return features ? [{playerId,features}] : [];
  });
}
export type ScannedMatch = {
  index: number;
  digest: string;
  format: "result";
  screen: "promotion" | "championship";
  winner: CardFeatures;
  left: ParticipantCard;
  right: ParticipantCard;
  rounds: RoundEvidence;
  roundsDeferred?: true;
} | {
  index: number;
  digest: string;
  format: "invalid" | "partial" | "other";
  screen?: never;
};
