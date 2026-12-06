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

    def request(self, tid, stage=8, group=None, slots=None, reverse=False):
        with self.sessions() as db:
            t = db.get(self.models.Tournament, tid)
            players, nodes, _, _ = self.arena.context(t, db)
            scope = [row for row in nodes.values() if self.bulk.in_scope(row, stage, group)]
            selected = [row for row in scope if row["status"] == "ready" and (slots is None or row["slot"] in slots)]
            matches = []
            for node in selected:
                a, b = node["participants"]
                majority, minority = (b, a) if (node["slot"] % 2 == 0) != reverse else (a, b)
                matches.append({"match_key": node["key"], "registration_phase": node["phase"], "upstream": node["upstream"],
                                "attacker_id": a, "defender_id": b, "registration_ids": node["registration_ids"],
                                "revision_id": None, "winner_id": majority, "rounds": [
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

    def individual(self, tid, row, db):
        return self.main.persist_arena_result(tid, row["match_key"], {
            "rounds": [outcome["winner_id"] for outcome in row["rounds"]], "upstream": row["upstream"],
            "registration_ids": row["registration_ids"], "revision_id": row["revision_id"],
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
                        self.assertEqual(second[0],409 if kind in ("bulk","individual","bulk_decks","deletion") else 200)
                    else:
                        self.assertEqual(first[0],409 if kind=="deletion" else 200)
                        self.assertEqual(second[0],200 if kind=="deletion" else 409)
                    results=[x for x in self.history(tid)["results"] if x["key"]==row["match_key"]]
                    self.assertLessEqual(len(results),1)
                    self.assertTrue(all(len(x["rounds"])==5 for x in results))
