from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from database import Base
import models
from scripts.seed_bulk_deck_phases_local import create_tournament
from services import arena_phases, bulk_decks


class BulkDeckPhasesTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.key, self.icons = "bulk-phase-test", Path(temp.name)
        self.db.add_all(models.Character(id=id, name=f"Character {id}") for id in range(1, 27))
        self.db.commit()

    def teams(self, first=1):
        return [{"team_number": row + 1, "characters": [
            {"id": first + row * 5 + slot, "collection_level": "none"} for slot in range(5)
        ]} for row in range(5)]

    def create(self, scope, phase, name="Fixture"):
        tournament_id = create_tournament(self.db, models, arena_phases, 1, name, scope, phase, self.teams())
        self.db.commit()
        return self.db.get(models.Tournament, tournament_id)

    def batch(self, tournament, phase):
        return bulk_decks.phase_batch(tournament, 1, phase, self.db, self.key, self.icons)

    def request(self, batch, phase, *, overwrite=False, first=2):
        return bulk_decks.BulkDeckSave(phase=phase, revision=batch.revision, overwrite=overwrite, players=[
            {"position": index, "player_id": player.id, "teams": self.teams(first)}
            for index, player in enumerate(batch.players, 1)
        ])

    def save(self, tournament, body):
        return bulk_decks.persist(tournament, 1, body, self.db, self.key, self.icons)

    def record_result(self, tournament, key, *, defender=False):
        node = arena_phases.context(tournament, self.db)[1][key]
        winner = node["participants"][int(defender)]
        arena_phases.save_result(tournament, key, {
            "upstream": node["upstream"], "registration_ids": node["registration_ids"],
            "revision_id": node["revision_id"], "rounds": [winner] * 5,
        }, self.db)

    def test_full64_re_registration_updates_same_stage_and_keeps_bracket(self):
        tournament = self.create("full_64", "best8")
        initial = arena_phases.history(tournament, self.db)["registrations"]
        batch = self.batch(tournament, "best8")
        self.assertEqual([p.seed_number for p in batch.players], list(range(1, 64, 8)))
        body = self.request(batch, "best8")
        self.assertEqual(self.save(tournament, body)["saved"], 40)
        self.db.commit()
        self.assertTrue(self.save(tournament, body)["replayed"])
        for key in ("8:1", "8:2", "8:3", "8:4", "4:1", "4:2"):
            self.record_result(tournament, key)
        before = arena_phases.context(tournament, self.db)[1]
        corrected = self.batch(tournament, "best8")
        self.assertIsNone(corrected.blocked_reason)
        self.assertEqual(self.save(tournament, self.request(corrected, "best8", overwrite=True, first=1))["changed_players"], 8)
        self.db.commit()
        updated = arena_phases.context(tournament, self.db)[1]
        for key, old in before.items():
            if old["phase"] == "initial":
                self.assertEqual(updated[key], old)
            elif old["phase"] == "best8":
                for field in ("revision_id", "rounds", "winner_id", "advancement"):
                    self.assertEqual(updated[key][field], old[field])
                self.assertEqual(updated[key]["result_registration_ids"], updated[key]["registration_ids"])
                self.assertEqual(updated[key]["result_teams"], [self.teams(), self.teams()])

        final = self.batch(tournament, "final")
        self.assertEqual([p.seed_number for p in final.players], [1, 33])
        internal = arena_phases.context(tournament, self.db)[1]
        before = {key: internal[key]["result_teams"] for key in internal if key != "2:1"}
        self.assertEqual(self.save(tournament, self.request(final, "final", first=1))["saved"], 10)
        self.db.commit()
        self.record_result(tournament, "2:1")
        state = arena_phases.state(tournament, self.db)
        self.assertEqual([state["statistics"][p]["matches"] for p in ("initial", "best8", "final")], [56, 6, 1])
        matches = arena_phases.effective_matches(self.db, [tournament.id])
        self.assertEqual(len(matches), 63)
        history = arena_phases.history(tournament, self.db)["registrations"]
        self.assertEqual([r for r in history if r["phase"] == "initial"], initial)
        self.assertEqual(sum(r["phase"] == "best8" for r in history), 16)
        self.assertEqual(sum(r["phase"] == "final" for r in history), 2)
        self.assertEqual({node["key"]: node["result_teams"] for node in state["matches"] if node["remaining"] != 2}, before)

    def test_final_rollback_retry_and_individual_statistics_parity(self):
        bulk = self.create("champion_8", "final", "Bulk")
        individual = self.create("champion_8", "final", "Individual")
        batch = self.batch(bulk, "final")
        body = self.request(batch, "final")
        save_one = arena_phases.save_registration

        def fail_second(tournament, player, *args, **kwargs):
            saved = save_one(tournament, player, *args, **kwargs)
            if player == batch.players[1].id:
                raise RuntimeError("fixture failure after flush")
            return saved

        with patch.object(arena_phases, "save_registration", side_effect=fail_second), self.assertRaises(RuntimeError):
            self.save(bulk, body)
        self.db.rollback()
        self.assertEqual(self.db.query(models.ArenaDeckRegistration).filter_by(tournament_id=bulk.id, phase="final").count(), 0)
        self.assertEqual(self.save(bulk, body)["saved"], 10)
        self.db.commit()
        self.assertTrue(self.save(bulk, body)["replayed"])
        for player in self.batch(individual, "final").players:
            qualification, _, revision_id = self.batch(individual, "final").registrations[player.id]
            save_one(individual, player.id, "final", {"qualification": qualification, "revision_id": revision_id, "teams": self.teams(2)}, self.db)
        self.record_result(bulk, "2:1")
        self.record_result(individual, "2:1")
        self.assertEqual(arena_phases.state(bulk, self.db)["statistics"], arena_phases.state(individual, self.db)["statistics"])
        self.assertEqual(self.db.query(models.ArenaDeckRegistration).filter_by(tournament_id=bulk.id, phase="final").count(), 2)
        original = arena_phases.context(bulk, self.db)[1]["2:1"]
        request = self.request(self.batch(bulk, "final"), "final", first=1, overwrite=True)
        self.assertEqual(self.save(bulk, request)["changed_players"], 2)
        self.db.commit()
        for player_id, (qualification, _, revision_id) in self.batch(individual, "final").registrations.items():
            save_one(individual, player_id, "final",
                     {"qualification": qualification, "revision_id": revision_id, "teams": self.teams()}, self.db)
        revised = arena_phases.context(bulk, self.db)[1]["2:1"]
        self.assertEqual(revised["revision_id"], original["revision_id"])
        self.assertEqual(revised["rounds"], original["rounds"])
        self.assertEqual(revised["result_registration_ids"], revised["registration_ids"])
        self.assertEqual(arena_phases.state(bulk, self.db)["statistics"], arena_phases.state(individual, self.db)["statistics"])

    def test_targets_and_revision_follow_a_corrected_result(self):
        eight = self.create("champion_8", "final")
        with self.assertRaises(HTTPException):
            self.batch(eight, "best8")
        batch = self.batch(eight, "final")
        self.assertEqual([p.champion_slot for p in batch.players], [1, 5])
        request = self.request(batch, "final")
        self.record_result(eight, "4:1", defender=True)
        corrected = self.batch(eight, "final")
        self.assertNotEqual(corrected.revision, batch.revision)
        self.assertEqual([p.champion_slot for p in corrected.players], [3, 5])
        with self.assertRaises(HTTPException):
            self.save(eight, request)
        incorrect_version = self.request(corrected, "final").model_copy(update={"revision": batch.revision})
        with self.assertRaises(HTTPException):
            self.save(eight, incorrect_version)

        pending = self.create("full_64", "initial")
        self.assertIn("進出者", self.batch(pending, "best8").blocked_reason)
        pending.legacy_deck_registration_phases = False
        with self.assertRaises(HTTPException):
            self.batch(pending, "final")

    def test_best8_rejects_bad_bracket_data_without_reducing_required_size(self):
        tournament = self.create("full_64", "best8")
        players, valid_nodes, valid_qualifications, registration = arena_phases.context(tournament, self.db)
        for fault in ("missing_match", "incomplete_match", "foreign_winner", "duplicate_winner", "bad_qualification"):
            with self.subTest(fault=fault):
                nodes = deepcopy(valid_nodes)
                qualifications = valid_qualifications.copy()
                pid = nodes["8:1"]["participants"][0]
                if fault == "missing_match":
                    nodes.pop("8:1")
                elif fault == "incomplete_match":
                    nodes["8:1"]["participants"].pop()
                elif fault == "foreign_winner":
                    other = self.create("champion_8", "initial", "Other")
                    foreign_id = self.db.query(models.Player).filter_by(tournament_id=other.id).first().id
                    nodes["8:1"]["participants"][0] = nodes["16:1"]["winner_id"] = foreign_id
                elif fault == "duplicate_winner":
                    nodes["8:1"]["participants"][1] = nodes["16:2"]["winner_id"] = pid
                    nodes["16:2"]["participants"][0] = pid
                    nodes["16:2"]["advancement"] = nodes["16:1"]["advancement"]
                else:
                    qualifications[(pid, "best8")] = "unrelated"
                with patch.object(arena_phases, "context", return_value=(players, nodes, qualifications, registration)):
                    with self.assertRaisesRegex(HTTPException, "進出者データに不整合"):
                        self.batch(tournament, "best8")
        pending = self.create("full_64", "initial", "Pending")
        batch = self.batch(pending, "best8")
        self.assertEqual(batch.required_players, 8)
        self.assertEqual(batch.players, [])

    def test_replay_rejects_other_scope_and_changed_commander_or_qualification(self):
        tournament = self.create("champion_8", "final")
        batch = self.batch(tournament, "final")
        body = self.request(batch, "final")
        self.save(tournament, body)
        self.db.commit()
        before = arena_phases.history(tournament, self.db)
        self.assertTrue(self.save(tournament, body)["replayed"])
        initial_revision = bulk_decks.load_snapshot(tournament, 1, self.db, self.key, self.icons)[0]
        with self.assertRaisesRegex(HTTPException, "登録段階または進出者"):
            self.save(tournament, body.model_copy(update={"revision": initial_revision}))
        self.assertEqual(arena_phases.history(tournament, self.db), before)
        self.record_result(tournament, "2:1")
        self.assertTrue(self.save(tournament, body)["replayed"])
        with self.assertRaisesRegex(HTTPException, "進出条件または編成"):
            self.save(tournament, self.request(batch, "final", first=1, overwrite=True))

        self.db.get(models.Player, batch.players[0].id).private_name = "edited"
        self.db.commit()
        with self.assertRaisesRegex(HTTPException, "登録段階または進出者"):
            self.save(tournament, body)
        ticket_before_correction = self.request(self.batch(tournament, "final"), "final")
        node = arena_phases.context(tournament, self.db)[1]["4:1"]
        same_winner, loser = node["participants"]
        arena_phases.save_result(tournament, "4:1", {
            "upstream": node["upstream"], "registration_ids": node["registration_ids"],
            "revision_id": node["revision_id"], "rounds": [same_winner] * 4 + [loser],
        }, self.db)
        self.assertEqual([p.id for p in self.batch(tournament, "final").players], [p.id for p in batch.players])
        with self.assertRaisesRegex(HTTPException, "登録段階または進出者"):
            self.save(tournament, ticket_before_correction)
