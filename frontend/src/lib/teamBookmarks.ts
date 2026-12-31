// The lineup is independent of tournament, locale and folder membership.
// Preserve all five positions (including 9999, the arena's empty slot).
export type Lineup = readonly [number, number, number, number, number];
export type Bookmark = {
  slots: Lineup;
  folders: string[];
  note: string;
  savedAt: number;
};
export type Folder = { id: string; name: string };
export type Bookmarks = {
  format: "nikkeari-bookmarks";
  version: 1;
  folders: Folder[];
  teams: Bookmark[];
};

export const STORAGE_KEY = "nikkeari.bookmarks.v1";
export const EMPTY: Bookmarks = { format: "nikkeari-bookmarks", version: 1, folders: [], teams: [] };
export const MAX_NOTE = 500;
export const MAX_NAME = 48;
export const MAX_BYTES = 8 * 1024 * 1024;

export function isLineup(ids: unknown): ids is Lineup {
  return Array.isArray(ids) && ids.length === 5 && ids.every(id => Number.isSafeInteger(id) && id > 0)
    && ids.some(id => id !== 9999);
}

export const lineupKey = (slots: Lineup) => slots.join(",");
// The dashboard aggregates permutations. Only sort when requesting those statistics.
export const detailsKey = (slots: Lineup) => [...slots].sort((a, b) => a - b).join(",");

export function addTeam(data: Bookmarks, slots: Lineup): Bookmarks {
  if (data.teams.some(team => lineupKey(team.slots) === lineupKey(slots))) return data;
  return { ...data, teams: [{ slots, folders: [], note: "", savedAt: Date.now() }, ...data.teams] };
}

export function removeTeam(data: Bookmarks, slots: Lineup): Bookmarks {
  const key = lineupKey(slots);
  return { ...data, teams: data.teams.filter(team => lineupKey(team.slots) !== key) };
}

export function deleteFolder(data: Bookmarks, id: string): Bookmarks {
  return {
    ...data,
    folders: data.folders.filter(f => f.id !== id),
    teams: data.teams.map(team => ({ ...team, folders: team.folders.filter(key => key !== id) })),
  };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid bookmark data");
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
}

// Validate the entire backup before writing anything. Rebuild only known fields.
export function parseBookmarks(raw: string): Bookmarks {
  check(raw.length <= MAX_BYTES);
  const value: unknown = JSON.parse(raw);
  record(value);
  check(value.format === EMPTY.format && value.version === EMPTY.version);
  check(Array.isArray(value.folders) && Array.isArray(value.teams));
  const ids = new Set<string>();
  const names = new Set<string>();
  const keys = new Set<string>();
  const folders = value.folders.map((item: unknown) => {
    record(item);
    const { id, name } = item;
    check(typeof id === "string" && /^f-[a-z0-9-]{1,64}$/.test(id) && !ids.has(id));
    check(typeof name === "string" && name.trim() && name === name.trim()
      && name.length <= MAX_NAME && !names.has(name));
    ids.add(id);
    names.add(name);
    return { id, name };
  });
  const teams = value.teams.map((item: unknown) => {
    record(item);
    const { slots, savedAt, note, folders } = item;
    check(isLineup(slots) && !keys.has(lineupKey(slots)));
    keys.add(lineupKey(slots));
    check(typeof savedAt === "number" && Number.isSafeInteger(savedAt) && savedAt > 0 && savedAt <= 8.64e15);
    check(typeof note === "string" && note.length <= MAX_NOTE);
    check(Array.isArray(folders) && folders.every(id => ids.has(id)) && new Set(folders).size === folders.length);
    return { slots, savedAt, note, folders };
  });
  return { ...EMPTY, folders, teams };
}

export function writeBookmarks(storage: Pick<Storage, "getItem" | "setItem">, expected: string | null, data: Bookmarks) {
  const raw = JSON.stringify(data);
  if (new Blob([raw]).size > MAX_BYTES) throw new Error("Backup too large");
  if (storage.getItem(STORAGE_KEY) !== expected) return false;
  storage.setItem(STORAGE_KEY, raw);
  return true;
}
