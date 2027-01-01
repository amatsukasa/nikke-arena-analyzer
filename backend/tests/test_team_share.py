"""Unit tests for sharing. No connections or persistent changes."""
import os
import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from pydantic import ValidationError
from services import team_share as share


class TeamShareTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {"TEAM_SHARE_SECRET": "test-only"})
        env.start()
        self.addCleanup(env.stop)
        self.req = share.ShareRequest(tournaments=[7, 8], slots=[32, 34, 33, 47, 52])
        self.team = dict(canonical_id="32,33,34,47,52", win_count=30, total_matches=56,
                         attack_wins=15, attack_matches=33, adopted_players=["private"])
        self.db = MagicMock()
        self.rows = self.db.query.return_value.outerjoin.return_value.outerjoin.return_value.filter.return_value
        self.rows.all.return_value = [(i, 2, "S2", "Season 2", "JP") for i in (7, 8)]

    def test_frozen_public_record_and_order(self):
        with patch.object(share.composition_analytics, "load", return_value={"teams": {"all": [self.team]}}):
            data = share.issue(self.req, self.db)
        self.team["win_count"] = 0
        with patch.object(share.composition_analytics, "load", side_effect=AssertionError):
            loaded = share.snapshot(data["token"], self.db)
        self.assertEqual(data, loaded)
        self.assertEqual(loaded["slots"], self.req.slots)
        self.assertEqual((loaded["winRate"], loaded["attack"], loaded["defense"]), (53.6, 45.5, 65.2))
        self.assertNotIn("private", str(loaded))

    def test_hidden_tournament_blocks_both_issue_and_read(self):
        token = share.encode(self.req, self.team, 123)
        self.rows.all.return_value = self.rows.all.return_value[:1]
        with self.assertRaises(HTTPException):
            share.issue(self.req, self.db)
        with self.assertRaises(HTTPException):
            share.snapshot(token, self.db)
        with self.assertRaises(HTTPException):
            share.card(token, self.db)

    def test_no_client_stats_or_notes(self):
        for key in ("note", "folders", "wins"):
            with self.assertRaises(ValidationError):
                share.ShareRequest(**self.req.model_dump(), **{key: 1})

    def test_missing_matches(self):
        self.team.update(win_count=0, total_matches=0, attack_wins=0, attack_matches=0)
        data = share.snapshot(share.encode(self.req, self.team, 123), self.db)
        for key in ("winRate", "attack", "defense"):
            self.assertIsNone(data[key])
