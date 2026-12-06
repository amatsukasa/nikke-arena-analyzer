"""Versioned official-arena registration, progression and phase-separated statistics.

Legacy tables are read only here. No migration/backfill of season-one data is required.
Every write is serialized on the tournament row, including eligibility rechecks.
"""
from collections import Counter
from hashlib import sha256
import json

from contextlib import contextmanager
from sqlalchemy import cast
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import selectinload, joinedload
from fastapi import HTTPException
import models
from services.collection_classifier import COLLECTION_VALUES

PHASES = ("initial", "best8", "final")



# Analytics names are independent of persisted registration/revision values.
ANALYSIS_STAGES = ("league", "championship", "final")

def canonical_analysis_stage(value):
    # Public analytics aliases describe tournament stages, NOT storage phases.
    return {"initial": "league", "best8": "championship"}.get(value, value)


def normalized_stage(tournament, stored):
    if tournament is None:
        return None
    if not tournament.deck_registration_phases:
        return "legacy"
    scope = tournament.registration_scope
    if stored == "final" and scope in ("full_64", "champion_8"):
        return "final"
    if scope == "full_64":
        return {"initial": "league", "best8": "championship"}.get(stored)
    if scope == "champion_8" and stored == "initial":
        return "championship"
    return None

def stored_analysis_phase(tournament, stage):
    if stage in ("initial", "best8", "final", "legacy"):
        return "initial" if stage == "legacy" else stage
    return next((p for p in PHASES if normalized_stage(tournament, p) == stage), None)

def analysis_applicable(tournament, stage):
    if not tournament.deck_registration_phases:
        return stage == "legacy"
    if stage == "legacy":
        return False
    stored = stored_analysis_phase(tournament, stage)
    return stored is not None and normalized_stage(tournament, stored) is not None

def matches_analysis_phase(db, match, stage):
    if stage in ("initial", "best8", "final", "legacy"):
        return getattr(match, "arena_phase", "initial") == ("initial" if stage == "legacy" else stage)
    scope = db.info.get("arena_analysis_scope")
    tournament = scope["tournaments"].get(match.tournament_id) if scope else getattr(match, "tournament", None)
    return bool(tournament and tournament.deck_registration_phases and
        normalized_stage(tournament, getattr(match, "arena_phase", "initial")) == stage)

def analysis_qualified_ids(tournament, db, stage, player_ids):
    stored = stored_analysis_phase(tournament, stage)
    if stored is None:
        return set()
    if stored == "initial":
        return set(player_ids)
    _, _, qualifications, _ = context(tournament, db)
    return {pid for pid, phase in qualifications if phase == stored}


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def supported(tournament):
    return bool(tournament.deck_registration_phases)



@contextmanager
def analysis_scope(db, tournament_ids):
    """Bulk read data for one aggregate request; never reused by write paths."""
    previous = db.info.get("arena_analysis_scope")
    ids = set(tournament_ids)
    if previous is not None and ids.issubset(previous["tournaments"]):
        yield previous
        return
    tournaments = db.query(models.Tournament).filter(models.Tournament.id.in_(ids)).all()
    players = db.query(models.Player).filter(models.Player.tournament_id.in_(ids)).all()
    player_ids = [p.id for p in players]
    decks = db.query(models.DeckSet).options(selectinload(models.DeckSet.teams)).filter(models.DeckSet.player_id.in_(player_ids)).order_by(models.DeckSet.id).all() if player_ids else []
    matches = db.query(models.Match).options(selectinload(models.Match.round_results),
        joinedload(models.Match.tournament), joinedload(models.Match.attacker), joinedload(models.Match.defender)).filter(models.Match.tournament_id.in_(ids)).order_by(models.Match.id).all()
    revisions = db.query(models.ArenaMatchRevision).filter(models.ArenaMatchRevision.tournament_id.in_(ids)).order_by(models.ArenaMatchRevision.id).all()
    registrations = db.query(models.ArenaDeckRegistration).filter(models.ArenaDeckRegistration.tournament_id.in_(ids)).order_by(models.ArenaDeckRegistration.id).all()
    scope = {"tournaments": {t.id: t for t in tournaments}, "players": players,
        "decks": decks, "matches": matches, "revisions": revisions,
        "registrations": registrations, "contexts": {}}
    db.info["arena_analysis_scope"] = scope
    try:
        yield scope
    finally:
        if previous is None:
            db.info.pop("arena_analysis_scope", None)
        else:
            db.info["arena_analysis_scope"] = previous


