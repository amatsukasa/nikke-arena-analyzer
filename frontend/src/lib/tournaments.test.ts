import assert from "node:assert/strict";
import test from "node:test";
import { defaultChampionshipId, japanDateInputValue } from "./tournaments.ts";

test("the date input advances at JST midnight", () => {
  assert.equal(japanDateInputValue(new Date("2026-12-02T14:59:59Z")), "2026-12-02");
  assert.equal(japanDateInputValue(new Date("2026-12-02T15:00:00Z")), "2026-12-03");
});

test("the date input stays on the same day across 09:00 JST", () => {
  assert.equal(japanDateInputValue(new Date("2026-12-02T23:59:59Z")), "2026-12-03");
  assert.equal(japanDateInputValue(new Date("2026-12-03T00:00:00Z")), "2026-12-03");
});

test("the default title uses the latest eligible event date regardless of list order", () => {
  const titles = [
    { id: 30, date: null },
    { id: 33, date: "2026-12-09" },
    { id: 29, date: "2026-11-02" },
    { id: 25, date: "2026-11-19" },
    { id: 23, date: "2026-11-19" },
  ];
  assert.equal(defaultChampionshipId(titles, new Date("2026-12-02T10:00:00Z")), "25");
});

test("a title becomes eligible at the start of its event date in Japan", () => {
  const titles = [{ id: 35, date: "2026-12-03" }, { id: 29, date: "2026-12-02" }];
  assert.equal(defaultChampionshipId(titles, new Date("2026-12-02T14:59:59Z")), "29");
  assert.equal(defaultChampionshipId(titles, new Date("2026-12-02T15:00:00Z")), "35");
});

test("the form leaves selection open when no dated title is eligible", () => {
  const titles = [{ id: 34, date: null }, { id: 33, date: "2026-12-09" }, { id: 32, date: "2026-11-31" }];
  assert.equal(defaultChampionshipId(titles, new Date("2026-12-02T10:00:00Z")), "");
});
