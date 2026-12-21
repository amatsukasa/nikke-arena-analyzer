import {
  MATCH_PROFILE_ALGORITHM, REFERENCE_FORMAT, REFERENCE_TTL,
  type BracketNode, type CardFeatures, type MatchReference, type ReferenceSource,
} from "./bulkMatchTypes";
import type { BulkDeckPhase } from "./bulkDeckScope";
import { teamSignature } from "./bulkMatchBracket";

const DB_NAME = "nikke-bulk-match-references";
const RECORDS = "references";
const SCOPE = "account_tournament";
const EXPIRY = "expires";
export type ReferenceSession = { accountId: number; active: () => boolean };

// The session token remains in the closure and is never written to this database.
export function referenceSession(accountId: number, token: string): ReferenceSession & { expires: number } {
  const expires=(()=>{
    try {
      const encoded=token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");
      const {exp,sub}=JSON.parse(atob(encoded));
      if (sub != null && String(sub) !== String(accountId)) return 0;
      return typeof exp==="number" && Number.isFinite(exp) ? exp*1000 : 0;
    } catch { return 0; }
  })();
  return { accountId, expires, active() {
    try {
      return accountId > 0 && expires>Date.now() && localStorage.getItem("token") === token
        && JSON.parse(localStorage.getItem("user") ?? "null")?.id === accountId;
    } catch {
      return false;
    }
  } };
}

function assertSession(session: ReferenceSession) {
  if (!session.active()) throw new Error("Reference session ended");
}

function openDatabase(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Reference store is blocked")); };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(RECORDS, { keyPath: "id" });
      store.createIndex(SCOPE, ["accountId", "tournamentId"]);
      store.createIndex(EXPIRY, "expiresAt");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close(); else resolve(db);
    };
  });
}

