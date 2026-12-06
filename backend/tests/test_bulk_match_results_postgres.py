"""Run against the guarded local PostgreSQL database with private test schemas."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
import os
from threading import Barrier, Event
from time import monotonic, process_time, sleep
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi import BackgroundTasks, HTTPException, Response
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from database_safety import normalize_postgresql_driver_url, validate_test_database_url
from test_legacy_deck_registration import isolated_test_schema


class BulkMatchPostgresTest(unittest.TestCase):
    def setUp(self):
        try:
            url = validate_test_database_url(os.environ.get("TEST_DATABASE_URL"),
                                             acceptance_url=os.environ.get("ACCEPTANCE_DATABASE_URL"))
        except RuntimeError as error:
            self.skipTest(str(error))
        self.engine = self.enterContext(isolated_test_schema(make_url(normalize_postgresql_driver_url(url))))
        self.sessions = sessionmaker(bind=self.engine, autoflush=False)
        import main
        import models
        from database import Base
        from services import arena_phases, bulk_match_results
        Base.metadata.create_all(self.engine)
        self.main, self.models, self.arena, self.bulk = main, models, arena_phases, bulk_match_results
        self.actor = SimpleNamespace(id=1, role="admin")
        self.enterContext(patch.dict(os.environ, {"BULK_MATCH_RESULT_SAVE_ENABLED": "1"}))
        with self.sessions.begin() as db:
            db.add(models.AppUser(id=1, email="bulk-result-test@example.invalid", hashed_password="unused", role="admin"))
            db.add_all(models.Character(id=i, name=f"Fixture {i}") for i in range(1, 27))

    @staticmethod
    def teams(offset=0):
        return [{"team_number": n+1, "characters": [{"id": offset+5*n+j+1, "collection_level": "none"}
                 for j in range(5)]} for n in range(5)]

    def fixture(self, scope="champion_8", *, versioned=True, count=None):
        size = 8 if scope == "champion_8" else 64
        with self.sessions.begin() as db:
            t = self.models.Tournament(name="Synthetic arena", date=date(2026, 12, 6), created_by=1,
                registration_scope=scope, publication_status="draft", legacy_deck_registration_phases=versioned,
                legacy_is_champion_arena=True)
            db.add(t)
            db.flush()
            for slot in range(1, (size if count is None else count)+1):
                player = self.models.Player(tournament_id=t.id, name=f"Synthetic {slot}",
                    champion_slot=slot if size == 8 else None, seed_number=slot if size == 64 else None)
                db.add(player)
                db.flush()
                if versioned:
                    self.arena.append_registration(t, player.id, "initial", "initial", self.teams(), db)
            return t.id

    def register_qualified(self, tid, phase):
        with self.sessions.begin() as db:
            t = db.get(self.models.Tournament, tid)
            _, _, qualifications, _ = self.arena.context(t, db)
            for (pid, registered_phase), proof in qualifications.items():
                if registered_phase == phase:
                    self.arena.append_registration(t, pid, phase, proof, self.teams(1), db)

    def request(self, tid, stage=8, group=None, slots=None, reverse=False, include_saved=False):
        with self.sessions() as db:
            t = db.get(self.models.Tournament, tid)
            players, nodes, _, _ = self.arena.context(t, db)
            scope = [row for row in nodes.values() if self.bulk.in_scope(row, stage, group)]
            selected = [row for row in scope if (row["status"] == "ready" or include_saved and row["revision_id"] is not None)
                        and (slots is None or row["slot"] in slots)]
            matches = []
            for node in selected:
                a, b = node["participants"]
                majority, minority = (b, a) if (node["slot"] % 2 == 0) != reverse else (a, b)
                matches.append({"match_key": node["key"], "registration_phase": node["phase"], "upstream": node["upstream"],
                                "attacker_id": a, "defender_id": b, "registration_ids": node["registration_ids"],
                                "revision_id": node["revision_id"], "winner_id": majority, "rounds": [
                                    {"round_number": i+1, "winner_id": pid}
                                    for i, pid in enumerate([majority, minority, majority, minority, majority])]})
            return {"stage": stage, "group": group, "bracket_revision": self.bulk.scope_revision(t, players, scope), "matches": matches}

    def persist(self, tid, body, db=None, *, verify=False, actor=None):
        batch = self.bulk.BatchInput.model_validate(body)
        if db is not None:
            return self.main.persist_arena_bulk_results(tid, batch, db, actor or self.actor, verify_only=verify)
        with self.sessions() as session:
            return self.main.persist_arena_bulk_results(tid, batch, session, actor or self.actor, verify_only=verify)

    def history(self, tid):
        with self.sessions() as db:
            return self.arena.history(db.get(self.models.Tournament, tid), db)

    def individual(self, tid, row, db, invalidated_results=None):
        return self.main.persist_arena_result(tid, row["match_key"], {
            "rounds": [outcome["winner_id"] for outcome in row["rounds"]], "upstream": row["upstream"],
            "registration_ids": row["registration_ids"], "revision_id": row["revision_id"],
            "invalidated_results": invalidated_results,
        }, db, self.actor)

    def test_all_rounds_and_individual_parity(self):
        for scope, stages in (("champion_8", [8,4,2]), ("full_64", [64,32,16,8,4,2])):
            with self.subTest(scope=scope):
                batch, individual = self.fixture(scope), self.fixture(scope)
                for stage in stages:
                    phase = "final" if stage == 2 else "best8" if scope == "full_64" and stage == 8 else None
                    if phase:
                        for tid in (batch, individual):
                            self.register_qualified(tid, phase)
                    body = self.request(batch, stage)
                    other = self.request(individual, stage)
                    self.assertEqual(len(body["matches"]), stage//2)
                    before = self.history(batch)
                    self.assertEqual(self.persist(batch, body, verify=True)["status"], "not_saved")
                    self.assertEqual(self.history(batch), before)
                    self.assertEqual(len(self.persist(batch, body)["matches"]), stage//2)
                    if scope=="full_64":
                        try:
                            with open("/proc/self/status",encoding="ascii") as memory:
                                rss=next(line.split()[1] for line in memory if line.startswith("VmRSS:"))
                            print(f"PHASE4_SERIES stage={stage} rss_kib={rss}",flush=True)
                        except OSError:
                            pass
                    self.assertEqual(self.persist(batch, body)["status"], "already_saved")
                    for match in other["matches"]:
                        with self.sessions() as db:
                            self.individual(individual, match, db)
                projections = []
                for tid in (batch, individual):
                    with self.sessions() as db:
                        self.main.update_tournament_publication(tid,{"published":True},BackgroundTasks(),db,self.actor)
                        t = db.get(self.models.Tournament, tid)
                        state = self.arena.state(t, db)
                        pos = {x["id"]: x["seed_number"] or x["champion_slot"] for x in state["players"]}
                        normalized = [(x["key"], list(map(pos.get, x["participants"])), pos[x["winner_id"]],
                            list(map(pos.get, x["rounds"])), x["phase"], x["result_teams"]) for x in state["matches"]]
                        self.assertEqual(len(normalized), stages[0]-1)
                        self.assertEqual(sum(len(x[3]) for x in normalized), (stages[0]-1)*5)
                        self.assertTrue(all(all(registration is not None for registration in n["result_registration_ids"])
                                            for n in state["matches"]))
                        effective = self.arena.effective_matches(db, [tid])
                        players = db.query(self.models.Player).filter_by(tournament_id=tid).all()
                        ranks = self.main.calculate_player_results(t, players, effective)
                        compositions = {phase: state["statistics"][phase] for phase in state["statistics"]}
                        summary=self.main.get_dashboard_summary_data(t,db)
                        summaries=[summary[key] for key in ("registered_player_count","registered_match_count","registered_team_count")]
                        self.assertEqual(summaries[1],stages[0]-1)
                        analytics=[]
                        for stage in self.arena.ANALYSIS_STAGES:
                            if not self.arena.analysis_applicable(t,stage):
                                continue
                            matchups=self.main.get_dashboard_matchups(tid,db=db,current_user=self.actor,registration_phase=stage)["matchups"]
                            rates=self.main.get_dashboard_character_winrates(tid,db=db,current_user=self.actor,registration_phase=stage)["character_winrates"]
                            detail=self.main.get_dashboard_character_detail(tid,1,db=db,current_user=self.actor,registration_phase=stage)
                            trends=self.main._trends_stats([tid],db,stage,"all")
                            analytics.append((
                                sorted((row["stage"],row["round_number"],row["attacker_name"],row["defender_name"],
                                    row["winner_is_attacker"],row["canonical_attacker"],row["canonical_defender"]) for row in matchups),
                                [(row.get("id"),row.get("count"),row.get("win_count"),row.get("total_matches"),row.get("usage_rate")) for row in rates],
                                [(row.get("count"),row.get("win_count"),row.get("total_matches"),row.get("best_result"))
                                    for row in detail["character_usage"]],
                                [(row.get("canonical_id"),row.get("win_count"),row.get("total_matches"),
                                  row.get("best_result"),row.get("commander_best_result")) for row in detail["team_usage"]],
                                [(row["canonical_id"],row["count"],row["win_count"],row["total_matches"],
                                  row.get("best_result")) for row in trends["team_usage"]],
                                trends["character_usage_by_result"]))
                        projections.append((normalized, {pos[pid]: value for pid,value in ranks.items()}, compositions,summaries,analytics))
                self.assertEqual(projections[0], projections[1])

    def test_partial_group_replay_and_validation(self):
        tid = self.fixture("full_64")
        body = self.request(tid, 64, 2)
        one = {**body, "matches": body["matches"][:1]}
        self.assertEqual(self.persist(tid, one)["status"], "saved")
        committed = self.history(tid)
        with self.assertRaises(HTTPException) as mixed:
            self.persist(tid, body)
        self.assertEqual(mixed.exception.detail["code"], "partial_replay")
        with self.assertRaises(HTTPException) as wrong:
            self.persist(tid, {**one, "group": 3})
        self.assertEqual(wrong.exception.status_code, 422)
        self.assertEqual(self.history(tid), committed)
        self.assertEqual(len(self.persist(tid, self.request(tid, 64, 2))["matches"]), 3)
        self.assertEqual(len(self.persist(tid, self.request(tid, 64))["matches"]), 28)

    def test_mixed_batch_can_replace_confirmed_results_and_replay_atomically(self):
        tid = self.fixture()
        first = self.request(tid, slots={1, 2})
        self.persist(tid, first)
        batch = self.request(tid, include_saved=True)
        self.assertEqual(len(batch["matches"]), 4)
        replaced, unchanged, *new = batch["matches"]
        self.assertIsNotNone(replaced["revision_id"])
        self.assertIsNotNone(unchanged["revision_id"])
        self.assertTrue(all(item["revision_id"] is None for item in new))
        winner = replaced["defender_id"]
        replaced["winner_id"] = winner
        replaced["rounds"] = [{"round_number": rnd, "winner_id": winner} for rnd in range(1, 6)]
        committed = self.history(tid)
        without_approval = {**batch, "matches": [{**replaced, "revision_id": None}, unchanged, *new]}
        with self.assertRaises(HTTPException) as blocked:
            self.persist(tid, without_approval)
        self.assertEqual(blocked.exception.detail["code"], "result_exists")
        self.assertEqual(self.persist(tid, batch, verify=True)["status"], "not_saved")
        self.assertEqual(self.history(tid), committed)

        receipt = self.persist(tid, batch)
        self.assertEqual(receipt["status"], "saved")
        self.assertEqual(len(receipt["matches"]), 4)
        by_key = {row["match_key"]: row for row in receipt["matches"]}
        self.assertNotEqual(by_key["8:1"]["revision_id"], replaced["revision_id"])
        self.assertEqual(by_key["8:1"]["winner_id"], winner)
        self.assertEqual(by_key["8:2"]["revision_id"], unchanged["revision_id"])
        self.assertEqual(self.persist(tid, batch, verify=True)["status"], "already_saved")
        self.assertEqual(self.persist(tid, batch)["status"], "already_saved")
        with self.sessions() as db:
            tournament = db.get(self.models.Tournament, tid)
            state = self.arena.state(tournament, db)
            self.assertEqual(state["statistics"]["initial"]["matches"], 4)
            self.assertEqual(state["matches"][4]["participants"][0], winner)
        self.assertEqual(len(self.history(tid)["results"]), 5)

    def test_overwrite_preserves_dependent_results_and_rejects_a_stale_revision(self):
        tid = self.fixture()
        self.persist(tid, self.request(tid, slots={1, 2}))
        first = self.request(tid, slots={1}, include_saved=True, reverse=True)
        self.persist(tid, first)
        other = {**first, "matches": [{**first["matches"][0], "winner_id": first["matches"][0]["attacker_id"],
                 "rounds": [{"round_number": rnd, "winner_id": first["matches"][0]["attacker_id"]} for rnd in range(1, 6)]}]}
        with self.assertRaises(HTTPException) as stale:
            self.persist(tid, other)
        self.assertEqual(stale.exception.detail["code"], "match_changed")

        self.persist(tid, self.request(tid, stage=4, slots={1}))
        batch = self.request(tid, slots={1, 3}, include_saved=True)
        with self.sessions() as db:
            nodes = self.arena.context(db.get(self.models.Tournament, tid), db)[1]
            self.assertIn("8:1", self.bulk.overwriteable_matches(nodes))
        committed = self.history(tid)
        with self.assertRaises(HTTPException) as protected:
            self.persist(tid, batch)
        self.assertEqual(protected.exception.detail, {"code": "result_impact_changed", "match_keys": ["4:1"]})
        self.assertEqual(self.history(tid), committed)

        correction = self.request(tid, slots={1, 3, 4}, include_saved=True, reverse=True)
        winner = correction["matches"][0]["winner_id"]
        correction["matches"][0]["rounds"] = [{"round_number": rnd, "winner_id": winner} for rnd in range(1, 6)]
        semifinal = next(row for row in committed["results"] if row["key"] == "4:1")
        receipt = self.persist(tid, correction)
        self.assertEqual(receipt["status"], "saved")
        self.assertEqual(self.persist(tid, correction, verify=True)["status"], "already_saved")
        with self.sessions() as db:
            state = self.arena.state(db.get(self.models.Tournament, tid), db)
            active = {row["key"]: row for row in state["matches"]}
            self.assertEqual(active["8:1"]["rounds"], [winner] * 5)
            self.assertEqual(active["4:1"]["revision_id"], semifinal["id"])
            self.assertEqual(active["4:1"]["rounds"], semifinal["rounds"])
            self.assertTrue(active["4:1"]["result_needs_review"])
            self.assertEqual(state["statistics"]["initial"]["matches"], 5)
        winner_change = self.request(tid, slots={1}, include_saved=True)
        winner_change["invalidated_results"] = {"4:1": semifinal["id"] + 1}
        with self.assertRaises(HTTPException) as stale_impact:
            self.persist(tid, winner_change)
        self.assertEqual(stale_impact.exception.detail["code"], "result_impact_changed")
        winner_change["invalidated_results"]["4:1"] = semifinal["id"]
        self.assertEqual(self.persist(tid, winner_change)["status"], "saved")
        self.assertEqual(self.persist(tid, winner_change, verify=True)["status"], "already_saved")
        with self.sessions() as db:
            nodes = self.arena.context(db.get(self.models.Tournament, tid), db)[1]
            self.assertTrue(nodes["4:1"]["result_needs_reregistration"])
            self.assertNotIn(-semifinal["id"], {match.id for match in self.arena.effective_matches(db, [tid])})

    def test_same_winner_correction_preserves_final_decks_and_result(self):
        tid = self.fixture()
        self.persist(tid, self.request(tid))
        self.persist(tid, self.request(tid, stage=4))
        self.register_qualified(tid, "final")
        final = self.persist(tid, self.request(tid, stage=2))["matches"][0]

        correction = self.request(tid, stage=4, include_saved=True)
        for match in correction["matches"]:
            match["rounds"] = [{"round_number": rnd, "winner_id": match["winner_id"]} for rnd in range(1, 6)]
        self.assertEqual(self.persist(tid, correction)["status"], "saved")
        with self.sessions() as db:
            state = self.arena.state(db.get(self.models.Tournament, tid), db)
            active_final = next(row for row in state["matches"] if row["key"] == "2:1")
            self.assertEqual(active_final["revision_id"], final["revision_id"])
            self.assertEqual(active_final["registration_ids"], final["registration_ids"])
            self.assertEqual(active_final["winner_id"], final["winner_id"])
            self.assertEqual(state["statistics"]["final"]["matches"], 1)
            self.assertTrue(active_final["result_needs_review"])
        reviewed = self.request(tid, stage=2, include_saved=True)["matches"][0]
        with self.sessions() as db:
            self.individual(tid, reviewed, db)
            active_final = self.arena.context(db.get(self.models.Tournament, tid), db)[1]["2:1"]
            self.assertFalse(active_final["result_needs_review"])
            self.assertEqual(active_final["registration_ids"], final["registration_ids"])

    def test_correction_cascade_updates_registrations_and_trends_in_both_formats(self):
        for mode, stages in (("champion_8", [8, 4, 2]), ("full_64", [64, 32, 16, 8, 4, 2])):
            for index, stage in enumerate(stages):
                with self.subTest(mode=mode, stage=stage):
                    tid = self.fixture(mode)
                    with self.sessions.begin() as db:
                        tournament = db.get(self.models.Tournament, tid)
                        tournament.championship = self.models.Championship(name="Advancement correction",
                            date=tournament.date, created_by=1, deck_registration_phases=True,
                            is_champion_arena=True, include_in_statistics=True)
                    for current in stages:
                        if current == 8 and mode == "full_64":
                            self.register_qualified(tid, "best8")
                        if current == 2:
                            self.register_qualified(tid, "final")
                        self.persist(tid, self.request(tid, current))
                    original = self.request(tid, stage, slots={1}, include_saved=True)["matches"][0]
                    winner_change = self.request(tid, stage, slots={1}, reverse=True, include_saved=True)
                    affected_keys = [f"{remaining}:1" for remaining in stages[index + 1:]]
                    with self.sessions() as db:
                        tournament = db.get(self.models.Tournament, tid)
                        old = self.arena.context(tournament, db)[1]
                        phases = [phase for phase in self.arena.ANALYSIS_STAGES if self.arena.analysis_applicable(tournament, phase)]
                        def trends_rounds():
                            return sum(row["total_matches"] for phase in phases
                                for row in self.main._trends_stats([tid], db, phase, "all")["team_usage"])
                        before = trends_rounds()
                    affected = {key: old[key]["revision_id"] for key in affected_keys}
                    winner_change["invalidated_results"] = affected
                    if index % 2:
                        self.persist(tid, winner_change)
                    else:
                        with self.sessions() as db:
                            self.individual(tid, winner_change["matches"][0], db, affected)
                    with self.sessions() as db:
                        tournament = db.get(self.models.Tournament, tid)
                        _, nodes, qualifications, _ = self.arena.context(tournament, db)
                        self.assertEqual([key for key in nodes if nodes[key]["result_needs_reregistration"]], affected_keys)
                        self.assertEqual(before - trends_rounds(), 10 * len(affected))
                        relevant = {match.id for match in self.arena.effective_matches(db, [tid])}
                        self.assertTrue({-version for version in affected.values()}.isdisjoint(relevant))
                        self.assertTrue(all(nodes[key]["revision_id"] == row["revision_id"] for key, row in old.items()
                                            if key not in affected and key != original["match_key"]))
                        if stage in (16, 4):
                            entry = nodes[affected_keys[0]]
                            phase = "best8" if stage == 16 else "final"
                            new_winner = winner_change["matches"][0]["winner_id"]
                            self.assertNotIn((original["winner_id"], phase), qualifications)
                            self.assertIn((new_winner, phase), qualifications)
                            self.assertIsNone(entry["registration_ids"][0])
                            self.assertEqual(entry["registration_ids"][1], old[entry["key"]]["registration_ids"][1])
                            self.arena.save_registration(tournament, new_winner, phase, {
                                "qualification": qualifications[(new_winner, phase)], "revision_id": None,
                                "teams": self.teams(1),
                            }, db)
                    if stage in (16, 4):
                        self.persist(tid, self.request(tid, stage // 2, slots={1}))
                        with self.sessions() as db:
                            repaired = self.arena.context(db.get(self.models.Tournament, tid), db)[1][affected_keys[0]]
                            self.assertFalse(repaired["result_needs_reregistration"])
                            self.assertEqual(repaired["result_registration_ids"], repaired["registration_ids"])
                            self.assertNotEqual(repaired["result_registration_ids"][0], old[repaired["key"]]["registration_ids"][0])

    def test_legacy_forms_and_unversioned_decks_are_excluded(self):
        tid = self.fixture()
        body = self.request(tid)
        for scope in ("champion_8", "full_64"):
            legacy=self.fixture(scope,versioned=False)
            with self.assertRaises(HTTPException) as unsupported:
                self.persist(legacy,body)
            self.assertEqual(unsupported.exception.detail["code"],"unsupported_format")
        with self.sessions.begin() as db:
            db.query(self.models.ArenaDeckRegistration).filter_by(id=body["matches"][0]["registration_ids"][0]).delete()
        with self.assertRaises(HTTPException) as stale:
            self.persist(tid,body)
        self.assertEqual(stale.exception.detail["code"],"match_changed")

    def test_local_transaction_measurements(self):
        try:
            from resource import RUSAGE_SELF, getrusage
        except ImportError:
            getrusage = None
        original=self.main.require_tournament_manager
        for size in (1,4,8,16,32):
            tid=self.fixture("full_64")
            body=self.request(tid,64,slots=set(range(1,size+1)))
            lock_acquired=[]
            def acquire(*args,**kwargs):
                tournament=original(*args,**kwargs)
                if kwargs.get("lock"):
                    lock_acquired.append(monotonic())
                return tournament
            start,cpu=monotonic(),process_time()
            with patch.object(self.main,"require_tournament_manager",side_effect=acquire):
                self.assertEqual(len(self.persist(tid,body)["matches"]),size)
            end=monotonic()
            self.assertEqual(len(lock_acquired),1)
            print("PHASE4_PERF "+json.dumps({"matches":size,"bytes":len(json.dumps(body,separators=(",",":")).encode()),
                "transaction_ms":round(1000*(end-start),2),"lock_ms":round(1000*(end-lock_acquired[0]),2),
                "cpu_ms":round(1000*(process_time()-cpu),2),"peak_rss_kib":getrusage(RUSAGE_SELF).ru_maxrss if getrusage else None}),flush=True)
        public=self.fixture("full_64")
        with self.sessions() as db:
            self.main.update_tournament_publication(public,{"published":True},BackgroundTasks(),db,self.actor)

        def read_public():
            start=monotonic()
            with self.sessions() as db:
                summary=self.main._trends_stats([public],db,"league","all")
                self.assertEqual(summary["total_players"],64)
            return round(1000*(monotonic()-start),2)

        baseline=read_public()
        for users in (1,2,3):
            ready=[(tid,self.request(tid)) for tid in (self.fixture() for _ in range(users))]
            barrier=Barrier(users+1,timeout=5)
            def run_writer(entry):
                tid,body=entry
                barrier.wait()
                start=monotonic()
                self.assertEqual(self.persist(tid,body)["status"],"saved")
                return round(1000*(monotonic()-start),2)
            with ThreadPoolExecutor(max_workers=users+1) as workers:
                writes=[workers.submit(run_writer,entry) for entry in ready]
                barrier.wait()
                read_ms=read_public()
                print("PHASE4_CONCURRENT "+json.dumps({"users":users,"read_baseline_ms":baseline,
                    "read_ms":read_ms,"write_ms":[future.result(8) for future in writes]}),flush=True)

    def test_api_contract_permissions_feature_flag_and_lost_response(self):
        tid = self.fixture()
        body = self.request(tid)
        api = f"/api/tournaments/{tid}/arena-phases/bulk-results"
        def db_dependency():
            with self.sessions() as db:
                yield db
        overrides = {self.main.get_db: db_dependency, self.main.auth_module.get_current_user: lambda: self.actor,
                     self.main.auth_module.get_current_user_optional: lambda: self.actor}
        self.enterContext(patch.dict(self.main.app.dependency_overrides, overrides))
        client = TestClient(self.main.app)
        self.addCleanup(client.close)
        with patch.dict(os.environ, {"BULK_MATCH_RESULT_SAVE_ENABLED": "0"}):
            self.assertEqual(client.post(api,json=body).status_code, 404)
        state = client.get(f"/api/tournaments/{tid}/arena-phases").json()
        self.assertEqual(state["bulk_result_revisions"]["8:0"], body["bracket_revision"])
        for invalid in [{**body, "matches": []}, {**body, "stage": "8"}, {**body, "group": True},
                        {**body, "matches": body["matches"]*9}, {**body, "image": "no"},
                        {**body, "matches": [dict(body["matches"][0], attacker_id=-1)]},
                        {**body, "matches": [dict(body["matches"][0], attacker_id=True)]},
                        {**body, "matches": [dict(body["matches"][0], winner_id=999999)]},
                        {**body, "matches": [dict(body["matches"][0], rounds=body["matches"][0]["rounds"][:1]*5)]}]:
            self.assertEqual(client.post(api,json=invalid).status_code, 422)
        self.assertEqual(client.post(api,content=" "*33000,headers={"Content-Type":"application/json"}).status_code,413)
        self.assertEqual(client.post(api,content="{}").status_code,415)
        with patch.dict(self.main.app.dependency_overrides, {self.main.auth_module.get_current_user:
            lambda: SimpleNamespace(id=91,role="contributor")}):
            self.assertEqual(client.post(api,json=body).status_code,403)
        with self.sessions.begin() as db:
            db.get(self.models.Tournament,tid).publication_status="published"
        self.assertEqual(client.post(api,json=body).status_code,409)
        with self.sessions.begin() as db:
            db.get(self.models.Tournament,tid).publication_status="draft"
        self.assertEqual(client.post(api+"/verify",json=body).json()["status"],"not_saved")
        # Simulate a transport that discards the first successful response.
        client.post(api,json=body)
        after = self.history(tid)
        self.assertEqual(len(after["results"]),4)
        proof=client.post(api+"/verify",json=body)
        self.assertEqual(proof.json()["status"],"already_saved")
        self.assertEqual(client.post(api,json=body).json(),proof.json())
        self.assertEqual(self.history(tid),after)

    def test_rollbacks_after_flushed_revisions_and_before_commit(self):
        for size,fail_at in ((8,3),(64,16)):
            with self.subTest(size=size,fail_at=fail_at):
                tid=self.fixture("full_64" if size==64 else "champion_8")
                other=self.fixture()
                body=self.request(tid,size)
                before, untouched=self.history(tid), self.history(other)
                append=self.arena.append_result
                written=0
                def fail_after_flush(tournament,node,rounds,db):
                    nonlocal written
                    result=append(tournament,node,rounds,db)
                    written+=1
                    db.flush()
                    if written==fail_at:
                        raise RuntimeError("Synthetic mid-batch failure after history and round JSON")
                    return result
                with patch.object(self.arena,"append_result",side_effect=fail_after_flush):
                    with self.assertRaises(RuntimeError):
                        self.persist(tid,body)
                with self.sessions() as db, patch.object(db,"commit",side_effect=RuntimeError("Before commit")):
                    with self.assertRaises(RuntimeError):
                        self.persist(tid,body,db)
                self.assertEqual(self.history(tid),before)
                self.assertEqual(self.history(other),untouched)

    def pair(self, tid, first, second):
        held, release = Event(), Event()
        pid = []
        def invoke(callback, lock_first):
            with self.sessions() as db:
                db.execute(text("SET LOCAL lock_timeout='8s'"))
                if lock_first:
                    self.main.require_tournament_manager(tid, db, self.actor, lock=True)
                    pid.append(db.scalar(text("SELECT pg_backend_pid()")))
                    held.set()
                    if not release.wait(10):
                        raise TimeoutError("No second session")
                try:
                    return 200, callback(db)
                except HTTPException as error:
                    db.rollback()
                    return error.status_code,error.detail
        with ThreadPoolExecutor(max_workers=2) as workers:
            first_result=workers.submit(invoke,first,True)
            self.assertTrue(held.wait(4))
            second_result=workers.submit(invoke,second,False)
            saw_wait=False
            try:
                with self.engine.connect() as connection:
                    deadline=monotonic()+4
                    while monotonic()<deadline and not second_result.done():
                        if connection.scalar(text("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid)))"),{"pid":pid[0]}):
                            saw_wait=True
                            break
                        sleep(.025)
            finally:
                release.set()
            self.assertTrue(saw_wait,"Expected a PostgreSQL tournament row lock wait")
            return first_result.result(8),second_result.result(8)

    def test_competing_writers_in_both_orders(self):
        for kind in ("bulk","individual","registration","bulk_decks","commander","upstream","publication","deletion"):
            for bulk_first in (True,False):
                with self.subTest(kind=kind,bulk_first=bulk_first):
                    tid=self.fixture("full_64" if kind=="publication" else "champion_8")
                    stage=64 if kind=="publication" else 8
                    if kind=="upstream":
                        upstream=self.request(tid)
                        self.persist(tid,upstream)
                        upstream_edit=dict(upstream["matches"][0])
                        upstream_edit["revision_id"]=next(row["id"] for row in self.history(tid)["results"] if row["key"]=="8:1")
                        upstream_edit["rounds"]=[{"round_number":i,"winner_id":upstream_edit["defender_id"]} for i in range(1,6)]
                        stage=4
                    body=self.request(tid,stage,slots={1})
                    row=body["matches"][0]
                    different=self.request(tid,stage,slots={1},reverse=True)
                    if kind=="bulk_decks":
                        with self.sessions() as db:
                            target=self.main.bulk_decks.targets_payload(db.get(self.models.Tournament,tid),1,db,
                                self.main.auth_module.SECRET_KEY,self.main.PLAYER_ICONS_DIR)
                        decks=self.main.bulk_decks.BulkDeckSave(phase="initial",revision=target["revision"],overwrite=True,players=[
                            {"position":item["position"],"player_id":item["player"]["id"],"teams":self.teams(1)}
                            for item in target["targets"]])
                    save=lambda db:self.persist(tid,body,db)
                    def other(db):
                        if kind=="bulk": return self.persist(tid,different,db)
                        if kind=="individual": return self.individual(tid,different["matches"][0],db)
                        if kind=="registration":
                            return self.main.persist_arena_registration(tid,row["attacker_id"],"initial",
                                {"qualification":"initial","revision_id":row["registration_ids"][0],"teams":self.teams(1)},db,self.actor)
                        if kind=="bulk_decks": return self.main.persist_bulk_decks(tid,1,decks,db,self.actor)
                        if kind=="commander":
                            return self.main.update_private_player_name(tid,{"player_id":row["attacker_id"],"private_name":"Synthetic change"},Response(),db,self.actor)
                        if kind=="upstream": return self.individual(tid,upstream_edit,db)
                        if kind=="publication":
                            return self.main.update_tournament_publication(tid,{"published":True},BackgroundTasks(),db,self.actor)
                        return self.main.delete_tournament(tid,db,self.actor)
                    first,second=self.pair(tid,save,other) if bulk_first else self.pair(tid,other,save)
                    if bulk_first:
                        self.assertEqual(first[0],200)
                        self.assertEqual(second[0],409 if kind in ("bulk","individual","bulk_decks","deletion","upstream") else 200)
                    else:
                        self.assertEqual(first[0],409 if kind=="deletion" else 200)
                        self.assertEqual(second[0],200 if kind=="deletion" else 409)
                    results=[x for x in self.history(tid)["results"] if x["key"]==row["match_key"]]
                    self.assertLessEqual(len(results),1)
                    self.assertTrue(all(len(x["rounds"])==5 for x in results))
