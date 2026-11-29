import base64
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import cv2
from fastapi.testclient import TestClient
import numpy as np
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
import models
from database import Base
from services import bulk_deck_templates, bulk_decks
from services.character_templates import get_character_template_inventory


class BulkDeckTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(bind=engine, autoflush=False)
        with self.sessions() as db:
            for tid, scope, phase_aware in [(1, "full_64", False), (2, "champion_8", True),
                                             (3, "full_64", True), (4, "champion_8", False)]:
                db.add(models.Tournament(id=tid, name="Test", date=date(2026, 11, 29), created_by=1, publication_status="draft",
                                         registration_scope=scope, legacy_deck_registration_phases=phase_aware))
                for position in range(1, 9):
                    field = {"seed_number": 56 + position} if scope == "full_64" else {"champion_slot": position}
                    db.add(models.Player(id=tid * 100 + position, tournament_id=tid, name="Fixture", **field))
            db.add_all(models.Character(id=id, name=f"Character {id}") for id in [*range(1, 30), 9999])
            db.commit()
        self.actor = SimpleNamespace(id=1, role="admin")

        def get_db():
            with self.sessions() as db:
                yield db

        previous = main.app.dependency_overrides.copy()
        self.addCleanup(lambda: (main.app.dependency_overrides.clear(), main.app.dependency_overrides.update(previous)))
        main.app.dependency_overrides[main.get_db] = get_db
        main.app.dependency_overrides[main.auth_module.get_current_user] = lambda: self.actor
        for target, value in [("main.UPLOAD_DIR", str(self.root)), ("main.PLAYER_ICONS_DIR", self.root),
                              ("services.template_matcher.TEMPLATE_DIR", str(self.root / "templates"))]:
            mock = patch(target, value)
            mock.start()
            self.addCleanup(mock.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def base(self, tournament=1):
        return f"/api/tournaments/{tournament}/bulk-decks/{8 if tournament in (1, 3) else 1}"

    def request(self, tournament=1):
        targets = self.client.get(self.base(tournament)).json()
        return {"phase": "initial", "revision": targets["revision"], "overwrite": False, "players": [
            {"position": t["position"], "player_id": t["player"]["id"], "teams": [
                {"team_number": r, "characters": [
                    {"id": (r - 1) * 5 + s if r < 5 or s < 5 else 9999,
                     "collection_level": "none" if r < 5 or s < 5 else None}
                    for s in range(1, 6)
                ]} for r in range(1, 6)
            ]} for t in targets["targets"]
        ]}

    def test_all_formats_and_phase_storage_match_individual_model_and_replay(self):
        for tid in (1, 2, 3, 4):
            with self.subTest(tid=tid):
                payload = self.request(tid)
                self.assertEqual(self.client.put(self.base(tid), json=payload).json()["saved"], 40)
                self.assertTrue(self.client.put(self.base(tid), json=payload).json()["replayed"])
                with self.sessions() as db:
                    for item in payload["players"]:
                        if tid in (1, 4):
                            stored = db.query(models.DeckSet).filter_by(player_id=item["player_id"]).one()
                            self.assertEqual(bulk_decks._legacy_payload(stored), item["teams"])
                        else:
                            stored = db.query(models.ArenaDeckRegistration).filter_by(player_id=item["player_id"]).one()
                            self.assertEqual((stored.phase, stored.qualification, stored.teams), ("initial", "initial", item["teams"]))

    def test_permissions_and_invalid_requests_are_rejected(self):
        payload = self.request()
        self.actor = SimpleNamespace(id=9, role="contributor")
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 403)
        self.actor = SimpleNamespace(id=1, role="admin")
        self.assertEqual(self.client.put(self.base().replace("/1/", "/99/"), json=payload).status_code, 404)
        self.assertEqual(self.client.put(self.base().replace("/8", "/7"), json=payload).status_code, 409)
        for field, invalid in (("phase", "best8"), ("players", payload["players"][:-1])):
            self.assertEqual(self.client.put(self.base(), json={**payload, field: invalid}).status_code, 422)
        players = payload["players"]
        players[0]["player_id"] = 201
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 409)
        players[0]["player_id"] = 101
        first = players[0]["teams"][0]
        first["team_number"] = 5
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 422)
        first["team_number"] = 1
        first["characters"][0]["collection_level"] = "unknown"
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 422)
        first["characters"][0].update(id=9998, collection_level="none")
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 422)
        with self.sessions() as db:
            db.get(models.Tournament, 1).publication_status = "published"
            db.commit()
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 409)

    def test_conflict_overwrite_confirmation_and_match_history(self):
        initial = self.request()
        self.assertEqual(self.client.put(self.base(), json=initial).status_code, 200)
        initial["overwrite"] = True
        initial["players"][0]["teams"][0]["characters"][0]["id"] = 26
        self.assertEqual(self.client.put(self.base(), json=initial).status_code, 409)
        revision = self.client.get(self.base()).json()["revision"]
        initial.update(revision=revision, overwrite=False)
        self.assertEqual(self.client.put(self.base(), json=initial).status_code, 409)
        initial["overwrite"] = True
        self.assertEqual(self.client.put(self.base(), json=initial).json()["changed_players"], 1)
        with self.sessions() as db:
            db.add(models.Match(tournament_id=1, stage="Best 64", attacker_id=101, defender_id=102, winner_id=101))
            db.commit()
        initial["revision"] = self.client.get(self.base()).json()["revision"]
        initial["players"][0]["teams"][0]["characters"][0]["id"] = 27
        self.assertEqual(self.client.put(self.base(), json=initial).status_code, 409)
        with self.sessions() as db:
            self.assertEqual(db.query(models.Match).one().winner_id, 101)
            self.assertEqual(db.query(models.DeckSet).count(), 8)

    def test_failure_after_partially_flushed_rows_rolls_back_and_retry_works(self):
        payload = self.request()
        add_team = bulk_decks.add_legacy_team
        attempted = 0

        def fail(db, *args):
            nonlocal attempted
            attempted += 1
            add_team(db, *args)
            db.flush()
            if attempted == 17:
                raise RuntimeError("test failure")

        with patch.object(bulk_decks, "add_legacy_team", side_effect=fail):
            self.assertEqual(self.client.put(self.base(), json=payload).status_code, 500)
        with self.sessions() as db:
            self.assertEqual((db.query(models.DeckSet).count(), db.query(models.DeckTeam).count()), (0, 0))
        self.assertEqual(self.client.put(self.base(), json=payload).status_code, 200)

    def test_crop_receipt_scope_and_template_addition_preserve_representative_and_decks(self):
        crop = np.random.default_rng(17).integers(0, 256, (160, 160, 3), dtype=np.uint8)
        source = self.base() + "/players/101/rounds/1/slots/2"
        png = cv2.imencode(".png", crop)[1].tobytes()
        directory = self.root / "templates"
        directory.mkdir()
        old = directory / "char_1_001.png"
        old.write_bytes(cv2.imencode(".png", np.zeros_like(crop))[1].tobytes())
        original = old.read_bytes()
        with patch.object(bulk_deck_templates, "crop_deck_slot", return_value=crop):
            response = self.client.post(source + "/crop?pre_cropped=true", content=png, headers={"Content-Type": "image/png"})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(np.array_equal(cv2.imdecode(np.frombuffer(base64.b64decode(data["png"]), np.uint8), 1), crop))
        self.assertEqual(list(directory.iterdir()), [old])
        choice = {k: data[k] for k in ("receipt", "png")} | {"character_id": 1}
        self.assertEqual(self.client.post(source.replace("/slots/2", "/slots/1") + "/template", json=choice).status_code, 422)
        self.actor = SimpleNamespace(id=9, role="contributor")
        self.assertEqual(self.client.post(source + "/template", json=choice).status_code, 403)
        self.actor = SimpleNamespace(id=1, role="contributor")
        with patch("services.template_matcher.predict_character_match", return_value=SimpleNamespace(character_id=1)):
            self.assertEqual(self.client.post(source + "/template", json=choice).status_code, 403)
        self.actor = SimpleNamespace(id=1, role="admin")
        with patch.object(bulk_deck_templates, "write_accepted_template", side_effect=OSError):
            self.assertEqual(self.client.post(source + "/template", json=choice).status_code, 500)
        self.assertEqual(list(directory.iterdir()), [old])
        installed = self.client.post(source + "/template", json=choice).json()
        self.assertTrue(installed["added"])
        self.assertEqual(installed["filename"], "char_1_002_alt.png")
        self.assertFalse(self.client.post(source + "/template", json=choice).json()["added"])
        self.assertTrue(self.client.post(source + "/template", json={**choice, "character_id": 2}).json()["added"])
        self.assertEqual(get_character_template_inventory(self.root)[1], old)
        self.assertEqual(old.read_bytes(), original)
        self.assertEqual(list(directory.glob("*.tmp")), [])
        with self.sessions() as db:
            self.assertEqual(db.query(models.DeckSet).count(), 0)
            self.assertEqual(db.get(models.Character, 2).template_filename, "char_2_001.png")