async function transact<T>(session: ReferenceSession, factory: IDBFactory, run: (
  store: IDBObjectStore, set: (value: T) => void, tx: IDBTransaction
) => void): Promise<T> {
  assertSession(session);
  const db = await openDatabase(factory);
  try {
    assertSession(session);
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(RECORDS, "readwrite");
      const store = tx.objectStore(RECORDS);
      let result: T;
      tx.oncomplete = () => session.active() ? resolve(result) : reject(new Error("Reference session ended"));
      tx.onabort = () => reject(tx.error ?? new Error("Reference transaction aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("Reference transaction failed"));
      try { run(store, value => { result = value; }, tx); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally {
    db.close();
  }
}

function beforeWrite(session: ReferenceSession, tx: IDBTransaction) {
  if (session.active()) return true;
  tx.abort();
  return false;
}

function prune(store: IDBObjectStore, session: ReferenceSession, tx: IDBTransaction, now: number) {
  const request = store.index(EXPIRY).openKeyCursor(IDBKeyRange.upperBound(now));
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor || !beforeWrite(session, tx)) return;
    store.delete(cursor.primaryKey);
    cursor.continue();
  };
}

export function listMatchReferences(session: ReferenceSession, tournamentId: number, now = Date.now(), factory = indexedDB) {
  return transact<MatchReference[]>(session, factory, (store, set, tx) => {
    prune(store, session, tx, now);
    const request = store.index(SCOPE).getAll([session.accountId, tournamentId]);
    request.onsuccess = () => set((request.result as MatchReference[]).filter(item => item.expiresAt > now
      && item.format === REFERENCE_FORMAT && item.algorithm === MATCH_PROFILE_ALGORITHM));
  });
}

export function deleteMatchReferences(session: ReferenceSession, tournamentId: number, factory = indexedDB) {
  return transact<void>(session, factory, (store, set, tx) => {
    const request = store.index(SCOPE).openKeyCursor(IDBKeyRange.only([session.accountId, tournamentId]));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || !beforeWrite(session, tx)) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
    set(undefined);
  });
}

async function digest(value: unknown) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

type ReferenceInput = { playerId: number; source: ReferenceSource; features: CardFeatures };

function referenceQuality(card:CardFeatures) {
  return Number(!!card.union)*4 + Number(!!card.season)*4 + Number(!!card.sideName) + Number(!!card.sideUnion)
    + (card.power.quality==="ok" && card.power.templateVersion ? 1+(card.power.margin ?? 0) : 0);
}

async function storeConfirmed(session: ReferenceSession, tournamentId: number, inputs: ReferenceInput[], now: number, factory: IDBFactory) {
  assertSession(session);
  const references = await Promise.all(inputs.map(async ({playerId, source, features}): Promise<MatchReference> => {
    const { snapshotRevision: _snapshot, ...identity } = source;
    const unbound=identity.kind==="bulk-deck" && !identity.evidence;
    return {
      id: await digest([session.accountId, tournamentId, playerId, MATCH_PROFILE_ALGORITHM, identity,
        unbound || identity.kind==="saved-result" ? null : features]),
      format: REFERENCE_FORMAT, algorithm: MATCH_PROFILE_ALGORITHM, accountId: session.accountId,
      tournamentId, playerId, source, features, createdAt: now, expiresAt: now + REFERENCE_TTL,
    };
  }));
  return transact<number>(session, factory, (store, set, tx) => {
    prune(store, session, tx, now);
    let count = 0;
    set(count);
    for (const reference of new Map(references.map(item => [item.id, item])).values()) {
      const existing = store.get(reference.id);
      existing.onsuccess = () => {
        if (!beforeWrite(session, tx)) return;
        if (!existing.result || existing.result.expiresAt <= now ||
          (reference.source.kind==="bulk-deck" && !reference.source.evidence &&
            referenceQuality(reference.features)>referenceQuality(existing.result.features))) {
          store.put(reference);
          set(++count);
        }
      };
    }
  });
}

type DeckReceipt = {
  tournamentId: number; group: number; phase: BulkDeckPhase; requestRevision: string;
  saved: number; expected: number; players: readonly { player_id: number; teams: unknown }[];
};

export async function retainSavedDeckReferences(session: ReferenceSession, receipt: DeckReceipt,
    assignments: readonly { playerId: number; features: CardFeatures }[], now = Date.now(), factory = indexedDB) {
  if (receipt.saved !== receipt.expected || receipt.expected <= 0 || receipt.players.length * 5 !== receipt.expected) return 0;
  const players = new Map(receipt.players.map(player => [player.player_id, player.teams]));
  const fingerprints = new Map(await Promise.all(Array.from(players, async ([id, teams]) => {
    const signature=teamSignature(teams);
    return [id, signature ? await digest(signature) : null] as const;
  })));
  const representatives = new Map<number,CardFeatures>();
  for (const {playerId,features} of assignments) {
    const existing=representatives.get(playerId);
    if (!existing || referenceQuality(features)>referenceQuality(existing)) representatives.set(playerId,features);
  }
  const inputs: ReferenceInput[] = Array.from(representatives).flatMap(([playerId, features]) => {
    const revision = fingerprints.get(playerId);
    // The successful response has no authoritative post-save registration ID
    // or game match scope. The submitted team fingerprint is provenance only.
    if (!revision) return [];
    return [{ playerId, features, source: {
      kind: "bulk-deck", group: receipt.group, registrationPhase: receipt.phase,
      deckVersion: null, evidence: null, revision, snapshotRevision: receipt.requestRevision,
    } }];
  });
  return inputs.length ? storeConfirmed(session, receipt.tournamentId, inputs, now, factory) : 0;
}

export async function attachReviewedDeckEvidence(session: ReferenceSession, tournamentId: number, referenceId: string,
    node: BracketNode, reviewed: boolean, now = Date.now(), factory = indexedDB) {
  if (!reviewed || !node.upstream || node.status !== "ready" || node.resultVersion!==null || node.winnerId!==null) return 0;
  const current=(await listMatchReferences(session,tournamentId,now,factory)).find(item=>item.id===referenceId);
  if (!current || current.source.kind!=="bulk-deck" || current.source.evidence || current.features.power.quality!=="ok"
    || !current.features.power.templateVersion
    || current.source.registrationPhase!==node.registrationPhase ||
    (node.group!==null && current.source.group!==node.group)) return 0;
  const side=node.players.indexOf(current.playerId), deckVersion=node.deckVersions[side], signature=node.teamSignatures?.[side];
  if (side<0 || !deckVersion || !signature || await digest(signature)!==current.source.revision) return 0;
  const source: ReferenceSource = {...current.source, deckVersion,
    evidence:{ tournamentId, group:node.group, stage:node.stage, node:node.key, upstream:node.upstream, deckVersion }};
  // Binding an earlier record cannot extend its original lifetime.
  return storeConfirmed(session,tournamentId,[{playerId:current.playerId,source,features:current.features}],current.createdAt,factory);
}

/** Requires an explicit review and authoritative save receipt. */
export function retainSavedResultReference(session: ReferenceSession, receipt: {
  confirmedByUser: boolean; tournamentId: number; winnerId: number; savedResultVersion: number; node: BracketNode;
}, features: CardFeatures, now = Date.now(), factory = indexedDB) {
  const { node, winnerId, savedResultVersion, tournamentId } = receipt;
  const side = node.players.indexOf(winnerId);
  const deckVersion = node.resultDeckVersions?.[side];
  if (!receipt.confirmedByUser || node.status !== "complete" || node.winnerId !== winnerId || side < 0 || !deckVersion
      || !node.resultRegistrationPhase || node.resultRegistrationPhase!==node.registrationPhase
      || !Number.isSafeInteger(savedResultVersion) || savedResultVersion <= 0 || node.resultVersion !== savedResultVersion
      || !node.upstream) return Promise.resolve(0);
  const source: ReferenceSource = {
    kind: "saved-result", group: node.group, registrationPhase: node.registrationPhase, deckVersion,
    revision: String(savedResultVersion), resultRevision: savedResultVersion,
    evidence: { tournamentId, stage: node.stage, node: node.key, group: node.group, upstream: node.upstream, deckVersion },
  };
  return storeConfirmed(session, tournamentId, [{playerId: winnerId, features, source}], now, factory);
}
