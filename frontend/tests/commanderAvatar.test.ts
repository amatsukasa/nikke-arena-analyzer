import assert from "node:assert/strict";
import test from "node:test";
import { commanderHeaders, commanderSessionMismatch } from "../src/lib/commanderSession.ts";
import { listCommanderAvatars, saveCommanderAvatars } from "../src/lib/commanderAvatarStorage.ts";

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
