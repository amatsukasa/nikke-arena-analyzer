"""Initial-only batch registration with optimistic and tournament-row locks."""

from hashlib import sha256
from dataclasses import dataclass
import hmac
import json
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_
from sqlalchemy.orm import selectinload

import models
from services import arena_phases, bulk_players
from services.collection_classifier import COLLECTION_VALUES


class CharacterSlot(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    id: int = Field(gt=0, le=2_147_483_647)
    collection_level: str | None


class RoundDeck(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    team_number: int = Field(ge=1, le=5)
    characters: list[CharacterSlot] = Field(min_length=5, max_length=5)


class PlayerDecks(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    position: int = Field(ge=1, le=8)
    player_id: int = Field(gt=0, le=2_147_483_647)
    teams: list[RoundDeck] = Field(min_length=5, max_length=5)


class BulkDeckSave(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    phase: Literal["initial"]
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    overwrite: bool
    players: list[PlayerDecks] = Field(min_length=8, max_length=8)


@dataclass
class DeckState:
    sets: list
    legacy: list
    history: list
    current: list | None

    @property
    def has_initial(self):
        return bool(self.legacy or any(entry.phase == "initial" for entry in self.history))


def add_legacy_team(db, deck_set, number, ids, collections):
    fields = {}
    for slot, (character_id, collection) in enumerate(zip(ids, collections), 1):
        fields[f"char{slot}_id"] = character_id
        fields[f"collection{slot}"] = collection
    db.add(models.DeckTeam(deck_set=deck_set, team_number=number, **fields))


def _legacy_payload(deck_set):
    return [{"team_number": team.team_number, "characters": [
        {"id": getattr(team, f"char{i}_id"), "collection_level": getattr(team, f"collection{i}")} for i in range(1, 6)
    ]} for team in sorted(deck_set.teams, key=lambda row: (row.team_number, row.id))]


def load_snapshot(tournament, group, db, key, icon_root):
    _, numbers, roster = bulk_players.current_players(tournament, group, db)
    ids = [player.id for player in roster.values() if player]
    sets = {pid: [] for pid in ids}
    for deck_set in db.query(models.DeckSet).filter(models.DeckSet.player_id.in_(ids)).options(
        selectinload(models.DeckSet.teams)
    ).order_by(models.DeckSet.id):
        sets[deck_set.player_id].append(deck_set)
    history = {pid: [] for pid in ids}
    for registration in db.query(models.ArenaDeckRegistration).filter(
        models.ArenaDeckRegistration.tournament_id == tournament.id, models.ArenaDeckRegistration.player_id.in_(ids)
    ).order_by(models.ArenaDeckRegistration.id):
        history[registration.player_id].append(registration)
    by_player = {}
    for pid in ids:
        legacy = [(deck_set.id, _legacy_payload(deck_set)) for deck_set in sets[pid]]
        initial = [entry for entry in history[pid] if entry.phase == "initial"]
        current = initial[-1].teams if initial and tournament.deck_registration_phases else legacy[0][1] if len(legacy) == 1 else None
        by_player[pid] = DeckState(sets[pid], legacy, history[pid], current)
    revision_data = [
        tournament.id, group, tournament.registration_scope, bool(tournament.deck_registration_phases),
        [bulk_players.revision(player, tournament.id, group, slot, key, icon_root) for slot, player in roster.items()],
        [(pid, by_player[pid].legacy, [(row.id, row.phase, row.qualification, row.teams) for row in history[pid]]) for pid in ids],
    ]
    revision = hmac.new(key.encode(), json.dumps(revision_data, sort_keys=True).encode(), sha256).hexdigest()
    return revision, numbers, roster, by_player


def targets_payload(tournament, group, db, key, icon_root):
    revision, numbers, roster, states = load_snapshot(tournament, group, db, key, icon_root)
    return {"format": tournament.registration_scope, "phase": "initial", "revision": revision, "targets": [
        {"position": position, "number": number, "player": None if player is None else {
            "id": player.id, "private_name": player.private_name, "icon_url": player.icon_url,
            "has_deck": states[player.id].has_initial,
        }}
        for position, number in numbers.items() for player in [roster[position]]
    ]}


def persist(tournament, group, body, db, key, icon_root):
    revision, numbers, roster, states = load_snapshot(tournament, group, db, key, icon_root)
    proposed = sorted(body.players, key=lambda item: item.position)
    if [item.position for item in proposed] != list(numbers) or any(
        roster[item.position] is None or roster[item.position].id != item.player_id for item in proposed
    ):
        raise HTTPException(409, "指揮官の登録先が変更されました。大会を開き直してください。")
    teams_by_player = {item.player_id: [
        row.model_dump() for row in sorted(item.teams, key=lambda row: row.team_number)
    ] for item in proposed}
    ids = set()
    for item in proposed:
        teams = teams_by_player[item.player_id]
        if not arena_phases.complete(teams):
            raise HTTPException(422, f"枠 {numbers[item.position]} の5編成またはキャラクターの重複を確認してください。")
        for team in teams:
            for slot in team["characters"]:
                if slot["id"] == 9999:
                    valid_collection = slot["collection_level"] is None
                else:
                    ids.add(slot["id"])
                    valid_collection = slot["collection_level"] in COLLECTION_VALUES - {"unknown"}
                if not valid_collection:
                    raise HTTPException(422, "空き枠とコレクションの指定を確認してください。")
    changed = [item for item in proposed if states[item.player_id].current != teams_by_player[item.player_id]]
    if not changed:
        return {"saved": 40, "changed_players": 0, "replayed": True}
    if not hmac.compare_digest(body.revision, revision):
        raise HTTPException(409, "編成または指揮官が更新されました。大会を開き直してください。")
    if not body.overwrite and any(states[item.player_id].has_initial for item in changed):
        raise HTTPException(409, "登録済みの初回編成を変更するには上書きの確認が必要です。")
    known = {pid for (pid,) in db.query(models.Character.id).filter(models.Character.id.in_(ids)).all()}
    if ids != known:
        raise HTTPException(422, "キャラクターマスターにないIDが含まれています。")
    changed_ids = [item.player_id for item in changed]
    if any(row.phase != "initial" for pid in changed_ids for row in states[pid].history):
        raise HTTPException(409, "後続の編成登録履歴がある枠は一括保存で変更できません。")
    # Legacy outcomes can derive their formations from the live initial decks.
    # Keep both existing results and their interpretation intact.
    if db.query(models.Match.id).filter(models.Match.tournament_id == tournament.id, or_(
        models.Match.attacker_id.in_(changed_ids), models.Match.defender_id.in_(changed_ids)
    )).first() or db.query(models.ArenaMatchRevision.id).filter(
        models.ArenaMatchRevision.tournament_id == tournament.id,
        or_(models.ArenaMatchRevision.attacker_id.in_(changed_ids), models.ArenaMatchRevision.defender_id.in_(changed_ids))
    ).first():
        raise HTTPException(409, "対戦結果が登録済みの枠は一括保存で変更できません。")
    for item in changed:
        teams = teams_by_player[item.player_id]
        if tournament.deck_registration_phases:
            arena_phases.append_registration(tournament, item.player_id, "initial", "initial", teams, db)
            continue
        for deck_set in states[item.player_id].sets:
            db.delete(deck_set)
        deck_set = models.DeckSet(player_id=item.player_id)
        db.add(deck_set)
        for team in teams:
            add_legacy_team(db, deck_set, team["team_number"], [c["id"] for c in team["characters"]],
                            [c["collection_level"] for c in team["characters"]])
    db.flush()
    return {"saved": 40, "changed_players": len(changed), "replayed": False}
