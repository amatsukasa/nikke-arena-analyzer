import base64
import os
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
import models
from database import Base
from services import bracket_image, bulk_players


def png(image):
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def screenshot():
    image = Image.new("RGB", (800, 1600), "#eeeaf9")
    draw = ImageDraw.Draw(image)
    for center in (640, 816, 1168, 1344):
        draw.rectangle((25, center - 30, 250, center + 30), "#70448d")
        draw.rectangle((550, center - 30, 775, center + 30), "#70448d")
    return png(image)


class BulkPlayersTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"PLAYER_ICON_SERVER_STORAGE_ENABLED": "1"}))
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.session = sessionmaker(bind=engine, autoflush=False)
        with self.session() as db:
            from datetime import date
            db.add_all([
                models.Tournament(id=1, name="Test 64", date=date(2026, 11, 28), created_by=1),
                models.Tournament(id=2, name="Test 8", date=date(2026, 11, 28), created_by=1, registration_scope="champion_8"),
                models.Tournament(id=3, name="Published", date=date(2026, 11, 28), created_by=1, publication_status="published"),
                models.Player(id=33, name="Player 57", seed_number=57, tournament_id=1, private_name="Old"),
            ])
            db.commit()
        self.actor = SimpleNamespace(id=1, role="contributor")

        def get_db():
            with self.session() as db:
                yield db

        old = dict(main.app.dependency_overrides)
        self.addCleanup(lambda: (main.app.dependency_overrides.clear(), main.app.dependency_overrides.update(old)))
        main.app.dependency_overrides[main.get_db] = get_db
        main.app.dependency_overrides[main.auth_module.get_current_user] = lambda: self.actor
        main.app.dependency_overrides[main.auth_module.get_current_user_optional] = lambda: self.actor
        root = patch("main.PLAYER_ICONS_DIR", self.root / "player_icons")
        root.start()
        self.addCleanup(root.stop)
        root = patch("main.UPLOAD_DIR", str(self.root))
        root.start()
        self.addCleanup(root.stop)
        root = patch("services.upload_cleanup.UPLOAD_ROOT", self.root)
        root.start()
        self.addCleanup(root.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def base(self, tid=1, group=1):
        return f"/api/tournaments/{tid}/bulk-players/{group}"

    def payload(self, url):
        result = self.client.get(url)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers["cache-control"], "private, no-store")
        return {"players": [
            {"position": row["position"], "expected": row["expected"],
             "private_name": row["player"]["private_name"] if row["player"] else None}
            for row in result.json()["targets"]
        ]}

    def test_group_boundaries_reuse_blank_unicode_and_retry(self):
        self.assertEqual([p["number"] for p in self.client.get(self.base()).json()["targets"]], list(range(1, 9)))
        url = self.base(group=8)
        self.assertEqual([p["number"] for p in self.client.get(url).json()["targets"]], list(range(57, 65)))
        rows = self.payload(url)
        rows["players"][0]["private_name"] = "한字é⭐"
        rows["players"][1]["private_name"] = " "
        rows["players"][2]["private_name"] = "한" * 50
        before = self.client.put(url, json=rows)
        after = self.client.put(url, json=rows)
        self.assertEqual(before.status_code, 200)
        self.assertEqual(before.json(), after.json())
        self.assertEqual(before.json()["player_ids"][0], 33)
        with self.session() as db:
            self.assertEqual(db.query(models.Player).count(), 8)
            self.assertEqual(db.get(models.Player, 33).private_name, "한字é⭐")
            self.assertIsNone(db.query(models.Player).filter_by(seed_number=58).one().private_name)
            self.assertEqual(db.get(models.Player, 33).name, "Player 57")

    def test_champion_slots_and_stale_updates(self):
        url = self.base(tid=2)
        self.assertEqual(self.client.get(self.base(tid=2, group=2)).status_code, 422)
        rows = self.payload(url)
        self.assertEqual(self.client.put(url, json=rows).status_code, 200)
        self.assertEqual(self.client.put(url, json=rows).status_code, 200)
        rows["players"][0]["private_name"] = "stale"
        self.assertEqual(self.client.put(url, json=rows).status_code, 409)
        with self.session() as db:
            self.assertEqual([p.champion_slot for p in db.query(models.Player).filter_by(tournament_id=2)
                              .order_by(models.Player.champion_slot)], list(range(1, 9)))
            self.assertIsNone(db.query(models.Player).filter_by(tournament_id=2, champion_slot=1).one().seed_number)

    def test_disabled_server_storage_preserves_old_files_and_registers_all_slots(self):
        root = self.root / "player_icons" / "tournament_1"
        root.mkdir(parents=True)
        prior = root / "seed_57.webp"
        prior.write_bytes(b"legacy avatar")
        old_url = "/api/uploads/player_icons/tournament_1/seed_57.webp"
        with self.session() as db:
            db.get(models.Player, 33).icon_url = old_url
            db.commit()
        with patch.dict(os.environ, {"PLAYER_ICON_SERVER_STORAGE_ENABLED": "0"}):
            for tournament, group in [(1, n) for n in range(1, 9)] + [(2, 1)]:
                url = self.base(tournament, group)
                rows = self.payload(url)
                for row in rows["players"]:
                    row["icon"] = base64.b64encode(png(Image.new("RGB", (40, 40), "blue"))).decode("ascii")
                result = self.client.put(url, json=rows)
                self.assertEqual(result.status_code, 200, result.text)
                targets = self.client.get(url).json()["targets"]
                self.assertEqual(result.json()["player_ids"], [target["player"]["id"] for target in targets])
        self.assertEqual(list((self.root / "player_icons").rglob("*.webp")), [prior])
        self.assertEqual(prior.read_bytes(), b"legacy avatar")
        with self.session() as db:
            self.assertEqual(db.query(models.Player).count(), 72)
            self.assertEqual(db.get(models.Player, 33).icon_url, old_url)
            self.assertEqual(db.query(models.Player).filter(models.Player.icon_url.isnot(None)).count(), 1)

    def test_published_icon_restore_is_read_only_and_authorized(self):
        url = self.base(tid=2)
        self.assertEqual(self.client.put(url, json=self.payload(url)).status_code, 200)
        with self.session() as db:
            db.get(models.Tournament, 2).publication_status = "published"
            db.commit()
        self.assertEqual(self.client.get(url).status_code, 409)
        read = self.client.get(url + "?icons_only=1")
        self.assertEqual(read.status_code, 200)
        self.assertEqual(self.client.post(url + "/analyze?icons_only=1", content=screenshot(), headers={"content-type":"image/png"}).status_code, 200)
        rows = {"players":[{"position": row["position"], "expected":row["expected"], "private_name":"new"} for row in read.json()["targets"]]}
        self.assertEqual(self.client.put(url + "?icons_only=1", json=rows).status_code, 409)
        self.actor.id = 999
        self.assertEqual(self.client.get(url + "?icons_only=1").status_code, 403)
        with self.session() as db:
            self.assertEqual(db.query(models.Player).filter_by(tournament_id=2).count(), 8)
            self.assertEqual(db.query(models.Player).filter_by(tournament_id=2, private_name="new").count(), 0)

    def test_file_failure_rolls_back_and_preserves_older_icon(self):
        url = self.base(group=8)
        root = self.root / "player_icons" / "tournament_1"
        root.mkdir(parents=True)
        prior = root / "seed_57.webp"
        prior.write_bytes(b"previous icon")
        with self.session() as db:
            db.get(models.Player, 33).icon_url = "/api/uploads/player_icons/tournament_1/seed_57.webp"
            db.commit()
        rows = self.payload(url)
        icon = base64.b64encode(png(Image.new("RGB", (40, 40), "blue"))).decode("ascii")
        rows["players"][0]["icon"] = icon
        rows["players"][1]["icon"] = icon
        replace = bulk_players.os.replace

        def fail_second(source, target):
            if "bulk_33_" not in target.name:
                raise OSError()
            replace(source, target)

        with patch("services.bulk_players.os.replace", side_effect=fail_second):
            self.assertEqual(self.client.put(url, json=rows).status_code, 503)
        self.assertEqual(list(root.iterdir()), [prior])
        self.assertEqual(prior.read_bytes(), b"previous icon")
        with self.session() as db:
            self.assertEqual(db.query(models.Player).count(), 1)
            self.assertTrue(db.get(models.Player, 33).icon_url.endswith("seed_57.webp"))
        rows["players"][0].pop("icon")
        self.assertEqual(self.client.put(url, json=rows).status_code, 200)
        with self.session() as db:
            self.assertTrue(db.get(models.Player, 33).icon_url.endswith("seed_57.webp"))
            player = db.query(models.Player).filter_by(seed_number=58).one()
            url = player.icon_url
            self.assertIn("/bulk_", url)
            self.assertEqual(main.validated_player_icon_reference(url, 1, db, player_id=player.id), url)
        downloaded = self.client.get(url)
        self.assertEqual(downloaded.status_code, 200)
        self.assertEqual(downloaded.content[:4], b"RIFF")
        self.assertIn("no-store", downloaded.headers["cache-control"])

    def test_failed_commit_does_not_expose_names_or_publish_partial_roster(self):
        url = self.base(group=8)
        rows = self.payload(url)
        rows["players"][0]["private_name"] = "private-test-value"
        rows["players"][1]["icon"] = base64.b64encode(png(Image.new("RGB", (40, 40), "blue"))).decode("ascii")
        with patch.object(self.session.class_, "commit", side_effect=SQLAlchemyError("private-test-value")):
            result = self.client.put(url, json=rows)
        self.assertEqual(result.status_code, 503)
        self.assertNotIn("private-test-value", result.text)
        with self.session() as db:
            self.assertEqual(db.query(models.Player).count(), 1)
            self.assertEqual(db.get(models.Player, 33).private_name, "Old")
        self.assertEqual(self.client.put(url, json=rows).status_code, 200)

    def test_permissions_and_input(self):
        url = self.base()
        self.actor = SimpleNamespace(id=9, role="contributor")
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.post(url + "/analyze", content=b"x", headers={"content-type": "image/png"}).status_code, 403)
        self.assertEqual(self.client.put(url, json={}).status_code, 403)
        self.actor = SimpleNamespace(id=9, role="admin")
        self.assertEqual(self.client.get(url).status_code, 200)
        self.assertEqual(self.client.get(self.base(tid=3)).status_code, 409)
        self.assertEqual(self.client.post(self.base(tid=3) + "/analyze", content=b"x",
                                         headers={"content-type": "image/png"}).status_code, 409)
        self.assertEqual(self.client.put(self.base(tid=3), json={}).status_code, 409)
        invalid = self.payload(url)
        invalid["players"][0]["private_name"] = "あ" * 51
        self.assertEqual(self.client.put(url, json=invalid).status_code, 422)
        analyze = url + "/analyze"
        self.assertEqual(self.client.post(analyze, content=b"x", headers={"content-type": "image/png"}).status_code, 422)
        self.assertEqual(self.client.post(analyze, content=b"x" * (10 * 1024 * 1024 + 1),
                                         headers={"content-type": "image/png"}).status_code, 413)
        self.assertEqual(self.client.post(analyze, content=b"x", headers={"content-type": "image/svg+xml"}).status_code, 422)

    def test_analysis_returns_only_icon_data_and_preserves_existing_names(self):
        response = self.client.post(self.base(group=8) + "/analyze", content=screenshot(),
                                    headers={"content-type": "image/png"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["cache-control"])
        slots = response.json()["slots"]
        self.assertEqual([slot["suggested_number"] for slot in slots], list(range(57, 65)))
        self.assertEqual(set(slots[0]), {"position", "row", "side", "icon", "icon_box", "icon_detected", "suggested_number"})
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.client.post(self.base() + "/ocr-name").status_code, 404)
        url = self.base(group=8)
        self.assertEqual(self.client.put(url, json=self.payload(url)).status_code, 200)
        with self.session() as db:
            self.assertEqual(db.get(models.Player, 33).private_name, "Old")

    def test_bulk_deck_scope_and_results_are_read_only(self):
        base = "/api/tournaments/1/bulk-decks/8/players/33/rounds/"
        headers = {"content-type": "image/png"}
        raw = screenshot()
        with self.session() as db:
            db.add_all([
                models.DeckSet(id=51, player_id=33, image_path="original"),
                models.DeckTeam(id=52, deck_set_id=51, team_number=3, collection1="sr_15"),
                models.Match(id=53, tournament_id=1, stage="Best 64", winner_id=33),
                models.ArenaDeckRegistration(id=54, tournament_id=1, player_id=33, phase="initial",
                                             qualification="initial", teams=[{"round": 3}]),
            ])
            db.commit()
        self.actor = SimpleNamespace(id=9, role="contributor")
        self.assertEqual(self.client.post(base + "3", content=raw, headers=headers).status_code, 403)
        self.actor = SimpleNamespace(id=1, role="contributor")
        self.assertEqual(self.client.post(base + "0", content=raw, headers=headers).status_code, 422)
        self.assertEqual(self.client.post(base.replace("/8/", "/1/") + "3", content=raw, headers=headers).status_code, 404)
        self.assertEqual(self.client.post(base.replace("/33/", "/99999/") + "3", content=raw, headers=headers).status_code, 404)
        self.assertEqual(self.client.post(base.replace("/tournaments/1/", "/tournaments/99999/") + "3",
                                          content=raw, headers=headers).status_code, 404)
        self.assertEqual(self.client.post(base.replace("/tournaments/1/", "/tournaments/3/") + "3",
                                          content=raw, headers=headers).status_code, 409)
        with patch("services.deck_uploads.MAX_IMAGE_BYTES", 4):
            self.assertEqual(self.client.post(base + "3", content=iter([b"123", b"456"]),
                                              headers=headers).status_code, 413)
        self.assertEqual(self.client.post(base + "3", content=raw, headers={"content-type": "image/jpeg"}).status_code, 422)
        preview = "data:image/webp;base64,Y3JvcA=="
        with patch("main.process_images", return_value={
            "suggested_teams": [[{"predicted_character_id": None, "preview_image_data_url": preview},
                                 *({"predicted_character_id": position} for position in range(2, 6))]],
            "detected_round": 3,
        }) as processor:
            response = self.client.post(base + "3?pre_cropped=true", content=raw, headers=headers)
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertEqual((data["tournament_id"], data["group"], data["player_id"], data["round_number"]), (1, 8, 33, 3))
            self.assertEqual(data["teams"][0]["team_number"], 3)
            self.assertEqual([character["position"] for character in data["teams"][0]["characters"]], [1, 2, 3, 4, 5])
            self.assertEqual(response.headers["cache-control"], "private, no-store")
            self.assertIsNone(data["teams"][0]["characters"][0]["character_id"])
            self.assertEqual(data["teams"][0]["characters"][0]["preview_image_data_url"], preview)
            self.assertEqual(processor.call_args.kwargs["pre_cropped_flags"], [True])
            self.assertFalse(processor.call_args.kwargs["write_crops"])
            self.assertTrue(processor.call_args.kwargs["inline_previews"])
            self.assertEqual(processor.call_args.kwargs["expected_round"], 3)
        with patch("main.process_images", side_effect=main.DeckRoundMismatch):
            self.assertEqual(self.client.post(base + "3", content=raw, headers=headers).status_code, 422)
        with patch("main.run_cpu_analysis", side_effect=TimeoutError):
            self.assertEqual(self.client.post(base + "3", content=raw, headers=headers).status_code, 504)
        with self.session() as db:
            self.assertEqual(db.query(models.DeckSet).count(), 1)
            self.assertEqual(db.get(models.DeckSet, 51).image_path, "original")
            self.assertEqual(db.get(models.DeckTeam, 52).collection1, "sr_15")
            self.assertEqual(db.get(models.Match, 53).winner_id, 33)
            self.assertEqual(db.get(models.ArenaDeckRegistration, 54).teams, [{"round": 3}])
            self.assertEqual(db.query(models.Player).count(), 1)
            self.assertEqual(db.get(models.Player, 33).private_name, "Old")
        self.assertEqual(list(self.root.iterdir()), [])

    def test_legacy_full_deck_requires_authorization_and_still_accepts_an_empty_seed(self):
        url = "/api/analyze/deck"
        form = {"tournament_id": "1", "seed_number": "58"}
        raw = screenshot()
        files = {"images": ("deck.png", raw, "image/png")}
        self.actor = SimpleNamespace(id=9, role="contributor")
        self.assertEqual(self.client.post(url, data=form, files=files).status_code, 403)
        self.actor = SimpleNamespace(id=1, role="contributor")
        self.assertEqual(self.client.post(url, data={**form, "tournament_id": "3"}, files=files).status_code, 409)
        self.assertEqual(self.client.post(url, data={**form, "seed_number": "65"}, files=files).status_code, 422)
        with patch("main.process_images", return_value={"suggested_teams": []}) as processor:
            response = self.client.post(url, data=form, files=files)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(processor.call_args.args[1:], (1, 58))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_sweep_clears_orphaned_bulk_files_only(self):
        root = self.root / "player_icons"
        folder = root / "tournament_1"
        folder.mkdir(parents=True)
        live = folder / ("bulk_33_" + "0" * 32 + ".webp")
        retired = folder / ("bulk_33_" + "1" * 32 + ".webp")
        temporary = folder / (".bulk_" + "2" * 24 + ".tmp")
        legacy = folder / "seed_57.webp"
        import os
        for file in (live, retired, temporary, legacy):
            file.write_bytes(b"icon")
            os.utime(file, (1, 1))
        with self.session() as db:
            db.get(models.Player, 33).icon_url = bulk_players.icon_url(1, live.name)
            db.commit()
            bulk_players.sweep_unused_icons(root, db)
        self.assertEqual(set(folder.iterdir()), {live, legacy})


if __name__ == "__main__":
    unittest.main()
