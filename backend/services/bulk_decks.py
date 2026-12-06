"""Batch registration with optimistic and tournament-row locks."""

from hashlib import sha256
from dataclasses import dataclass
import hmac
import json
import os
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

import models
from services import arena_phases, bulk_players
from services.collection_classifier import COLLECTION_VALUES

BulkPhase = Literal["initial", "best8", "final"]


def reregistration_enabled():
    return os.environ.get("BULK_DECK_REREGISTRATION_ENABLED") == "1"


def require_phase_enabled(phase):
    if phase != "initial" and not reregistration_enabled():
        raise HTTPException(409, {"code": "bulk_reregistration_disabled",
                                  "message": "編成の一括再登録は現在停止中です。個別の再登録をご利用ください。"})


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
    phase: BulkPhase
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    overwrite: bool
    players: list[PlayerDecks] = Field(min_length=2, max_length=8)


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


def deck_revision(key, scope, state):
    # A replay may outlive the snapshot, but not its tournament, players or qualification.
    return "".join(hmac.new(key.encode(), json.dumps([label, value], sort_keys=True).encode(),
                            sha256).hexdigest()[:32] for label, value in (("scope", scope), ("state", state)))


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
    scope = [
        tournament.id, group, tournament.registration_scope, bool(tournament.deck_registration_phases),
        [bulk_players.revision(player, tournament.id, group, slot, key, icon_root) for slot, player in roster.items()],
    ]
    state = [(pid, by_player[pid].legacy, [(row.id, row.phase, row.qualification, row.teams) for row in history[pid]]) for pid in ids]
    if arena_phases.supported(tournament):
        # Confirm results that appeared while the batch was being reviewed.
        result_ids = db.scalars(select(models.ArenaMatchRevision.id).filter_by(
            tournament_id=tournament.id, phase="initial"
        ).where(or_(models.ArenaMatchRevision.attacker_id.in_(ids),
                    models.ArenaMatchRevision.defender_id.in_(ids))).order_by(models.ArenaMatchRevision.id)).all()
        state = [state, result_ids]
    revision = deck_revision(key, scope, state)
    return revision, numbers, roster, by_player


def targets_payload(tournament, group, db, key, icon_root):
    revision, numbers, roster, states = load_snapshot(tournament, group, db, key, icon_root)
    return {"format": tournament.registration_scope, "phase": "initial", "required_players": len(numbers), "revision": revision, "targets": [
        {"position": position, "number": number, "player": None if player is None else {
            "id": player.id, "private_name": player.private_name, "icon_url": player.icon_url,
            "has_deck": states[player.id].has_initial,
        }}
        for position, number in numbers.items() for player in [roster[position]]
    ]}


@dataclass
class PhaseBatch:
    revision: str
    players: list
    registrations: dict
    required_players: int
    blocked_reason: str | None


def change_error(message):
    return HTTPException(409, {"code": "registration_changed", "message": message})