def legacy_teams_by_player(players, db):
    """Load legacy sets and their teams once, preserving ambiguity checks."""
    by_player = {p.id: [] for p in players}
    if not by_player:
        return {}
    scope = db.info.get("arena_analysis_scope")
    decks = ([d for d in scope["decks"] if d.player_id in by_player] if scope is not None else
        db.query(models.DeckSet).options(selectinload(models.DeckSet.teams)).filter(
            models.DeckSet.player_id.in_(by_player)).order_by(models.DeckSet.id).all())
    for deck in decks:
        by_player[deck.player_id].append(deck)
    return {pid: ([{"team_number": t.team_number, "characters": [
        {"id": getattr(t, f"char{i}_id"), "collection_level": getattr(t, f"collection{i}")}
        for i in range(1, 6)]} for t in sorted(sets[0].teams, key=lambda t: t.team_number)]
        if len(sets) == 1 else []) for pid, sets in by_player.items()}


def legacy_teams(player, db):
    return legacy_teams_by_player([player], db)[player.id]


def complete(teams):
    if len(teams) != 5 or sorted(t.get("team_number", 0) if type(t.get("team_number")) is int else 0 for t in teams) != [1, 2, 3, 4, 5]:
        return False
    ids = []
    for t in teams:
        chars = t.get("characters", [])
        if len(chars) != 5 or any(type(c.get("id")) is not int or c["id"] <= 0 for c in chars):
            return False
        ids.extend(c["id"] for c in chars if c["id"] != 9999)
    return len(ids) == len(set(ids))


def exact_set_signature(teams):
    """Compare numbered teams with their original slot order and collection values."""
    if not complete(teams):
        return None
    if any(slot["id"] == 9999 or "collection_level" not in slot
           for team in teams for slot in team["characters"]):
        return None
    return tuple(
        tuple((slot["id"], slot["collection_level"]) for slot in team["characters"])
        for team in sorted(teams, key=lambda team: team["team_number"])
    )


