"""Atomic, insert-only result registration for versioned arena brackets."""
import json
import os
from typing import Annotated, Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from services import arena_phases

MAX_BODY_BYTES = 32 * 1024
PositiveId = Annotated[int, Field(ge=1, le=2_147_483_647)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RoundInput(StrictInput):
    round_number: Annotated[int, Field(ge=1, le=5)]
    winner_id: PositiveId


class ResultInput(StrictInput):
    match_key: Annotated[str, Field(pattern=r"^(64|32|16|8|4|2):[1-9][0-9]?$")]
    registration_phase: Literal["initial", "best8", "final"]
    upstream: Digest
    attacker_id: PositiveId
    defender_id: PositiveId
    registration_ids: Annotated[list[PositiveId], Field(min_length=2, max_length=2)]
    revision_id: None
    winner_id: PositiveId
    rounds: Annotated[list[RoundInput], Field(min_length=5, max_length=5)]


class BatchInput(StrictInput):
    stage: Literal[64, 32, 16, 8, 4, 2]
    group: Annotated[int, Field(ge=1, le=8)] | None
    bracket_revision: Digest
    matches: Annotated[list[ResultInput], Field(min_length=1, max_length=32)]


def enabled():
    return os.environ.get("BULK_MATCH_RESULT_SAVE_ENABLED") == "1"


async def read_batch(request: Request):
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
        raise HTTPException(415, "Expected application/json")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(413, "Bulk result request is too large")
        body.extend(chunk)
    try:
        return BatchInput.model_validate(json.loads(body))
    except (ValueError, UnicodeError, RecursionError, ValidationError):
        raise HTTPException(422, "Invalid bulk result payload") from None


def group_for(node):
    stage = node["remaining"]
    return (node["slot"] - 1) // (stage // 16) + 1 if stage >= 16 else None


def scope_key(stage, group):
    return f"{stage}:{group or 0}"


def in_scope(node, stage, group):
    return node["remaining"] == stage and (group is None or group_for(node) == group)


def scope_revision(tournament, players, nodes):
    entrants = {pid for node in nodes for pid in node["participants"] if pid is not None}
    roster = sorted((player.id, player.name, player.private_name, player.icon_url)
                    for player in players if player.id in entrants)
    versions = [[node[field] for field in ("key", "phase", "participants", "upstream", "registration_ids",
                 "revision_id", "legacy_match_id", "status")] for node in nodes]
    return arena_phases.fingerprint([tournament.id, tournament.publication_status, roster, versions])


def scope_revisions(tournament, players, nodes):
    revisions = {}
    for stage in sorted({node["remaining"] for node in nodes.values()}):
        for group in ([None, *range(1, 9)] if stage >= 16 else [None]):
            selection = [node for node in nodes.values() if in_scope(node, stage, group)]
            revisions[scope_key(stage, group)] = scope_revision(tournament, players, selection)
    return revisions


def conflict(code, keys=()):
    raise HTTPException(409, {"code": code, "match_keys": list(keys)})


def validated_rounds(item):
    rounds = sorted(item.rounds, key=lambda row: row.round_number)
    if [row.round_number for row in rounds] != [1, 2, 3, 4, 5]:
        raise HTTPException(422, {"code": "round_numbers", "match_keys": [item.match_key]})
    winners = [row.winner_id for row in rounds]
    if item.attacker_id == item.defender_id or not set(winners) <= {item.attacker_id, item.defender_id}:
        raise HTTPException(422, {"code": "participants", "match_keys": [item.match_key]})
    if winners.count(item.winner_id) < 3:
        raise HTTPException(422, {"code": "winner_majority", "match_keys": [item.match_key]})
    return winners


def same_result(node, item, rounds):
    return (
        node["revision_id"] is not None
        and node["result_participants"] == [item.attacker_id, item.defender_id]
        and node["result_registration_ids"] == item.registration_ids
        and node["result_phase"] == item.registration_phase
        and node["winner_id"] == item.winner_id and node["rounds"] == rounds
    )


def receipt(key, winner, revision, registrations):
    return {"match_key": key, "winner_id": winner, "revision_id": revision, "registration_ids": registrations}


def process_batch(tournament, batch: BatchInput, db, *, verify_only=False):
    """Caller holds the same tournament row lock used by individual registration."""
    players, nodes, _, _ = arena_phases.context(tournament, db)
    selection = [node for node in nodes.values() if in_scope(node, batch.stage, batch.group)]
    if not selection or (batch.stage < 16 and batch.group is not None):
        raise HTTPException(422, {"code": "invalid_scope"})

    keys = [item.match_key for item in batch.matches]
    if len(keys) != len(set(keys)):
        raise HTTPException(422, {"code": "duplicate_match"})
    candidates = {node["key"]: node for node in selection}
    pending, existing = [], []
    for item in batch.matches:
        node = candidates.get(item.match_key)
        if node is None:
            raise HTTPException(422, {"code": "out_of_scope", "match_keys": [item.match_key]})
        rounds = validated_rounds(item)
        if (node["participants"] != [item.attacker_id, item.defender_id]
                or node["registration_ids"] != item.registration_ids or node["phase"] != item.registration_phase
                or node["upstream"] != item.upstream):
            conflict("match_changed", [item.match_key])
        if node["status"] == "complete":
            if not same_result(node, item, rounds):
                conflict("result_exists", [item.match_key])
            existing.append(receipt(item.match_key, item.winner_id, node["revision_id"], item.registration_ids))
        elif node["status"] != "ready" or not all(arena_phases.complete(teams) for teams in node["teams"]):
            conflict("match_not_ready", [item.match_key])
        else:
            pending.append((node, rounds))

    if existing:
        if pending:
            conflict("partial_replay", [row["match_key"] for row in existing])
        return {"status": "already_saved", "matches": existing}
    if tournament.publication_status == "published":
        conflict("tournament_published", keys)
    if batch.bracket_revision != scope_revision(tournament, players, selection):
        conflict("bracket_changed", keys)
    if verify_only:
        return {"status": "not_saved", "matches": []}
    saved = [arena_phases.append_result(tournament, node, rounds, db) for node, rounds in pending]
    db.flush()
    return {"status": "saved", "matches": [
        receipt(row.match_key, row.winner_id, row.id, [row.attacker_registration_id, row.defender_registration_id])
        for row in saved
    ]}