def phase_batch(tournament, group, phase, db, key, icon_root):
    if group != 1 or not arena_phases.supported(tournament) or tournament.registration_scope not in ("full_64", "champion_8") or (
        phase not in ("best8", "final") or (phase == "best8" and tournament.registration_scope != "full_64")
    ):
        raise change_error("この大会・登録段階では編成の一括再登録を利用できません。")
    players, nodes, qualifications, registration = arena_phases.context(tournament, db)
    by_id = {player.id: player for player in players if player.tournament_id == tournament.id}
    required = 8 if phase == "best8" else 2
    first_round = [node for node in nodes.values() if node["remaining"] == required]
    expected = [definition for definition in arena_phases.definitions(tournament) if definition["remaining"] == required]
    invalid = "進出者データに不整合があるため一括再登録できません。対戦結果を確認してください。"
    if len(first_round) != required // 2 or {node["key"] for node in first_round} != {node["key"] for node in expected}:
        raise change_error(invalid)
    first_round = [nodes[definition["key"]] for definition in expected]
    eligible = []
    registrations = {}
    for node, definition in zip(first_round, expected):
        if len(node["participants"]) != 2 or node["phase"] != phase or node["sources"] != definition["sources"]:
            raise change_error(invalid)
        for pid, source_key in zip(node["participants"], definition["sources"]):
            source = nodes.get(source_key)
            if source is None or pid != source["winner_id"]:
                raise change_error(invalid)
            if pid is None:
                continue
            qualification = arena_phases.fingerprint([phase, source["advancement"]])
            rounds = source["rounds"]
            if (type(pid) is not int or pid <= 0 or pid not in by_id or pid in registrations
                    or pid not in source["participants"] or qualifications.get((pid, phase)) != qualification
                    or not isinstance(rounds, list) or len(rounds) != 5 or rounds.count(pid) < 3
                    or any(type(winner) is not int or winner not in source["participants"] for winner in rounds)
                    or (source["revision_id"] is not None and source["result_phase"] != source["phase"])):
                raise change_error(invalid)
            eligible.append(by_id[pid])
            registrations[pid] = (qualification, *registration(pid, phase))
    blocked = None
    if len(eligible) != required or len(registrations) != required:
        blocked = "ベスト8" if phase == "best8" else "決勝"
        blocked += f"の進出者が全員確定してから登録できます（{len(registrations)}/{required}人）。"
    scope = [tournament.id, group, phase, tournament.registration_scope,
        [(bulk_players.revision(player, tournament.id, group, position, key, icon_root), registrations[player.id][0])
         for position, player in enumerate(eligible, 1)]]
    state = [
        [(node["key"], node["upstream"], node["advancement"], node["result_registration_ids"])
         for node in nodes.values() if node["phase"] == phase],
        registrations]
    revision = deck_revision(key, scope, state)
    return PhaseBatch(revision, eligible, registrations, required, blocked)


def phase_targets_payload(tournament, phase, batch):
    champion = tournament.registration_scope == "champion_8"
    return {"format": tournament.registration_scope, "phase": phase, "revision": batch.revision,
        "required_players": batch.required_players, "blocked_reason": batch.blocked_reason, "targets": [
            {"position": position, "number": player.champion_slot if champion else player.seed_number,
             "player": {"id": player.id, "private_name": player.private_name, "icon_url": player.icon_url,
                        "has_deck": batch.registrations[player.id][2] is not None}}
            for position, player in enumerate(batch.players, 1)
        ]}


def persist_phase(tournament, group, body, db, key, icon_root):
    batch = phase_batch(tournament, group, body.phase, db, key, icon_root)
    proposed = sorted(body.players, key=lambda item: item.position)
    if (len(batch.registrations) != batch.required_players or
        [(item.position, item.player_id) for item in proposed] !=
        [(position, player.id) for position, player in enumerate(batch.players, 1)]):
        raise change_error("登録対象の進出者が変更されたか、まだ確定していません。大会を開き直してください。")
    if not hmac.compare_digest(body.revision[:32], batch.revision[:32]):
        raise change_error("登録段階または進出者の情報が更新されました。大会を開き直してください。")

    changed = []
    all_teams = []
    for item in proposed:
        qualification, current, revision_id = batch.registrations[item.player_id]
        teams = strict_teams(item)
        all_teams.append(teams)
        if teams != current:
            changed.append((item.player_id, qualification, revision_id, teams))
    require_known_characters(all_teams, db)
    saved = batch.required_players * 5
    if not changed:
        return {"saved": saved, "changed_players": 0, "replayed": True}
    if batch.blocked_reason:
        raise change_error(batch.blocked_reason)
    if not hmac.compare_digest(body.revision, batch.revision):
        raise change_error("進出条件または編成が更新されました。大会を開き直してください。")
    if not body.overwrite and any(revision_id is not None for _, _, revision_id, _ in changed):
        raise change_error("この段階の登録済み編成を変更するには上書きの確認が必要です。")
    for player_id, qualification, revision_id, teams in changed:
        arena_phases.save_registration(tournament, player_id, body.phase,
            {"qualification": qualification, "revision_id": revision_id, "teams": teams},
            db, commit=False, return_state=False)
    return {"saved": saved, "changed_players": len(changed), "replayed": False}


def strict_teams(item, number=None):
    teams = [row.model_dump() for row in sorted(item.teams, key=lambda row: row.team_number)]
    if not arena_phases.complete(teams):
        raise HTTPException(422, f"枠 {number if number is not None else item.position} の5編成またはキャラクターの重複を確認してください。")
    for team in teams:
        for slot in team["characters"]:
            valid_collection = (slot["collection_level"] is None if slot["id"] == 9999
                                else slot["collection_level"] in COLLECTION_VALUES - {"unknown"})
            if not valid_collection:
                raise HTTPException(422, "空き枠とコレクションの指定を確認してください。")
    return teams