def definitions(tournament):
    size = 8 if tournament.registration_scope == "champion_8" else 64
    rounds = [8, 4, 2] if size == 8 else [64, 32, 16, 8, 4, 2]
    result = []
    previous = None
    for remaining in rounds:
        for slot in range(1, remaining // 2 + 1):
            phase = "final" if remaining == 2 else "best8" if size == 64 and remaining <= 8 else "initial"
            result.append({"key": f"{remaining}:{slot}", "remaining": remaining, "slot": slot,
                "phase": phase, "sources": [f"{previous}:{slot * 2 - 1}", f"{previous}:{slot * 2}"] if previous else []})
        previous = remaining
    return result


def context(tournament, db):
    scope = db.info.get("arena_analysis_scope")
    if scope is not None and tournament.id in scope["contexts"]:
        return scope["contexts"][tournament.id]
    players = ([p for p in scope["players"] if p.tournament_id == tournament.id] if scope is not None else
        db.query(models.Player).filter(models.Player.tournament_id == tournament.id).populate_existing().all())
    by_position = {(p.champion_slot if tournament.registration_scope == "champion_8" else p.seed_number): p.id for p in players}
    legacy = ([m for m in scope["matches"] if m.tournament_id == tournament.id] if scope is not None else
        db.query(models.Match).options(selectinload(models.Match.round_results)).filter(models.Match.tournament_id == tournament.id).order_by(models.Match.id).all())
    revisions = ([r for r in scope["revisions"] if r.tournament_id == tournament.id] if scope is not None else
        db.query(models.ArenaMatchRevision).filter(models.ArenaMatchRevision.tournament_id == tournament.id).order_by(models.ArenaMatchRevision.id).all())
    latest, content_revisions = {}, {}
    for row in revisions:
        previous = latest.get(row.match_key)
        if previous is None or (previous.attacker_id, previous.defender_id, previous.rounds) != (
                row.attacker_id, row.defender_id, row.rounds):
            content_revisions[row.match_key] = row.id
        latest[row.match_key] = row
    registrations = ([r for r in scope["registrations"] if r.tournament_id == tournament.id] if scope is not None else
        db.query(models.ArenaDeckRegistration).filter(models.ArenaDeckRegistration.tournament_id == tournament.id).order_by(models.ArenaDeckRegistration.id).all())
    latest_registration = {(r.player_id, r.phase): r for r in registrations}
    legacy_by_player = legacy_teams_by_player(players, db)
    nodes, advancement_changes = {}, {}
    qualifications = {(p.id, "initial"): "initial" for p in players}

    def registration(pid, phase):
        qualification = qualifications.get((pid, phase))
        revision = latest_registration.get((pid, phase))
        if qualification and revision and revision.qualification == qualification:
            return revision.teams, revision.id
        if phase == "initial" and revision is None:
            return legacy_by_player.get(pid, []), None
        return [], None

    for definition in definitions(tournament):
        sources = definition["sources"]
        if sources:
            source_nodes = [nodes[k] for k in sources]
            participants = [n["winner_id"] for n in source_nodes]
            upstream = fingerprint([n["advancement"] for n in source_nodes])
        else:
            participants = [by_position.get(definition["slot"] * 2 - 1), by_position.get(definition["slot"] * 2)]
            upstream = fingerprint(participants)
        phase = definition["phase"]
        for pid in participants:
            if pid and phase != "initial":
                # A phase spans multiple rounds: qualification is established only at its first round.
                if definition["remaining"] == (8 if phase == "best8" else 2):
                    source = next((nodes[k] for k in sources if nodes[k]["winner_id"] == pid), None)
                    qualifications[(pid, phase)] = fingerprint([phase, source["advancement"] if source else pid])
        teams = [registration(pid, phase) if pid else ([], None) for pid in participants]
        stored = latest.get(definition["key"])
        active = None
        legacy_match = None
        if stored and stored.upstream == upstream and [stored.attacker_id, stored.defender_id] == participants:
            active = stored
        elif stored is None and all(participants) and all(nodes[k]["legacy_lineage"] for k in sources):
            # Existing results always retain the original initial decks, even for an old final.
            for match in legacy:
                correct_stage = ((match.bracket_stage == {8: "quarterfinal", 4: "semifinal", 2: "final"}.get(definition["remaining"]) and match.bracket_slot == definition["slot"])
                    if tournament.registration_scope == "champion_8" else
                    True)
                if correct_stage and {match.attacker_id, match.defender_id} == set(participants) and match.winner_id in participants and sorted(r.round_number for r in match.round_results) == [1, 2, 3, 4, 5] and all(r.winner_id in participants for r in match.round_results) and match.winner_id == (match.attacker_id if sum(r.winner_id == match.attacker_id for r in match.round_results) >= 3 else match.defender_id):
                    legacy_match = match
        winner_id = active.winner_id if active else legacy_match.winner_id if legacy_match else None
        ready = all(participants) and participants[0] != participants[1] and all(complete(t[0]) for t in teams)
        result_teams = [active.attacker_teams, active.defender_teams] if active else [
            legacy_by_player.get(legacy_match.attacker_id, []), legacy_by_player.get(legacy_match.defender_id, [])
        ] if legacy_match else []
        result_participants = [active.attacker_id, active.defender_id] if active else [
            legacy_match.attacker_id, legacy_match.defender_id
        ] if legacy_match else []
        result_registration_ids = [active.attacker_registration_id, active.defender_registration_id] if active else [None, None]
        deck_review_required = bool(active and active.phase == phase and any(
            current_id is not None and current_id != saved_id
            for (_, current_id), saved_id in zip(teams, result_registration_ids)))
        upstream_change = max((advancement_changes[key] for key in sources), default=0)
        advancement_changes[definition["key"]] = max(upstream_change,
            content_revisions[definition["key"]] if active else 0)
        node = {**definition, "participants": participants, "upstream": upstream,
            "winner_id": winner_id, "can_register": bool(ready), "status": "complete" if winner_id else "ready" if ready else "locked",
            "deck_review_required": deck_review_required,
            "result_needs_reregistration": stored is not None and active is None,
            "result_needs_review": active is not None and upstream_change > active.id,
            "teams": [t[0] for t in teams], "registration_ids": [t[1] for t in teams],
            "revision_id": active.id if active else None, "legacy_match_id": legacy_match.id if legacy_match else None,
            "result_phase": active.phase if active else "initial" if legacy_match else phase,
            "result_registration_ids": result_registration_ids,
            "rounds": active.rounds if active else [r.winner_id for r in sorted(legacy_match.round_results, key=lambda r: r.round_number)] if legacy_match else [],
            "result_teams": result_teams, "result_participants": result_participants,
            "legacy_lineage": stored is None and all(nodes[k]["legacy_lineage"] for k in sources),
            "advancement": result_advancement(definition["key"], active.id if active else f"legacy:{legacy_match.id}" if legacy_match else None, winner_id)}
        nodes[definition["key"]] = node
    for node in reversed(list(nodes.values())):
        downstream = node.setdefault("dependent_results", {})
        if node["winner_id"] is not None:
            revision = node["revision_id"] or -node["legacy_match_id"]
            for source in node["sources"]:
                nodes[source]["dependent_results"] = {node["key"]: revision, **downstream}
    result = (players, nodes, qualifications, registration)
    if scope is not None:
        scope["contexts"][tournament.id] = result
    return result


def phase_statistics(phase, nodes, player_decks):
    adoption = Counter()
    team_adoption, team_wins, team_played = Counter(), Counter(), Counter()
    for teams in player_decks:
        if complete(teams):
            team_adoption.update(set(tuple(sorted(c["id"] for c in team["characters"])) for team in teams))
            for team in teams:
                adoption.update(c["id"] for c in team["characters"] if c["id"] != 9999)
    wins, played = Counter(), Counter()
    matches = 0
    for node in nodes.values():
        if not node["winner_id"] or node["deck_review_required"] or node["result_phase"] != phase:
            continue
        matches += 1
        for pid, teams in zip(node["result_participants"], node["result_teams"]):
            for team in teams:
                rn = team["team_number"] - 1
                if rn not in range(len(node["rounds"])):
                    continue
                canonical = tuple(sorted(c["id"] for c in team["characters"] if c["id"] is not None))
                if len(canonical) == 5:
                    team_played[canonical] += 1
                    team_wins[canonical] += node["rounds"][rn] == pid
                for c in team["characters"]:
                    cid = c["id"]
                    if cid and cid != 9999:
                        played[cid] += 1
                        wins[cid] += node["rounds"][rn] == pid
    return {"matches": matches, "registered_players": sum(complete(t) for t in player_decks),
        "teams": [{"character_ids": list(key), "adoptions": team_adoption[key], "wins": team_wins[key], "played": team_played[key]} for key in sorted(set(team_adoption) | set(team_played))],
        "characters": [{"id": cid, "adoptions": adoption[cid], "wins": wins[cid], "played": played[cid]} for cid in sorted(set(adoption) | set(played))]}


def state(tournament, db, *, context_data=None):
    players, nodes, qualifications, registration = context(tournament, db) if context_data is None else context_data
    phases = ["initial", "final"] if tournament.registration_scope == "champion_8" else list(PHASES)
    deck_entries = []
    for player in players:
        for phase in phases:
            teams, revision_id = registration(player.id, phase)
            deck_entries.append({"player_id": player.id, "phase": phase, "eligible": (player.id, phase) in qualifications,
                "qualification": qualifications.get((player.id, phase)), "teams": teams, "revision_id": revision_id, "complete": complete(teams)})
    return {"format": tournament.registration_scope, "phases": phases,
        "players": [{"id": p.id, "name": p.name, "seed_number": p.seed_number, "champion_slot": p.champion_slot, "icon_url": p.icon_url} for p in players],
        "registrations": deck_entries, "matches": list(nodes.values()),
        "statistics": {phase: phase_statistics(phase, nodes, [e["teams"] for e in deck_entries if e["phase"] == phase and e["eligible"]]) for phase in phases}}


def validate_teams(teams, db):
    if not isinstance(teams, list) or len(teams) != 5:
        raise HTTPException(422, "Exactly five teams are required")
    cleaned = []
    for team in teams:
        if not isinstance(team, dict) or type(team.get("team_number")) is not int or not isinstance(team.get("characters"), list) or len(team["characters"]) != 5 or any(not isinstance(c, dict) for c in team["characters"]):
            raise HTTPException(422, "Invalid team")
        cleaned.append({"team_number": team.get("team_number"), "characters": [
            {"id": c.get("id"), "collection_level": c.get("collection_level") if c.get("collection_level") in COLLECTION_VALUES else None}
            for c in team["characters"] if isinstance(c, dict)]})
    if not complete(cleaned):
        raise HTTPException(422, "Five resolved teams with no duplicate characters are required")
    ids = {c["id"] for t in cleaned for c in t["characters"] if c["id"] != 9999}
    if ids != lock_character_ids(db, ids):
        raise HTTPException(422, "Unknown character")
    return sorted(cleaned, key=lambda t: t["team_number"])


def lock_character_ids(db, ids):
    # Phase history uses JSON rather than a Character foreign key.
    return {pid for (pid,) in db.query(models.Character.id).filter(models.Character.id.in_(ids))
            .order_by(models.Character.id).with_for_update(read=True, key_share=True, of=models.Character)}


def character_in_history(db, character_id):
    columns = (models.ArenaDeckRegistration.teams, models.ArenaMatchRevision.attacker_teams,
               models.ArenaMatchRevision.defender_teams)
    if db.get_bind().dialect.name == "postgresql":
        pattern = [{"characters": [{"id": character_id}]}]
        return any(db.query(column).filter(cast(column, JSONB).contains(pattern)).first() is not None
                   for column in columns)
    return any(slot.get("id") == character_id for column in columns
               for (teams,) in db.query(column).yield_per(128) for team in teams
               for slot in team.get("characters", []))


def append_registration(tournament, player_id, phase, qualification, teams, db):
    registration = models.ArenaDeckRegistration(tournament_id=tournament.id, player_id=player_id,
        phase=phase, qualification=qualification, teams=teams)
    db.add(registration)
    return registration


def relink_registration_results(tournament, nodes, registrations, db):
    """Update active same-stage results without changing their wins or advancement."""
    by_player_phase = {(row.player_id, row.phase): row for row in registrations}
    if not by_player_phase:
        return False
    db.flush()

    updates = {}
    for node in nodes.values():
        if node["revision_id"] is None or node["result_phase"] != node["phase"]:
            continue
        for side, player_id in enumerate(node["result_participants"]):
            row = by_player_phase.get((player_id, node["result_phase"]))
            if row is not None and (node["result_registration_ids"][side] != row.id or
                                    node["result_teams"][side] != row.teams):
                updates.setdefault(node["revision_id"], {})[side] = row
    if updates:
        results = db.query(models.ArenaMatchRevision).filter(
            models.ArenaMatchRevision.tournament_id == tournament.id,
            models.ArenaMatchRevision.id.in_(updates)
        ).all()
        for result in results:
            sides = updates[result.id]
            if 0 in sides:
                result.attacker_registration_id = sides[0].id
                result.attacker_teams = sides[0].teams
            if 1 in sides:
                result.defender_registration_id = sides[1].id
                result.defender_teams = sides[1].teams

    legacy_changed = False
    if tournament.registration_scope == "full_64":
        initial = {pid: row for (pid, phase), row in by_player_phase.items() if phase == "initial"}
        if initial:
            legacy_changed = relink_approved_legacy_results(db, tournament.id, nodes, initial)
    if updates or legacy_changed:
        db.flush()
    return bool(updates or legacy_changed)


def save_registration(tournament, player_id, phase, payload, db, *, commit=True, return_state=True):
    _, nodes, qualifications, _ = context(tournament, db)
    qualification = qualifications.get((player_id, phase))
    if qualification is None:
        raise HTTPException(409, "Player is not qualified for this registration phase")
    if payload.get("qualification") != qualification:
        raise HTTPException(409, "Qualification changed; reload before saving")
    latest = db.query(models.ArenaDeckRegistration).filter_by(tournament_id=tournament.id, player_id=player_id, phase=phase).order_by(models.ArenaDeckRegistration.id.desc()).first()
    if payload.get("revision_id") != (latest.id if latest and latest.qualification == qualification else None):
        raise HTTPException(409, "Registration changed; reload before saving")
    teams = validate_teams(payload.get("teams"), db)
    registration = append_registration(tournament, player_id, phase, qualification, teams, db)
    relink_registration_results(tournament, nodes, [registration], db)
    if commit:
        db.commit()
    return state(tournament, db) if return_state else registration


def save_result(tournament, key, payload, db):
    _, nodes, _, _ = context(tournament, db)
    node = nodes.get(key)
    if not node or node["status"] == "locked":
        raise HTTPException(409, "Qualified participants and five complete teams are required")
    if not all(complete(t) for t in node["teams"]):
        raise HTTPException(409, "Complete phase registrations are required")
    if payload.get("upstream") != node["upstream"] or payload.get("registration_ids") != node["registration_ids"] or payload.get("revision_id") != node["revision_id"]:
        raise HTTPException(409, "Match or registration changed; reload before saving")
    if node["deck_review_required"]:
        raise HTTPException(409, "編成を保存し直してから、試合結果を修正してください。")
    participants = node["participants"]
    rounds = payload.get("rounds")
    if not isinstance(rounds, list) or len(rounds) != 5 or any(type(pid) is not int or pid not in participants for pid in rounds):
        raise HTTPException(422, "Exactly five participant round winners are required")
    pending = [(node, rounds)]
    require_result_correction_approval(pending, payload.get("invalidated_results"))
    if not node["revision_id"] or node["rounds"] != rounds or node["result_needs_review"]:
        save_result_revisions(tournament, nodes, pending, db)
    db.commit()
    return state(tournament, db)


def round_winner(node, rounds):
    participants = node["participants"]
    return participants[0] if rounds.count(participants[0]) >= 3 else participants[1]


def require_result_correction_approval(pending, accepted):
    affected = {}
    for node, rounds in pending:
        if node["winner_id"] is not None and (not node["revision_id"] or round_winner(node, rounds) != node["winner_id"]):
            affected.update(node["dependent_results"])
    if affected != (accepted if accepted is not None else {}):
        raise HTTPException(409, {"code": "result_impact_changed", "match_keys": list(affected)})
    return affected


def save_result_revisions(tournament, nodes, pending, db):
    rows = [append_result(tournament, node, rounds, db) for node, rounds in pending]
    db.flush()
    changed_winners = {row.match_key for row in rows if row.winner_id != nodes[row.match_key]["winner_id"]}
    same_winner = [row for row in rows if nodes[row.match_key]["revision_id"] is not None
                   and row.match_key not in changed_winners]
    preserve_result_advancement_links(nodes, same_winner, changed_winners, db)
    return rows


def append_result(tournament, node, rounds, db):
    participants = node["participants"]
    result = models.ArenaMatchRevision(tournament_id=tournament.id, match_key=node["key"], phase=node["phase"], upstream=node["upstream"],
        attacker_id=participants[0], defender_id=participants[1], winner_id=round_winner(node, rounds),
        attacker_registration_id=node["registration_ids"][0], defender_registration_id=node["registration_ids"][1],
        attacker_teams=node["teams"][0], defender_teams=node["teams"][1], rounds=rounds)
    db.add(result)
    return result


def result_advancement(key, revision_id, winner_id):
    return fingerprint([key, revision_id, winner_id])


def preserve_result_advancement_links(nodes, corrections, changed_winners, db):
    """Carry direct links to new revisions of results whose winner is unchanged."""
    if not corrections:
        return
    updated = {row.match_key: result_advancement(row.match_key, row.id, row.winner_id)
               for row in corrections}
    for node in nodes.values():
        sources = node["sources"]
        if not updated.keys() & set(sources):
            continue
        if node["revision_id"] is not None and changed_winners.isdisjoint(sources):
            downstream = db.get(models.ArenaMatchRevision, node["revision_id"])
            downstream.upstream = fingerprint([updated.get(key, nodes[key]["advancement"]) for key in sources])
        for key, registration_id in zip(sources, node["registration_ids"]):
            if key in updated and registration_id is not None and nodes[key]["phase"] != node["phase"]:
                registration = db.get(models.ArenaDeckRegistration, registration_id)
                registration.qualification = fingerprint([node["phase"], updated[key]])


def history(tournament, db):
    players = db.query(models.Player).filter_by(tournament_id=tournament.id).all()
    originals = {p.id: legacy_teams(p, db) for p in players}
    registrations = [{"id": r.id, "player_id": r.player_id, "phase": r.phase, "teams": r.teams}
        for r in db.query(models.ArenaDeckRegistration).filter_by(tournament_id=tournament.id).order_by(models.ArenaDeckRegistration.id.desc()).all()]
    for deck in db.query(models.DeckSet).filter(models.DeckSet.player_id.in_(list(originals))).all():
        registrations.append({"id": -deck.id, "player_id": deck.player_id, "phase": "initial", "teams": [
            {"team_number": t.team_number, "characters": [{"id": getattr(t, f"char{i}_id"), "collection_level": getattr(t, f"collection{i}")} for i in range(1, 6)]}
            for t in sorted(deck.teams, key=lambda t: t.team_number)]})
    results = [{"id": r.id, "key": r.match_key, "phase": r.phase, "participants": [r.attacker_id, r.defender_id],
        "winner_id": r.winner_id, "rounds": r.rounds, "teams": [r.attacker_teams, r.defender_teams]}
        for r in db.query(models.ArenaMatchRevision).filter_by(tournament_id=tournament.id).order_by(models.ArenaMatchRevision.id.desc()).all()]
    for match in db.query(models.Match).filter_by(tournament_id=tournament.id).all():
        results.append({"id": -match.id, "key": match.stage, "phase": "initial", "participants": [match.attacker_id, match.defender_id],
            "winner_id": match.winner_id, "rounds": [r.winner_id for r in sorted(match.round_results, key=lambda r: r.round_number)],
            "teams": [originals.get(match.attacker_id, []), originals.get(match.defender_id, [])]})
    return {"registrations": registrations, "results": results}


def publication_readiness(tournament, db):
    data = state(tournament, db)
    initial = [r for r in data["registrations"] if r["phase"] == "initial"]
    count = len(data["players"])
    complete_count = sum(r["complete"] for r in initial)
    review_count = sum(n["deck_review_required"] for n in data["matches"])
    match_count = sum(n["status"] == "complete" for n in data["matches"]) - review_count
    issues = []
    if not count or complete_count != count:
        issues.append({"code": "incomplete_initial", "message": "Every player needs five complete initial teams"})
    if tournament.registration_scope == "champion_8" and (count != 8 or match_count + review_count != 7):
        issues.append({"code": "incomplete_bracket", "message": "Eight players and seven complete matches are required"})
    if review_count:
        issues.append({"code": "outdated_result_decks",
                       "message": f"{review_count}試合の結果に編成の訂正が反映されていません。公開前に、対象の指揮官の編成を保存し直してください。"})
    return {"can_publish": not issues, "errors": issues, "warnings": [], "player_count": count,
        "complete_player_count": complete_count, "incomplete_player_count": count-complete_count,
        "unresolved_slot_count": sum(25 for r in initial if not r["complete"]), "match_count": match_count,
        "invalid_slots": [], "invalid_match_slots": [],
        "counts": {"players": count, "complete_players": complete_count, "teams": complete_count * 5, "matches": match_count, "round_results": match_count * 5}}


# Read adapters keep existing initial-registration analytics separate from later phases.
# These are transient objects: they are never attached to the Session or persisted.
def projected_deck(player_id, teams, identity, *, registration_id=None):
    from types import SimpleNamespace
    rows = []
    for team in teams:
        fields = {"id": identity * 10 - team["team_number"], "team_number": team["team_number"], "deck_set_id": identity}
        for index, c in enumerate(team["characters"], 1):
            fields[f"char{index}_id"] = c["id"]
            fields[f"collection{index}"] = c.get("collection_level")
        rows.append(SimpleNamespace(**fields))
    return SimpleNamespace(id=identity, player_id=player_id, teams=rows, created_at=0, registration_id=registration_id)


def initial_deck_sets(db, player_ids):
    scope = db.info.get("arena_analysis_scope")
    wanted = set(player_ids)
    players = ([p for p in scope["players"] if p.id in wanted] if scope is not None else
        db.query(models.Player).filter(models.Player.id.in_(wanted)).all())
    tids = {p.tournament_id for p in players}
    tournaments = ([t for t in scope["tournaments"].values() if t.id in tids] if scope is not None else
        db.query(models.Tournament).filter(models.Tournament.id.in_(tids)).all())
    arenas = {t.id: t for t in tournaments if supported(t)}
    regular_ids = {p.id for p in players if p.tournament_id not in arenas}
    result = ([d for d in scope["decks"] if d.player_id in regular_ids] if scope is not None else
        db.query(models.DeckSet).options(selectinload(models.DeckSet.teams)).filter(models.DeckSet.player_id.in_(regular_ids)).all() if regular_ids else [])
    for tournament in arenas.values():
        revisions = ([r for r in scope["registrations"] if r.tournament_id == tournament.id and r.phase == "initial"] if scope is not None else
            db.query(models.ArenaDeckRegistration).filter_by(tournament_id=tournament.id, phase="initial").order_by(models.ArenaDeckRegistration.id).all())
        latest = {r.player_id: r for r in revisions}
        fallback = legacy_teams_by_player([p for p in players if p.tournament_id == tournament.id and p.id not in latest], db)
        for player in players:
            if player.tournament_id != tournament.id:
                continue
            revision = latest.get(player.id)
            teams = revision.teams if revision else fallback[player.id]
            if teams:
                deck = projected_deck(player.id, teams, -player.id, registration_id=revision.id if revision else None)
                if revision is None and normalized_stage(tournament, "initial") == "league":
                    deck.legacy_initial_signature = exact_set_signature(teams)
                result.append(deck)
    return result


def legacy_league_link_input(node, *, allow_corrected=False):
    """Return the current evidence for one active old league match."""
    if (node["remaining"] not in (64, 32, 16) or node["result_phase"] != "initial"
            or node["revision_id"] is not None or node["legacy_match_id"] is None):
        return None
    participants = node["result_participants"]
    rounds = node["rounds"]
    if (len(participants) != 2 or len(set(participants)) != 2 or len(rounds) != 5
            or any(winner not in participants for winner in rounds)
            or rounds.count(node["winner_id"]) < 3):
        return None
    current = dict(zip(node["participants"], zip(node["teams"], node["registration_ids"])))
    teams, ids = map(list, zip(*(current.get(pid, ([], None)) for pid in participants)))
    signatures = [exact_set_signature(side) for side in teams]
    if not all(signatures) or (any(ids) and not allow_corrected):
        return None
    if any(reg_id is None and signature != exact_set_signature(original)
           for reg_id, signature, original in zip(ids, signatures, node["result_teams"])):
        return None
    link = {"match_key": node["key"], "match_id": node["legacy_match_id"],
            "participants": participants, "winner": node["winner_id"], "rounds": rounds,
            "teams": teams if any(ids) else node["result_teams"]}
    if any(ids):
        link["registration_ids"] = ids
    return link


def approved_legacy_link(node, link):
    if link is None:
        return None
    live = legacy_league_link_input(node, allow_corrected=True)
    return link if live is not None and fingerprint(live) == fingerprint(link) else None


def relink_approved_legacy_results(db, tournament_id, nodes, registrations):
    batch = db.get(models.ArenaLegacyLeagueLinkBatch, tournament_id)
    if batch is None:
        return False
    registrations = {pid: row for pid, row in registrations.items() if exact_set_signature(row.teams) is not None}
    links = dict(batch.links)
    for key, link in batch.links.items():
        node = nodes.get(key)
        if node is None or not registrations.keys() & set(node["result_participants"]) or not approved_legacy_link(node, link):
            continue
        teams = list(link["teams"])
        ids = list(link.get("registration_ids", [None, None]))
        for side, player_id in enumerate(link["participants"]):
            row = registrations.get(player_id)
            if row is not None:
                teams[side] = row.teams
                ids[side] = row.id
        links[key] = {**link, "teams": teams, "registration_ids": ids}
    if links == batch.links:
        return False
    batch.links = links
    return True


def effective_matches(db, tournament_ids, *, include_deck_reviews=False):
    """Use confirmed results for statistics; bracket readers can include results awaiting correction."""
    from types import SimpleNamespace
    scope = db.info.get("arena_analysis_scope")
    tournaments = ([t for t in scope["tournaments"].values() if t.id in tournament_ids] if scope is not None else
        db.query(models.Tournament).filter(models.Tournament.id.in_(tournament_ids)).all())
    full64_ids = [t.id for t in tournaments if supported(t) and t.registration_scope == "full_64"]
    approved = {batch.id: batch.links for batch in db.query(models.ArenaLegacyLeagueLinkBatch)
                .filter(models.ArenaLegacyLeagueLinkBatch.id.in_(full64_ids)).all()} if full64_ids else {}
    result = []
    for tournament in tournaments:
        if not supported(tournament):
            result.extend([m for m in scope["matches"] if m.tournament_id == tournament.id] if scope is not None else
                db.query(models.Match).options(selectinload(models.Match.round_results)).filter_by(tournament_id=tournament.id).all())
            continue
        players, nodes, _, _ = context(tournament, db)
        by_id = {p.id: p for p in players}
        for node in nodes.values():
            if not node["winner_id"] or (node["deck_review_required"] and not include_deck_reviews):
                continue
            pid1, pid2 = node["result_participants"]
            identity = -node["revision_id"] if node["revision_id"] else node["legacy_match_id"]
            saved_teams = node["result_teams"] if node["revision_id"] else None
            registration_ids = node["result_registration_ids"]
            link = approved_legacy_link(node, approved.get(tournament.id, {}).get(node["key"]))
            if link is not None:
                saved_teams = link["teams"]
                registration_ids = link.get("registration_ids", registration_ids)
            result.append(SimpleNamespace(id=identity, tournament_id=tournament.id, tournament=tournament,
                attacker=by_id.get(pid1), defender=by_id.get(pid2), winner=by_id.get(node["winner_id"]), created_at=None,
                stage="Final" if node["remaining"] == 2 else f"Best {node['remaining']}",
                bracket_stage={8: "quarterfinal", 4: "semifinal", 2: "final"}.get(node["remaining"]) if tournament.registration_scope == "champion_8" else None,
                bracket_slot=node["slot"] if tournament.registration_scope == "champion_8" else None,
                attacker_id=pid1, defender_id=pid2, winner_id=node["winner_id"],
                round_results=[SimpleNamespace(match_id=identity, round_number=i+1, winner_id=pid) for i, pid in enumerate(node["rounds"])],
                arena_phase=node["result_phase"], arena_deck_history_verified=saved_teams is not None,
                arena_remaining=node["remaining"],
                arena_registration_ids=dict(zip(node["result_participants"], registration_ids)),
                arena_saved_teams=dict(zip(node["result_participants"], saved_teams)) if saved_teams is not None else {},
                arena_decks={pid: projected_deck(pid, teams, -pid) for pid, teams in zip(
                    node["result_participants"], saved_teams if saved_teams is not None else node["result_teams"])}))
    return result


def deck_for_match(match, player_id, db):
    if hasattr(match, "arena_decks"):
        return match.arena_decks.get(player_id)
    scope = db.info.get("arena_analysis_scope")
    if scope is not None:
        return next((d for d in scope["decks"] if d.player_id == player_id), None)
    return db.query(models.DeckSet).filter_by(player_id=player_id).first()



def validate_analysis_phase(tournament, phase):
    if phase in ("league", "championship"):
        if not analysis_applicable(tournament, phase):
            raise HTTPException(422, "Registration stage does not apply to this tournament")
        phase = stored_analysis_phase(tournament, phase)
    if not supported(tournament):
        # "initial" remains a compatibility alias for unpartitioned beta data.
        if phase not in ("initial", "legacy"):
            raise HTTPException(422, "Beta tournaments have no registration phases")
        return
    allowed = ("initial", "final") if tournament.registration_scope == "champion_8" else PHASES
    if phase not in allowed or (phase != "initial" and not supported(tournament)):
        raise HTTPException(422, "Registration phase does not apply to this tournament")


def phase_deck_sets(db, player_ids, phase="initial"):
    if phase in ("league", "championship"):
        scope = db.info.get("arena_analysis_scope")
        if scope is None:
            players = db.query(models.Player).filter(models.Player.id.in_(player_ids)).all()
            with analysis_scope(db, {p.tournament_id for p in players}):
                return phase_deck_sets(db, player_ids, phase)
        wanted = set(player_ids)
        result = []
        for tournament in scope["tournaments"].values():
            if not analysis_applicable(tournament, phase):
                continue
            ids = [p.id for p in scope["players"] if p.id in wanted and p.tournament_id == tournament.id]
            if ids:
                result.extend(phase_deck_sets(db, ids, stored_analysis_phase(tournament, phase)))
        return result
    if phase in ("initial", "legacy"):
        return initial_deck_sets(db, player_ids)
    scope = db.info.get("arena_analysis_scope")
    wanted = set(player_ids)
    players = ([p for p in scope["players"] if p.id in wanted] if scope is not None else
        db.query(models.Player).filter(models.Player.id.in_(wanted)).all())
    result = []
    tids = {p.tournament_id for p in players}
    tournaments = ([t for t in scope["tournaments"].values() if t.id in tids] if scope is not None else
        db.query(models.Tournament).filter(models.Tournament.id.in_(tids)).all())
    for tournament in tournaments:
        validate_analysis_phase(tournament, phase)
        _, _, qualifications, registration = context(tournament, db)
        for player in players:
            if player.tournament_id != tournament.id or (player.id, phase) not in qualifications:
                continue
            teams, revision_id = registration(player.id, phase)
            if teams:
                result.append(projected_deck(player.id, teams, -player.id, registration_id=revision_id))
    return result
