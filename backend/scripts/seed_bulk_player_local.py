"""Create two draft tournaments only in the dedicated Phase 1 local database."""

from datetime import date
import os
from urllib.parse import urlsplit


def main():
    url = urlsplit(os.environ.get("DATABASE_URL", ""))
    if url.hostname != "db" or url.path != "/nikke_bulk_player_local" or url.username != "bulk_local":
        raise SystemExit("Seed refused outside the dedicated local database.")

    import models
    from auth import hash_password
    from database import SessionLocal

    with SessionLocal() as db:
        admin = db.query(models.AppUser).filter_by(email="bulk-admin@example.test").one_or_none()
        if admin is None:
            admin = models.AppUser(
                email="bulk-admin@example.test",
                hashed_password=hash_password(os.environ["FIRST_ADMIN_PASSWORD"]),
                role="admin", approval_status="active", provider_name="一括登録検証",
            )
            db.add(admin)
            db.flush()
        for scope, name in (("full_64", "ローカル検証 64人"), ("champion_8", "ローカル検証 8人")):
            tournament = db.query(models.Tournament).filter_by(created_by=admin.id, name=name).one_or_none()
            if tournament is None:
                tournament = models.Tournament(
                    created_by=admin.id, name=name, date=date.today(),
                    registration_scope=scope, publication_status="draft", legacy_is_champion_arena=True,
                    legacy_has_match_data=False,
                )
                db.add(tournament)
                db.flush()
            print(f"{scope}: http://localhost:3017/tournament/{tournament.id}")
        db.commit()


if __name__ == "__main__":
    main()