def require_known_characters(player_teams, db):
    ids = {slot["id"] for teams in player_teams for team in teams for slot in team["characters"] if slot["id"] != 9999}
    if ids != arena_phases.lock_character_ids(db, ids):
        raise HTTPException(422, "キャラクターマスターにないIDが含まれています。")


def persist(tournament, group, body, db, key, icon_root):
    if body.phase != "initial":
        return persist_phase(tournament, group, body, db, key, icon_root)
    revision, numbers, roster, states = load_snapshot(tournament, group, db, key, icon_root)
    proposed = sorted(body.players, key=lambda item: item.position)
    if [item.position for item in proposed] != list(numbers) or any(
        roster[item.position] is None or roster[item.position].id != item.player_id for item in proposed
    ):
        raise HTTPException(409, "指揮官の登録先が変更されました。大会を開き直してください。")
    if not hmac.compare_digest(body.revision[:32], revision[:32]):
        raise HTTPException(409, "登録段階または指揮官が更新されました。大会を開き直してください。")
    teams_by_player = {item.player_id: strict_teams(item, numbers[item.position]) for item in proposed}
    changed = [item for item in proposed if states[item.player_id].current != teams_by_player[item.player_id]]
    if not changed:
        return {"saved": 40, "changed_players": 0, "replayed": True}
    versioned = arena_phases.supported(tournament)
    if not hmac.compare_digest(body.revision, revision):
        if versioned:
            raise HTTPException(409, "編成・指揮官・対戦結果の情報が更新されました。大会を開き直してください。")
        raise HTTPException(409, "編成または指揮官が更新されました。大会を開き直してください。")
    if not body.overwrite and any(states[item.player_id].has_initial for item in changed):
        raise HTTPException(409, "登録済みの初回編成を変更するには上書きの確認が必要です。")
    require_known_characters(teams_by_player.values(), db)
    changed_ids = [item.player_id for item in changed]
    if not versioned and any(row.phase != "initial" for pid in changed_ids for row in states[pid].history):
        raise HTTPException(409, "後続の編成登録履歴がある枠は一括保存で変更できません。")
    if versioned:
        _, nodes, _, _ = arena_phases.context(tournament, db)
        legacy_nodes = [node for node in nodes.values() if node["legacy_match_id"] is not None and
                        set(changed_ids).intersection(node["result_participants"])]
        if legacy_nodes:
            batch = db.get(models.ArenaLegacyLeagueLinkBatch, tournament.id) if tournament.registration_scope == "full_64" else None
            if batch is None or any(not arena_phases.approved_legacy_link(node, batch.links.get(node["key"])) for node in legacy_nodes):
                raise HTTPException(409, "過去の試合に使った編成を特定できないため、一括保存で変更できません。")
        registrations = [arena_phases.append_registration(tournament, item.player_id, "initial", "initial",
                            teams_by_player[item.player_id], db) for item in changed]
        arena_phases.relink_registration_results(tournament, nodes, registrations, db)
    else:
        if db.query(models.Match.id).filter(models.Match.tournament_id == tournament.id, or_(
            models.Match.attacker_id.in_(changed_ids), models.Match.defender_id.in_(changed_ids)
        )).first() or db.query(models.ArenaMatchRevision.id).filter(
            models.ArenaMatchRevision.tournament_id == tournament.id, or_(
                models.ArenaMatchRevision.attacker_id.in_(changed_ids), models.ArenaMatchRevision.defender_id.in_(changed_ids)
            )
        ).first():
            raise HTTPException(409, "対戦結果が登録済みの枠は一括保存で変更できません。")
        for item in changed:
            for deck_set in states[item.player_id].sets:
                db.delete(deck_set)
            deck_set = models.DeckSet(player_id=item.player_id)
            db.add(deck_set)
            for team in teams_by_player[item.player_id]:
                add_legacy_team(db, deck_set, team["team_number"], [c["id"] for c in team["characters"]],
                                [c["collection_level"] for c in team["characters"]])
        db.flush()
    return {"saved": 40, "changed_players": len(changed), "replayed": False}
