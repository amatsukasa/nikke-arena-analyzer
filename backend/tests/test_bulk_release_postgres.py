"""Run only against the guarded test database, with fresh schemas and asset roots."""

from concurrent.futures import ThreadPoolExecutor
import base64
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic, sleep
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi import BackgroundTasks, HTTPException, Response
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from database_safety import normalize_postgresql_driver_url, validate_test_database_url
from test_legacy_deck_registration import isolated_test_schema


class BulkReleasePostgresTest(unittest.TestCase):
    def setUp(self):
        try:
            raw = validate_test_database_url(os.environ.get("TEST_DATABASE_URL"),
                                             acceptance_url=os.environ.get("ACCEPTANCE_DATABASE_URL"))
        except RuntimeError as exc:
            self.skipTest(str(exc))
        url = make_url(normalize_postgresql_driver_url(raw))
        if url.query:
            self.skipTest("Use explicit test DB connection details without URL overrides")
        self.engine = self.enterContext(isolated_test_schema(url))
        self.sessions = sessionmaker(bind=self.engine, autoflush=False)
        import main
        import models
        from database import Base
        Base.metadata.create_all(self.engine)
        self.main, self.models = main, models
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.icons = self.root / "player_icons"
        self.actor = SimpleNamespace(id=1, role="admin")
        self.enterContext(patch.object(main, "UPLOAD_DIR", str(self.root)))
        self.enterContext(patch.object(main, "PLAYER_ICONS_DIR", self.icons))
        self.enterContext(patch.dict(os.environ, {"BULK_DECK_REREGISTRATION_ENABLED": "1"}))
        with self.sessions.begin() as db:
            db.add(models.AppUser(id=1, email="bulk-test@example.invalid", hashed_password="unused",
                                  approval_status="active", role="admin"))
            db.add_all(models.Character(id=i, name=f"Character {i}") for i in range(1, 28))

    @staticmethod
    def teams(offset=0):
        return [{"team_number": number, "characters": [
            {"id": offset + (number - 1) * 5 + slot, "collection_level": "none"} for slot in range(1, 6)
        ]} for number in range(1, 6)]

    def fixture(self, phase, scope="full_64", legacy=False):
        from scripts.seed_bulk_deck_phases_local import create_tournament
        with self.sessions.begin() as db:
            tid = create_tournament(db, self.models, self.main.arena_phases, 1, "QA", scope, phase, self.teams())
            if legacy:
                db.get(self.models.Tournament, tid).legacy_deck_registration_phases = False
            return tid

    def snapshot(self, tid, phase):
        from services import bulk_decks
        with self.sessions() as db:
            tournament = db.get(self.models.Tournament, tid)
            if phase == "initial":
                return bulk_decks.targets_payload(tournament, 1, db, self.main.auth_module.SECRET_KEY, self.icons)
            batch = bulk_decks.phase_batch(tournament, 1, phase, db, self.main.auth_module.SECRET_KEY, self.icons)
            return bulk_decks.phase_targets_payload(tournament, phase, batch)

    def request(self, tid, phase, offset=0):
        target = self.snapshot(tid, phase)
        return self.main.bulk_decks.BulkDeckSave(phase=phase, revision=target["revision"], overwrite=True, players=[
            {"position": row["position"], "player_id": row["player"]["id"], "teams": self.teams(offset)}
            for row in target["targets"]
        ])

    def bulk(self, tid, body, db):
        return self.main.persist_bulk_decks(tid, 1, body, db, self.actor)

    def history(self, tid):
        with self.sessions() as db:
            tournament = db.get(self.models.Tournament, tid)
            return self.main.arena_phases.history(tournament, db)

    def synchronized(self, tid, first, second):
        """Hold the first request at its tournament lock until PG sees the second wait."""
        acquired, release = Event(), Event()
        pids = []

        def invoke(db, callback):
            try:
                return 200, callback(db)
            except HTTPException as exc:
                db.rollback()
                return exc.status_code, exc.detail

        def run_first():
            with self.sessions() as db:
                self.main.require_legacy_registration_path(tid, db, self.actor)
                pids.append(db.scalar(text("SELECT pg_backend_pid()")))
                acquired.set()
                if not release.wait(8):
                    raise TimeoutError("Second transaction was not released")
                return invoke(db, first)

        def run_second():
            with self.sessions() as db:
                db.execute(text("SET LOCAL lock_timeout = '7s'"))
                return invoke(db, second)

        with ThreadPoolExecutor(max_workers=2) as workers:
            one = workers.submit(run_first)
            self.assertTrue(acquired.wait(5))
            two = workers.submit(run_second)
            saw_wait = False
            try:
                deadline = monotonic() + 5
                with self.engine.connect() as connection:
                    while monotonic() < deadline and not two.done():
                        if connection.scalar(text(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid)))"
                        ), {"pid": pids[0]}):
                            saw_wait = True
                            break
                        sleep(0.03)
            finally:
                release.set()
            results = one.result(8), two.result(8)
            self.assertTrue(saw_wait, "No PostgreSQL row-lock wait was observed")
            return results

    def test_bulk_and_individual_or_commander_edits_in_both_orders(self):
        for other in ("bulk", "individual", "commander", "roster", "delete"):
            for bulk_first in (True, False):
                with self.subTest(other=other, bulk_first=bulk_first):
                    tid = self.fixture("initial")
                    incoming = self.request(tid, "initial")
                    competitor = self.request(tid, "initial", offset=1)
                    player_id = incoming.players[0].player_id
                    with self.sessions() as db:
                        roster = self.main.bulk_players.target_payload(
                            db.get(self.models.Tournament, tid), 1, db, self.main.auth_module.SECRET_KEY, self.icons
                        )
                    rows = {target["position"]: SimpleNamespace(expected=target["expected"], private_name="New")
                            for target in roster["targets"]}

                    def edit(db):
                        if other == "bulk":
                            return self.bulk(tid, competitor, db)
                        if other == "individual":
                            return self.main.save_teams(tid, {"seed_number": 1, "teams": self.teams(1)}, db, self.actor)
                        if other == "commander":
                            return self.main.update_private_player_name(
                                tid, {"player_id": player_id, "private_name": "New"}, Response(), db, self.actor)
                        if other == "roster":
                            return self.main.persist_bulk_players(tid, 1, rows, {}, db, self.actor)
                        return self.main.delete_tournament(tid, db, self.actor)

                    bulk = lambda db: self.bulk(tid, incoming, db)
                    result = self.synchronized(tid, bulk, edit) if bulk_first else self.synchronized(tid, edit, bulk)
                    expected = ((200, 409) if other in ("bulk", "delete") else (200, 200)) if bulk_first else (
                        200, 404 if other == "delete" else 409)
                    self.assertEqual(tuple(row[0] for row in result), expected)
                    if other != "delete" or bulk_first:
                        count = len(self.history(tid)["registrations"])
                        expected_count = 9 if other == "individual" and bulk_first else (
                            8 if bulk_first or other == "bulk" else 1 if other == "individual" else 0)
                        self.assertEqual(count, expected_count)

    def test_publish_and_bulk_in_both_orders(self):
        for bulk_first in (True, False):
            with self.subTest(bulk_first=bulk_first):
                tid = self.fixture("initial", legacy=True)
                existing = self.request(tid, "initial")
                with self.sessions() as db:
                    self.bulk(tid, existing, db)
                incoming = self.request(tid, "initial", offset=1)
                bulk = lambda db: self.bulk(tid, incoming, db)
                publish = lambda db: self.main.update_tournament_publication(tid, {"published": True}, BackgroundTasks(), db, self.actor)
                with patch.object(self.main, "recompute_snapshot"):
                    result = self.synchronized(tid, bulk, publish) if bulk_first else self.synchronized(tid, publish, bulk)
                self.assertEqual(tuple(row[0] for row in result), (200, 200 if bulk_first else 409))
                with self.sessions() as db:
                    self.assertEqual(db.get(self.models.Tournament, tid).publication_status, "published")
                    teams = db.query(self.models.DeckTeam).join(self.models.DeckSet).join(self.models.Player).filter(
                        self.models.Player.tournament_id == tid).order_by(self.models.DeckTeam.team_number).all()
                    self.assertEqual(len(teams), 40)
                    self.assertEqual(teams[0].char1_id, 2 if bulk_first else 1)
                    with self.assertRaises(HTTPException) as rejected:
                        self.bulk(tid, incoming, db)
                    self.assertEqual(rejected.exception.status_code, 409)

    def test_stage_bulk_competes_with_match_and_individual_registration(self):
        for other in ("match", "phase", "correction", "subsequent"):
            for bulk_first in (True, False):
                with self.subTest(other=other, bulk_first=bulk_first):
                    phase = "final" if other == "subsequent" else "best8"
                    tid = self.fixture(phase)
                    if phase == "best8":
                        initial = self.request(tid, "best8")
                        with self.sessions() as db:
                            self.bulk(tid, initial, db)
                    request = self.request(tid, "best8", offset=1)
                    final_body = self.request(tid, "final", offset=1) if other == "subsequent" else None
                    with self.sessions() as db:
                        tournament = db.get(self.models.Tournament, tid)
                        _, nodes, qualifications, registration = self.main.arena_phases.context(tournament, db)
                        player_id = request.players[0].player_id
                        key = "16:1" if other == "correction" else "8:1"
                        node = nodes[key]
                        winner = node["participants"][1 if other == "correction" else 0]
                        match_payload = {k: node[k] for k in ("upstream", "revision_id", "registration_ids")}
                        match_payload["rounds"] = [winner] * 5
                        individual = {"teams": self.teams(2), "qualification": qualifications[(player_id, "best8")],
                                      "revision_id": registration(player_id, "best8")[1]}

                    def edit(db):
                        if other == "phase":
                            return self.main.persist_arena_registration(tid, player_id, "best8", individual, db, self.actor)
                        if other == "subsequent":
                            return self.bulk(tid, final_body, db)
                        return self.main.persist_arena_result(tid, key, match_payload, db, self.actor)

                    before = self.history(tid)
                    bulk = lambda db: self.bulk(tid, request, db)
                    result = self.synchronized(tid, bulk, edit) if bulk_first else self.synchronized(tid, edit, bulk)
                    expected = (200, 200) if other == "subsequent" else (
                        (200, 200) if other == "correction" and bulk_first else (200, 409))
                    self.assertEqual(tuple(row[0] for row in result), expected)
                    after = self.history(tid)
                    self.assertEqual([r for r in after["registrations"] if r["phase"] == "initial"],
                                     [r for r in before["registrations"] if r["phase"] == "initial"])

    def test_failure_after_partial_phase_or_initial_flush_keeps_history(self):
        for phase in ("initial", "best8", "final"):
            with self.subTest(phase=phase):
                tid = self.fixture(phase)
                body = self.request(tid, phase, offset=1)
                before = self.history(tid)
                with self.sessions() as db:
                    name = "append_registration" if phase == "initial" else "save_registration"
                    original = getattr(self.main.arena_phases, name)
                    calls = 0

                    def fail(*args, **kwargs):
                        nonlocal calls
                        result = original(*args, **kwargs)
                        calls += 1
                        if calls == 2:
                            raise OSError("fixture failure after flush")
                        return result

                    with patch.object(self.main.arena_phases, name, side_effect=fail), self.assertRaises(OSError):
                        self.bulk(tid, body, db)
                    self.assertEqual(calls, 2)
                self.assertEqual(self.history(tid), before)
                with self.sessions() as db:
                    self.assertEqual(self.bulk(tid, body, db)["saved"], 10 if phase == "final" else 40)
                    self.assertTrue(self.bulk(tid, body, db)["replayed"])

    def test_postgres_rejects_character_deletion_with_phase_history(self):
        self.fixture("best8")
        with self.sessions() as db:
            with self.assertRaises(HTTPException) as rejected:
                self.main.delete_character(1, self.actor, db)
            self.assertEqual(rejected.exception.status_code, 409)
            db.rollback()
            self.assertTrue(self.main.delete_character(27, self.actor, db)["ok"])

    @patch.dict(os.environ, {"PLAYER_ICON_SERVER_STORAGE_ENABLED": "1"})
    def test_commander_file_failure_rolls_back_all_rows_and_new_files(self):
        tid = self.fixture("initial", "champion_8")
        with self.sessions() as db:
            tournament = db.get(self.models.Tournament, tid)
            roster = self.main.bulk_players.target_payload(tournament, 1, db, self.main.auth_module.SECRET_KEY, self.icons)
            rows = {target["position"]: SimpleNamespace(expected=target["expected"], private_name="Edited")
                    for target in roster["targets"]}
            before = [(p.id, p.private_name, p.icon_url) for p in db.query(self.models.Player)
                      .filter_by(tournament_id=tid).order_by(self.models.Player.id)]
            icons = {1: b"first-fixture-icon", 2: b"second-fixture-icon"}
            actual_replace = os.replace

            def fail_second(source, target):
                if target.name.endswith(self.main.bulk_players.icon_name(before[1][0], icons[2])):
                    raise OSError("fixture rename failure")
                actual_replace(source, target)

            with patch.object(self.main.bulk_players.os, "replace", side_effect=fail_second), self.assertRaises(OSError):
                self.main.persist_bulk_players(tid, 1, rows, icons, db, self.actor)
            after = [(p.id, p.private_name, p.icon_url) for p in db.query(self.models.Player)
                     .filter_by(tournament_id=tid).order_by(self.models.Player.id)]
            self.assertEqual(before, after)
            self.assertFalse(list(self.icons.rglob("*.webp")))
            self.assertFalse(list(self.icons.rglob("*.tmp")))
            self.assertEqual(self.main.persist_bulk_players(tid, 1, rows, icons, db, self.actor)["saved"], 8)
            self.assertEqual(len(list(self.icons.rglob("*.webp"))), 2)

    @patch.dict(os.environ, {"PLAYER_ICON_SERVER_STORAGE_ENABLED": "1"})
    def test_commander_lost_commit_ack_preserves_referenced_icon(self):
        tid = self.fixture("initial", "champion_8")
        with self.sessions() as db:
            tournament = db.get(self.models.Tournament, tid)
            roster = self.main.bulk_players.target_payload(tournament, 1, db, self.main.auth_module.SECRET_KEY, self.icons)
            rows = {target["position"]: SimpleNamespace(expected=target["expected"], private_name="Edited")
                    for target in roster["targets"]}
            actual_commit = db.commit
            from services.player_icons import encode_webp
            import cv2
            import numpy as np
            png = cv2.imencode(".png", np.zeros((64, 64, 3), dtype=np.uint8))[1].tobytes()
            icons = {1: encode_webp(png)}

            def lose_ack():
                actual_commit()
                raise OSError("fixture lost commit acknowledgement")

            with patch.object(db, "commit", side_effect=lose_ack), self.assertRaises(OSError):
                self.main.persist_bulk_players(tid, 1, rows, icons, db, self.actor)
            player = db.get(self.models.Player, roster["targets"][0]["player"]["id"])
            self.assertEqual(player.private_name, "Edited")
            path = self.icons / f"tournament_{tid}" / player.icon_url.rsplit("/", 1)[1]
            self.assertEqual(path.read_bytes(), icons[1])
            self.assertEqual(self.main.persist_bulk_players(tid, 1, rows, icons, db, self.actor)["saved"], 8)

    def local_avatar_roster(self):
        self.enterContext(patch.dict(os.environ, {"PLAYER_ICON_SERVER_STORAGE_ENABLED": "0"}))
        tid = self.fixture("initial", "champion_8")
        path = self.icons / f"tournament_{tid}" / "seed_1.webp"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"existing-image")
        with self.sessions.begin() as db:
            players = db.query(self.models.Player).filter_by(tournament_id=tid).order_by(
                self.models.Player.champion_slot).all()
            players[0].icon_url = f"/api/uploads/player_icons/tournament_{tid}/{path.name}"
            # Cover creation of missing players as well as updating an existing one.
            for player in players[1:]:
                db.delete(player)
            db.flush()
            targets = self.main.bulk_players.target_payload(
                db.get(self.models.Tournament, tid), 1, db, self.main.auth_module.SECRET_KEY, self.icons)["targets"]
        return tid, targets, path

    def save_local_roster(self, tid, targets, db, name="Edited"):
        rows = {t["position"]: SimpleNamespace(expected=t["expected"], private_name=name) for t in targets}
        return self.main.persist_bulk_players(tid, 1, rows, {1: b"replacement", 2: b"new"}, db, self.actor)

    def assert_local_roster(self, tid, path, name):
        with self.sessions() as db:
            players = db.query(self.models.Player).filter_by(tournament_id=tid).order_by(
                self.models.Player.champion_slot).all()
            self.assertEqual([p.champion_slot for p in players], list(range(1, 9)) if name else [1])
            self.assertEqual([p.private_name for p in players], [name] * len(players))
            self.assertEqual(players[0].icon_url, f"/api/uploads/player_icons/tournament_{tid}/{path.name}")
            self.assertTrue(all(p.icon_url is None for p in players[1:]))
            self.assertEqual([p for p in path.parent.rglob("*") if p.is_file()], [path])
            self.assertEqual(path.read_bytes(), b"existing-image")
            return {"saved": 8, "player_ids": [p.id for p in players]}

    def test_local_icons_rollback_and_replay(self):
        tid, targets, path = self.local_avatar_roster()
        with self.sessions() as db:
            with patch.object(db, "commit", side_effect=OSError("commit failed")), self.assertRaises(OSError):
                self.save_local_roster(tid, targets, db)
            self.assertFalse(db.in_transaction())
            self.assert_local_roster(tid, path, None)
            receipt = self.save_local_roster(tid, targets, db)
            self.assertEqual(self.save_local_roster(tid, targets, db), receipt)
        self.assertEqual(self.assert_local_roster(tid, path, "Edited"), receipt)

    def test_local_icons_replay_after_lost_commit_ack(self):
        tid, targets, path = self.local_avatar_roster()
        with self.sessions() as db:
            commit = db.commit

            def lose_ack():
                commit()
                raise OSError("lost acknowledgement")

            with patch.object(db, "commit", side_effect=lose_ack), self.assertRaises(OSError):
                self.save_local_roster(tid, targets, db)
        receipt = self.assert_local_roster(tid, path, "Edited")
        with self.sessions() as db:
            self.assertEqual(self.save_local_roster(tid, targets, db), receipt)
        self.assertEqual(self.assert_local_roster(tid, path, "Edited"), receipt)

    def test_local_icons_concurrent_registrations(self):
        for name in ("Edited", "Conflicting"):
            with self.subTest(second=name):
                tid, targets, path = self.local_avatar_roster()
                first, second = self.synchronized(
                    tid, lambda db: self.save_local_roster(tid, targets, db),
                    lambda db: self.save_local_roster(tid, targets, db, name))
                receipt = self.assert_local_roster(tid, path, "Edited")
                self.assertEqual(first, (200, receipt))
                if name == "Edited":
                    self.assertEqual(second, first)
                else:
                    self.assertEqual(second[0], 409)

    def test_reregistration_switch_blocks_every_bulk_stage_route_only(self):
        from fastapi.testclient import TestClient
        tid = self.fixture("final", "champion_8")
        snapshot = self.snapshot(tid, "final")
        body = self.request(tid, "final").model_dump()
        pid = body["players"][0]["player_id"]
        route = f"/api/tournaments/{tid}/bulk-decks/1"
        phase_query = "?phase=final"
        inspection_query = f"{phase_query}&revision={snapshot['revision']}"
        deck = f"{route}/players/{pid}/rounds/1"
        headers = {"Authorization": "Bearer " + self.main.auth_module.create_access_token({"sub": "1"})}
        client = TestClient(self.main.app, headers=headers)
        self.addCleanup(client.close)

        def dependency():
            with self.sessions() as db:
                yield db

        with patch.dict(self.main.app.dependency_overrides, {self.main.get_db: dependency}):
            with patch.dict(os.environ, {"BULK_DECK_REREGISTRATION_ENABLED": ""}):
                self.assertIs(client.get(f"/api/tournaments/{tid}").json()["bulk_deck_reregistration_enabled"], False)
                self.assertEqual(client.get(route).status_code, 200)
                for response in (client.get(route + phase_query), client.put(route + phase_query, json=body),
                                 client.post(deck + inspection_query),
                                 client.post(deck + "/slots/1/crop" + inspection_query),
                                 client.post(deck + "/slots/1/template" + inspection_query)):
                    self.assertEqual(response.status_code, 409)
                    self.assertEqual(response.json()["detail"]["code"], "bulk_reregistration_disabled")
                state = client.get(f"/api/tournaments/{tid}/arena-phases").json()
                target = next(row for row in state["registrations"] if row["player_id"] == pid and row["phase"] == "final")
                individual = client.put(f"/api/tournaments/{tid}/arena-phases/players/{pid}/final",
                    json={"qualification": target["qualification"], "revision_id": target["revision_id"], "teams": self.teams(1)})
                self.assertEqual(individual.status_code, 200)
            self.assertIs(client.get(f"/api/tournaments/{tid}").json()["bulk_deck_reregistration_enabled"], True)
            self.assertEqual(client.get(route + phase_query).status_code, 200)

    def template_request(self, tid):
        import cv2
        import numpy as np
        player_id = self.snapshot(tid, "initial")["targets"][0]["player"]["id"]
        identity = [self.actor.id, tid, 1, player_id, 1, 1]
        image = np.random.default_rng(17).integers(0, 256, (160, 160, 3), dtype=np.uint8)
        png = cv2.imencode(".png", image)[1].tobytes()
        expires = int(time.time()) + 60
        service = self.main.bulk_deck_templates
        receipt = service._signature(png, identity, expires, self.main.auth_module.SECRET_KEY)
        return identity, service.TemplateChoice(character_id=1, png=base64.b64encode(png).decode(),
                                                receipt=f"{expires}.{receipt}")

    def test_bulk_template_failure_compensates_and_lost_ack_preserves_file(self):
        from services import template_matcher
        tid = self.fixture("initial")
        identity, choice = self.template_request(tid)
        with patch.object(template_matcher, "TEMPLATE_DIR", str(self.root / "templates")), self.sessions() as db:
            actual_commit = db.commit
            with patch.object(db, "commit", side_effect=OSError("fixture DB commit failure")), self.assertRaises(OSError):
                self.main.persist_bulk_deck_template(identity, choice, db, self.actor)
            self.assertFalse(list((self.root / "templates").glob("*.png")))
            self.assertFalse(list((self.root / "templates").glob("*.tmp")))
            self.assertEqual(db.query(self.models.CharacterTemplateAudit).count(), 0)

            def lose_ack():
                actual_commit()
                raise OSError("fixture lost commit acknowledgement")

            with patch.object(db, "commit", side_effect=lose_ack), self.assertRaises(OSError):
                self.main.persist_bulk_deck_template(identity, choice, db, self.actor)
            self.assertEqual(db.query(self.models.CharacterTemplateAudit).count(), 1)
            self.assertEqual(len(list((self.root / "templates").glob("*.png"))), 1)
            self.assertFalse(self.main.persist_bulk_deck_template(identity, choice, db, self.actor)["added"])

    def test_individual_registration_retains_templates_after_lost_commit_ack(self):
        import cv2
        import numpy as np
        from services import template_matcher
        for case, offset in (("phase", 0), ("champion", 1), ("legacy", 2)):
            with self.subTest(case=case), self.sessions() as db:
                tid = self.fixture("initial", "champion_8" if case == "champion" else "full_64", legacy=case == "legacy")
                player = db.query(self.models.Player).filter_by(tournament_id=tid).order_by(self.models.Player.id).first()
                teams = self.teams(offset)
                char = teams[0]["characters"][0]
                char["add_to_templates"] = char["was_unrecognized"] = True
                char["template_source_url"] = "/api/uploads/cropped/crop_fixture.png"
                parsed = self.main.schemas.ChampionTeamCharacterInput.model_validate(char)
                face = np.random.default_rng(17 + offset).integers(0, 256, (160, 160, 3), dtype=np.uint8)
                templates = self.root / "templates"
                actual_commit = db.commit

                def enter():
                    if case == "phase":
                        return self.main.persist_arena_registration(tid, player.id, "initial",
                            {"qualification": "initial", "revision_id": None, "teams": teams}, db, self.actor)
                    if case == "champion":
                        return self.main.save_champion_teams(tid, player.id,
                            self.main.schemas.ChampionTeamsUpsert(teams=teams), db, self.actor)
                    return self.main.save_teams(tid, {"seed_number": 1, "teams": teams}, db, self.actor)

                with (
                    patch.object(template_matcher, "TEMPLATE_DIR", str(templates)),
                    patch.object(self.main, "prepare_registration_assets", return_value=(set(), [(parsed, face)])),
                    patch.object(self.main, "load_champion_template_source", return_value=(face, 160 * 160 * 3)),
                    patch.object(self.main, "validate_owned_champion_crop_url", side_effect=HTTPException(422)),
                ):
                    with patch.object(db, "commit", side_effect=OSError("fixture failed commit")), self.assertRaises((OSError, HTTPException)):
                        enter()
                    self.assertEqual(list(templates.glob(f"char_{offset + 1}_*.png")), [])
                    self.assertEqual(list(templates.glob("*.pending")), [])

                    def lose_ack():
                        actual_commit()
                        raise OSError("fixture lost commit acknowledgement")

                    with patch.object(db, "commit", side_effect=lose_ack), self.assertRaises((OSError, HTTPException)):
                        enter()
                    asset = db.get(self.models.Character, offset + 1).template_filename
                    self.assertTrue((templates / asset).is_file())
                    self.assertEqual(list(templates.glob("*.pending")), [])
                    self.assertIsNotNone(cv2.imread(str(templates / asset)))

    def test_unreachable_commit_check_keeps_template_hidden_until_recovery(self):
        from services import template_matcher
        from services.template_install_recovery import recover_pending_templates
        from services.template_management import template_operation_lock
        tid = self.fixture("initial")
        identity, choice = self.template_request(tid)
        templates = self.root / "templates"
        with patch.object(template_matcher, "TEMPLATE_DIR", str(templates)), self.sessions() as db:
            actual_commit = db.commit
            with patch.object(self.engine, "connect", wraps=self.engine.connect) as fresh_connect:
                def lose_ack():
                    actual_commit()
                    fresh_connect.side_effect = OSError("fixture database unavailable")
                    raise OSError("fixture lost commit acknowledgement")

                with patch.object(db, "commit", side_effect=lose_ack), self.assertRaises(OSError):
                    self.main.persist_bulk_deck_template(identity, choice, db, self.actor)
            self.assertEqual(len(list(templates.glob("*.pending"))), 1)
            self.assertNotIn(1, template_matcher.get_templates())
            with template_operation_lock(self.root):
                recover_pending_templates(templates, self.engine)
            self.assertIn(1, template_matcher.get_templates())
            self.assertEqual(list(templates.glob("*.pending")), [])

    def test_template_receipt_rejects_changed_scope_and_leaves_assets_untouched(self):
        first = self.fixture("final", "champion_8")
        second = self.fixture("final", "champion_8")
        identity, choice = self.template_request(first)
        other_identity, _ = self.template_request(second)
        snapshot = self.snapshot(first, "final")
        stage_identity = [1, first, 1, snapshot["targets"][0]["player"]["id"], 1, 1, "final", snapshot["revision"]]
        service = self.main.bulk_deck_templates
        png = base64.b64decode(choice.png)
        expiry = int(time.time()) - 60
        expired = choice.model_copy(update={"receipt": f"{expiry}.{service._signature(png, identity, expiry, self.main.auth_module.SECRET_KEY)}"})
        tampered = choice.model_copy(update={"png": base64.b64encode(png + b"x").decode()})
        cases = [
            (identity, expired, self.actor),
            (identity, tampered, self.actor),
            (other_identity, choice, self.actor),
            ([*identity[:4], 2, 1], choice, self.actor),
            (stage_identity, choice, self.actor),
            ([2, *identity[1:]], choice, SimpleNamespace(id=2, role="admin")),
        ]
        with self.sessions() as db:
            for scope, payload, actor in cases:
                with self.subTest(scope=scope), self.assertRaises(HTTPException) as rejected:
                    self.main.persist_bulk_deck_template(scope, payload, db, actor)
                self.assertEqual(rejected.exception.status_code, 422)
                db.rollback()
            self.main.update_private_player_name(first, {"player_id": stage_identity[3], "private_name": "Revised"}, Response(), db, self.actor)
            with self.assertRaises(HTTPException) as rejected:
                self.main.persist_bulk_deck_template(stage_identity, choice, db, self.actor)
            self.assertEqual(rejected.exception.status_code, 409)
            self.assertEqual(db.query(self.models.CharacterTemplateAudit).count(), 0)
            self.assertEqual(db.query(self.models.CharacterTemplateReview).count(), 0)
            self.assertFalse((self.root / "templates").exists())

    def test_concurrent_template_installs_and_quarantine_are_consistent(self):
        from services import template_matcher
        tid = self.fixture("initial")
        other = self.fixture("initial")
        identity, choice = self.template_request(tid)
        identity2, choice2 = self.template_request(other)

        def add(identity, payload):
            with self.sessions() as db:
                return self.main.persist_bulk_deck_template(identity, payload, db, self.actor)

        with patch.object(template_matcher, "TEMPLATE_DIR", str(self.root / "templates")), ThreadPoolExecutor(2) as pool:
            reached, release = Event(), Event()
            original_audit = self.main._template_audit

            def pause_new_file(*args, **kwargs):
                if args[2] == "bulk_add":
                    reached.set()
                    if not release.wait(5):
                        raise TimeoutError("Template operation did not release")
                return original_audit(*args, **kwargs)

            with patch.object(self.main, "_template_audit", side_effect=pause_new_file):
                first = pool.submit(add, identity, choice)
                try:
                    self.assertTrue(reached.wait(5))
                    second = pool.submit(add, identity2, choice2)
                finally:
                    release.set()
                results = first.result(5), second.result(5)
            self.assertEqual([result["added"] for result in results], [True, False])
            asset = results[0]["filename"]
            reached.clear()
            release.clear()
            attempting = Event()

            def disable():
                with self.sessions() as db:
                    return self.main.disable_character_template(1, asset, None, self.actor, db)

            def re_add():
                attempting.set()
                return add(identity2, choice2)

            refresh = self.main._refresh_character_template_metadata

            def pause_quarantine(*args):
                reached.set()
                if not release.wait(5):
                    raise TimeoutError("Quarantine operation did not release")
                return refresh(*args)

            with patch.object(self.main, "_refresh_character_template_metadata", side_effect=pause_quarantine):
                first = pool.submit(disable)
                try:
                    self.assertTrue(reached.wait(5))
                    second = pool.submit(re_add)
                    self.assertTrue(attempting.wait(5))
                    self.assertFalse(second.done())
                finally:
                    release.set()
                self.assertTrue(first.result(5)["ok"])
                self.assertTrue(second.result(5)["added"])
            self.assertIn(1, template_matcher.get_templates())
            self.assertEqual(len(list((self.root / "templates").glob("*.png"))), 1)
            self.assertEqual(len(list((self.root / "template_quarantine").glob("*.png"))), 1)

    def test_legacy_result_analysis_respects_access_and_leaves_no_input_file(self):
        import cv2
        import numpy as np
        from fastapi.testclient import TestClient
        from services import upload_cleanup

        tid = self.fixture("initial", legacy=True)
        with self.sessions.begin() as db:
            db.add(self.models.AppUser(id=2, email="other@example.invalid", hashed_password="unused",
                                       approval_status="active", role="contributor"))

        def dependency():
            with self.sessions() as db:
                yield db

        endpoint = "/api/analyze/match_result"
        form = {"tournament_id": str(tid), "attacker_seed": "1", "defender_seed": "2"}
        png = cv2.imencode(".png", np.zeros((400, 400, 3), dtype=np.uint8))[1].tobytes()
        sample = {"image": ("verification.png", png, "image/png")}
        match = {"rounds": [{"round": 1, "left": "WIN", "right": "LOSE"}], "winner": "left"}

        def process(path):
            self.assertTrue(Path(path).is_file())
            self.assertTrue(Path(path).name.startswith("deck_input_"))
            return match

        token = lambda user_id: {"Authorization": f"Bearer {self.main.auth_module.create_access_token({'sub': str(user_id)})}"}
        client = TestClient(self.main.app)
        self.addCleanup(client.close)
        with (
            patch.dict(self.main.app.dependency_overrides, {self.main.get_db: dependency}),
            patch.object(upload_cleanup, "UPLOAD_ROOT", self.root),
            patch.object(self.main, "extract_match_results", side_effect=process) as extractor,
        ):
            self.assertEqual(client.post(endpoint, data=form, files=sample).status_code, 401)
            self.assertEqual(client.post(endpoint, data=form, files=sample, headers=token(2)).status_code, 403)
            invalid = {"image": ("verification.png", b"invalid", "image/png")}
            self.assertEqual(client.post(endpoint, data=form, files=invalid, headers=token(1)).status_code, 422)
            too_large = {**token(1), "Content-Length": str(22 * 1024**2)}
            self.assertEqual(client.post(endpoint, data=form, files=sample, headers=too_large).status_code, 413)
            extractor.assert_not_called()
            self.assertFalse(list(self.root.glob("*.tmp")))
            response = client.post(endpoint, data=form, files=sample, headers=token(1))
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["rounds"], match["rounds"])
            self.assertIn("no-store", response.headers["Cache-Control"])
            self.assertFalse(list(self.root.glob("*.tmp")))

            with self.sessions.begin() as db:
                db.get(self.models.Tournament, tid).publication_status = "published"
            self.assertEqual(client.post(endpoint, data=form, files=sample, headers=token(1)).status_code, 409)
            extractor.assert_called_once()
