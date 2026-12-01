"""Create independent draft fixtures in the dedicated bulk-registration database."""

import argparse
from datetime import date
import json
import os
from urllib.parse import urlsplit


CASES = (
    ("64-initial", "full_64", "initial"),
    ("64-best8", "full_64", "best8"),
    ("64-final", "full_64", "final"),
    ("8-initial", "champion_8", "initial"),
    ("8-final", "champion_8", "final"),
)


def create_tournament(db, models, arena_phases, owner_id, name, scope, phase, teams):
    tournament = models.Tournament(name=name, date=date.today(), created_by=owner_id,
        registration_scope=scope, publication_status="draft", legacy_deck_registration_phases=True,
        legacy_is_champion_arena=True)
    db.add(tournament)
    db.flush()
    champion = scope == "champion_8"
    size = 8 if champion or phase == "initial" else 64
    for position in range(1, size + 1):
        player = models.Player(tournament_id=tournament.id, name=f"検証枠 {position}",
            champion_slot=position if champion else None, seed_number=None if champion else position)
        db.add(player)
        db.flush()
        if phase != "initial":
            arena_phases.append_registration(tournament, player.id, "initial", "initial", teams, db)
    db.flush()
    if phase == "initial":
        return tournament.id

    for round_size in ([8, 4] if champion else [64, 32, 16] if phase == "best8" else [64, 32, 16, 8, 4]):
        _, nodes, qualifications, _ = arena_phases.context(tournament, db)
        if round_size == 8 and not champion:
            for (player_id, stage), qualification in qualifications.items():
                if stage == "best8":
                    arena_phases.append_registration(tournament, player_id, stage, qualification, teams, db)
            db.flush()
            _, nodes, _, _ = arena_phases.context(tournament, db)
        for node in nodes.values():
            if node["remaining"] != round_size:
                continue
            if node["status"] != "ready":
                raise RuntimeError(f"Fixture match is not ready: {node['key']}")
            attacker, defender = node["participants"]
            attacker_registration, defender_registration = node["registration_ids"]
            db.add(models.ArenaMatchRevision(tournament_id=tournament.id, match_key=node["key"],
                phase=node["phase"], upstream=node["upstream"], attacker_id=attacker, defender_id=defender,
                winner_id=attacker, attacker_registration_id=attacker_registration,
                defender_registration_id=defender_registration, attacker_teams=node["teams"][0],
                defender_teams=node["teams"][1], rounds=[attacker] * 5))
        db.flush()
    return tournament.id


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", choices=("acceptance", "verification", "concurrency"), default="acceptance")
    args = parser.parse_args()
    url = urlsplit(os.environ.get("DATABASE_URL", ""))
    if url.hostname != "db" or url.path != "/nikke_bulk_player_local" or url.username != "bulk_local":
        raise SystemExit("Seed refused outside the dedicated local database.")

    import models
    from database import SessionLocal
    from services import arena_phases

    with SessionLocal() as db:
        owner = db.query(models.AppUser).filter_by(email="bulk-admin@example.test").one()
        character_ids = [id for (id,) in db.query(models.Character.id)
                         .filter(models.Character.id != 9999).order_by(models.Character.id).limit(25)]
        if len(character_ids) != 25:
            raise SystemExit("At least 25 test characters are required.")
        teams = [{"team_number": team + 1, "characters": [
            {"id": id, "collection_level": "none"} for id in character_ids[team * 5:team * 5 + 5]
        ]} for team in range(5)]
        results = {}
        for name, scope, phase in CASES:
            if args.suite == "concurrency" and name != "64-best8":
                continue
            title = f"Phase 3 {args.suite} {name}"
            existing = db.query(models.Tournament).filter_by(created_by=owner.id, name=title).one_or_none()
            results[name] = existing.id if existing else create_tournament(
                db, models, arena_phases, owner.id, title, scope, phase, teams)
        db.commit()
        print(json.dumps(results))


if __name__ == "__main__":
    main()
