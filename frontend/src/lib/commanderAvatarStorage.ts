import type { ReferenceSession } from "./bulkMatchStorage";

const DB = "nikke-commander-avatars";
const STORE = "avatars";
export type CommanderAvatar = { accountId: number; tournamentId: number; playerId: number; blob: Blob; updatedAt: number; version: 1 };
// Canvas may return PNG when the browser cannot encode WebP.
function isAvatarBlob(blob: unknown): blob is Blob {
  return blob instanceof Blob && blob.size > 0 &&
    (blob.type === "image/webp" || blob.type === "image/png");
}
function assertActive(session: ReferenceSession) {
  if (!session.active()) throw new Error("Avatar session ended");
}
function validId(id: number) { return Number.isSafeInteger(id) && id > 0; }
async function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB, 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Avatar database blocked")); };
    request.onerror = () => reject(request.error ?? new Error("Avatar database open failed"));
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, {keyPath: ["accountId", "tournamentId", "playerId"]});
      store.createIndex("account", "accountId");
      store.createIndex("tournament", ["accountId", "tournamentId"]);
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else { request.result.onversionchange = () => request.result.close(); resolve(request.result); }
    };
  });
}
async function transaction<T>(session: ReferenceSession, mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, set: (value: T) => void, tx: IDBTransaction) => void,
  factory: IDBFactory): Promise<T> {
  assertActive(session);
  const db = await open(factory);
  try {
    assertActive(session);
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let result: T;
      tx.oncomplete = () => { if (session.active()) resolve(result); else reject(new Error("Avatar session ended")); };
      tx.onabort = () => reject(tx.error ?? new Error("Avatar transaction aborted"));
      tx.onerror = event => {
        const request = event.target as IDBRequest | null;
        reject(request?.error ?? tx.error ?? new Error("Avatar transaction failed"));
      };
      try { operation(tx.objectStore(STORE), value => { result = value; }, tx); }
      catch (error) { tx.abort(); reject(error ?? new Error("Avatar operation failed")); }
    });
  } finally { db.close(); }
}
export function listCommanderAvatars(session: ReferenceSession, tournamentId: number, factory = indexedDB) {
  return transaction<CommanderAvatar[]>(session, "readonly", (store, set) => {
    const request = store.index("tournament").getAll([session.accountId, tournamentId]);
    request.onsuccess = () => set(request.result.filter((record: CommanderAvatar) =>
      record.version === 1 && isAvatarBlob(record.blob)));
  }, factory);
}
export function saveCommanderAvatars(session: ReferenceSession, tournamentId: number,
  images: {playerId: number; blob: Blob}[], factory = indexedDB) {
  if (!validId(tournamentId) || !validId(session.accountId) || images.some(image =>
    !validId(image.playerId) || !isAvatarBlob(image.blob))) throw new Error("Invalid avatar");
  return transaction<void>(session, "readwrite", (store, set) => {
    for (const image of images) store.put({...image, accountId: session.accountId, tournamentId, updatedAt: Date.now(), version: 1});
    set(undefined);
  }, factory);
}
export function deleteCommanderAvatars(session: ReferenceSession, tournamentId?: number, playerId?: number, factory = indexedDB) {
  return transaction<void>(session, "readwrite", (store, set, tx) => {
    const request = tournamentId === undefined
      ? store.index("account").openCursor(session.accountId)
      : store.index("tournament").openCursor([session.accountId, tournamentId]);
    request.onsuccess = () => {
      if (!session.active()) { tx.abort(); return; }
      const cursor = request.result;
      if (!cursor) { set(undefined); return; }
      if (playerId === undefined || cursor.value.playerId === playerId) cursor.delete();
      cursor.continue();
    };
  }, factory);
}
export async function avatarWebP(source: Blob | string): Promise<Blob> {
  const blob = typeof source === "string"
    ? new Blob([Uint8Array.from(atob(source), c => c.charCodeAt(0))], {type: "image/png"}) : source;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  try {
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Avatar canvas unavailable");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => {
      if (isAvatarBlob(result)) resolve(result);
      else reject(new Error("Avatar encoding failed"));
    }, "image/webp", .8));
  } finally { bitmap.close(); canvas.width = canvas.height = 0; }
}
