import assert from "node:assert/strict";
import test from "node:test";
import { commanderHeaders, commanderSessionMismatch } from "../src/lib/commanderSession.ts";
import { avatarWebP, listCommanderAvatars, saveCommanderAvatars } from "../src/lib/commanderAvatarStorage.ts";

test("registration requires the original Cookie even when both users can edit", () => {
  const headers = commanderHeaders("session-a", {"Content-Type":"application/json"});
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.equal(commanderSessionMismatch(headers, "session-a"), false);
  assert.equal(commanderSessionMismatch(headers, "session-b"), true);
  assert.equal(commanderSessionMismatch(headers, undefined), true);
  headers.delete("authorization");
  assert.equal(commanderSessionMismatch(headers, "session-a"), true);
  assert.equal(commanderSessionMismatch(new Headers(), "unrelated"), false);
});

const session = { accountId: 1, active: () => true };

for (const event of ["error", "blocked"]) {
  test("IndexedDB open " + event + " rejects with a usable error", async () => {
    const factory = {open() {
      const request: Record<string, () => void> = {};
      queueMicrotask(() => request["on" + event]());
      return request;
    }} as unknown as IDBFactory;
    await assert.rejects(listCommanderAvatars(session, 1, factory), Error);
  });
}

for (const event of ["error", "abort"]) {
  test("IndexedDB " + event + " with null error closes the database and allows retry", async () => {
    let closed = 0;
    const factory = {open() {
      const db = {
        close() { closed++; },
        transaction() {
          const tx = {
            error: null, objectStore: () => ({put() {}}),
            onerror: (_event: unknown) => {}, onabort: () => {}, oncomplete: () => {},
          };
          queueMicrotask(() => {
            if (closed) tx.oncomplete();
            else if (event === "error") tx.onerror({target:{error:null}});
            else tx.onabort();
          });
          return tx;
        },
      };
      const request = {result: db, onsuccess: () => {}};
      queueMicrotask(() => request.onsuccess());
      return request;
    }} as unknown as IDBFactory;
    const save = () => saveCommanderAvatars(session, 1,
      [{playerId: 1, blob: new Blob(["test"], {type:"image/webp"})}], factory);
    await assert.rejects(save(), Error);
    assert.equal(closed, 1);
    await save();
    assert.equal(closed, 2);
  });
}

test("Canvas PNG fallback and WebP survive a mixed avatar save and reload", async () => {
  const rows: unknown[] = [];
  const factory = {open() {
    const db = {close() {}, transaction() {
      const tx = {
        oncomplete() {},
        objectStore: () => ({
          put(row: unknown) { rows.push(row); },
          index: () => ({getAll() {
            const read = {result: rows, onsuccess() {}};
            queueMicrotask(() => read.onsuccess());
            return read;
          }}),
        }),
      };
      queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
      return tx;
    }};
    const request = {result: db, onsuccess() {}};
    queueMicrotask(() => request.onsuccess());
    return request;
  }} as unknown as IDBFactory;

  let output: Blob | null = null;
  const original = Object.getOwnPropertyDescriptors(globalThis);
  const canvas = {
    getContext: () => ({drawImage() {}}),
    toBlob(callback: BlobCallback, type: string) {
      assert.equal(type, "image/webp");
      callback(output);
    },
  };
  try {
    Object.assign(globalThis, {
      document: {createElement: () => canvas},
      createImageBitmap: async () => ({width: 1, height: 1, close() {}}),
    });
    const source = new Blob(["source"], {type: "image/png"});
    output = new Blob(["png"], {type: "image/png"});
    const png = await avatarWebP(source);
    output = new Blob(["webp"], {type: "image/webp"});
    const webp = await avatarWebP(source);
    await saveCommanderAvatars(session, 1, [
      {playerId: 1, blob: png}, {playerId: 2, blob: webp},
    ], factory);
    const saved = await listCommanderAvatars(session, 1, factory);
    assert.deepEqual(saved.map(row => row.blob.type), ["image/png", "image/webp"]);
    for (output of [null, new Blob([], {type: "image/png"}), new Blob(["bad"], {type: "text/plain"})]) {
      await assert.rejects(avatarWebP(source), /Avatar encoding failed/);
    }
  } finally {
    for (const key of ["document", "createImageBitmap"] as const) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
