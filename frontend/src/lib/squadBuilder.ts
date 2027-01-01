export const EMPTY_SLOT = 9999;
export const SQUAD_KEY = "nikkeari.squads.v1";
export const MAX_FILE = 2 * 1024 * 1024;
export type Board = number[][];
export type SquadSelection = { slots: number[]; excluded: number[] };

export function selectionDraft(included: number[], excluded: number[]): SquadSelection | undefined {
  if (!included.length || included.length > 5 || new Set(included).size !== included.length
    || included.some(id => !Number.isSafeInteger(id) || id <= 0 || id === EMPTY_SLOT || excluded.includes(id))) return;
  return { slots: [...included, ...Array(5 - included.length).fill(EMPTY_SLOT)], excluded: [...excluded] };
}

export type SquadSearch = {
  used: number[];
  target?: number;
  apply?: (ids: number[]) => void;
  manual?: () => void;
  useSelection?: (selection: SquadSelection) => void;
};

export function remainingUnits<T extends {id:number; name:string; is_arena_relevant?:boolean}>(
  characters:T[], used:Map<number,number[]>, excluded:ReadonlySet<number>,
  filters:{arena:boolean; free:boolean; personal:boolean; query:string; adoption?:Record<number,number>}
) {
  const query=filters.query.trim().normalize("NFKC").toLowerCase();
  const counts=filters.adoption;
  return characters.filter(c=>c.id!==EMPTY_SLOT && (!filters.arena||c.is_arena_relevant===true)
    && (!filters.free||!used.has(c.id)) && (!filters.personal||!excluded.has(c.id))
    && c.name.normalize("NFKC").toLowerCase().includes(query))
    .sort((a,b)=>(counts?.[b.id]??0)-(counts?.[a.id]??0)||a.name.localeCompare(b.name,"ja")||a.id-b.id);
}
export type Squad = { name: string; rows: Board };
export type Squads = { format: "nikkeari-squads"; version: 1; selected: number; sets: Squad[] };

export function availableSetName(sets: readonly Squad[], base: string) {
  const names = new Set(sets.map(s => s.name));
  if (!names.has(base)) return base;
  const stem = base.replace(/ [0-9]+$/, "");
  for (let i = 2; ; i++) {
    const suffix = " " + i;
    const candidate = stem.slice(0, 48 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix;
    if (!names.has(candidate)) return candidate;
  }
}

export function emptyBoard(): Board {
  return Array.from({ length: 5 }, () => Array(5).fill(EMPTY_SLOT));
}
export function newLibrary(name: string): Squads {
  return { format: "nikkeari-squads", version: 1, selected: 0, sets: [{ name, rows: emptyBoard() }] };
}

export function place(rows: Board, index: number, slots: readonly number[]) {
  return rows.map((r, i) => i === index ? [...slots] : r);
}

export function swap(rows: Board, a: number, b: number, slotA?: number, slotB?: number) {
  const next = rows.map(r => [...r]);
  if (slotA == null && slotB == null) [next[a], next[b]] = [next[b], next[a]];
  else if (slotA != null && slotB != null) {
    [next[a][slotA], next[b][slotB]] = [next[b][slotB], next[a][slotA]];
  }
  return next;
}

// Omit only the cells that a proposed replacement would overwrite.
export function positions(rows: Board, team = -1, slot?: number) {
  const map = new Map<number, number[]>();
  rows.forEach((row, i) => row.forEach((id, j) => {
    if (id === EMPTY_SLOT || (team === i && (slot == null || j === slot))) return;
    const list = map.get(id) ?? [];
    list.push(i + 1);
    map.set(id, list);
  }));
  return map;
}

export function conflicts(ids: readonly number[], used: Map<number, number[]>) {
  return [...new Set(ids.filter((id, j) => id !== EMPTY_SLOT && (used.has(id) || ids.indexOf(id) !== j)))];
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid squad data");
}
export function parseSquads(raw: string): Squads {
  check(raw.length <= MAX_FILE);
  const value = JSON.parse(raw);
  check(value?.format === "nikkeari-squads" && value.version === 1);
  check(Array.isArray(value.sets) && Number.isInteger(value.selected)
    && value.selected >= 0 && value.selected < value.sets.length);
  const names = new Set<string>();
  const sets = value.sets.map((set: Squad) => {
    check(typeof set?.name === "string" && set.name.trim() === set.name && set.name.length > 0
      && set.name.length <= 48 && !names.has(set.name));
    names.add(set.name);
    check(Array.isArray(set.rows) && set.rows.length === 5 && set.rows.every(row =>
      Array.isArray(row) && row.length === 5 && row.every(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647)));
    return { name: set.name, rows: set.rows };
  });
  return { format: value.format, version: 1, selected: value.selected, sets };
}

export function writeSquads(storage: Pick<Storage, "getItem" | "setItem">, expected: string | null, next: Squads) {
  const raw = JSON.stringify(next);
  check(new Blob([raw]).size <= MAX_FILE);
  if (storage.getItem(SQUAD_KEY) !== expected) return false;
  storage.setItem(SQUAD_KEY, raw);
  return true;
}
