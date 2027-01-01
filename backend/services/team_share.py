"""Stateless, signed snapshots. Never store a share or accept client-provided results."""
import base64
import hashlib
import hmac
import os
import time
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

import models
from database import get_db
from services import composition_analytics
from services.character_templates import find_character_template
from services.team_share_image import render_card

router = APIRouter(prefix="/api/team-share")
Id = Annotated[int, Field(strict=True, ge=1, le=2147483647)]
Phase = Literal["all", "league", "championship", "final", "legacy"]


class ShareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slots: list[Id] = Field(min_length=5, max_length=5)
    tournaments: list[Id] = Field(min_length=1, max_length=100)
    phase: Phase = "all"


def signature(body: str) -> str:
    secret = os.getenv("TEAM_SHARE_SECRET") or os.getenv("SECRET_KEY")
    if not secret:
        raise HTTPException(503, "Sharing not configured")
    digest = hmac.new(secret.encode(), b"nikkeari:team-share:v1:" + body.encode("ascii"), hashlib.sha256)
    return base64.urlsafe_b64encode(digest.digest()).decode().rstrip("=")


def encode(req: ShareRequest, team: dict, minute: int) -> str:
    counts = [team[key] for key in ("win_count", "total_matches", "attack_wins", "attack_matches")]
    body = ".".join(("1", "-".join(map(str, req.tournaments)), "-".join(map(str, req.slots)),
                     req.phase, "-".join(map(str, counts)), str(minute)))
    return body + "." + signature(body)


def decode(token: str):
    if len(token) > 1400 or not token.isascii() or token.count(".") != 6:
        raise HTTPException(404)
    body, tag = token.rsplit(".", 1)
    if not hmac.compare_digest(signature(body), tag):
        raise HTTPException(404)
    version, tournaments, slots, phase, counts, minute = body.split(".")
    if version != "1":
        raise HTTPException(404)
    req = ShareRequest(tournaments=list(map(int, tournaments.split("-"))),
                       slots=list(map(int, slots.split("-"))), phase=phase)
    return req, tuple(map(int, counts.split("-"))), int(minute)


def public_scope(db, req):
    # Recheck publication even on cached image hits. Never narrow a partially private selection.
    rows = (db.query(models.Tournament.id, models.Tournament.championship_id,
                     models.Tournament.season, models.Championship.name, models.AppUser.play_server)
            .outerjoin(models.Championship, models.Championship.id == models.Tournament.championship_id)
            .outerjoin(models.AppUser, models.AppUser.id == models.Tournament.created_by)
            .filter(models.Tournament.id.in_(req.tournaments),
                    models.Tournament.publication_status == "published",
                    models.Tournament.has_match_data.is_(True)).all())
    if not rows or len(rows) != len(req.tournaments):
        raise HTTPException(404)
    scopes = {(title, name if title else season, server) for _, title, season, name, server in rows}
    if len(scopes) != 1:
        raise HTTPException(404)
    _, season, server = scopes.pop()
    return season or "", server or ""


def snapshot(token: str, db):
    req, counts, minute = decode(token)
    season, server = public_scope(db, req)
    wins, total, attack_wins, attacks = counts
    rate = composition_analytics.rate
    return dict(token=token, slots=req.slots, tournaments=req.tournaments, phase=req.phase,
                season=season, server=server, capturedAt=minute * 60000, wins=wins, total=total,
                winRate=rate(wins, total), attack=rate(attack_wins, attacks),
                defense=rate(wins - attack_wins, total - attacks))


@router.post("")
def issue(req: ShareRequest, db: Session = Depends(get_db)):
    req.tournaments = sorted(set(req.tournaments))
    public_scope(db, req)
    key = ",".join(map(str, sorted(req.slots)))
    data = composition_analytics.load(db, req.tournaments, None)
    team = next((item for item in data["teams"][req.phase] if item["canonical_id"] == key), None)
    if not team:
        raise HTTPException(404, "No public data for this team")
    return snapshot(encode(req, team, int(time.time() // 60)), db)


@router.get("/{token}")
def resolve(token: str, db: Session = Depends(get_db)):
    data = snapshot(token, db)
    names = dict(db.query(models.Character.id, models.Character.name)
                 .filter(models.Character.id.in_(data["slots"])).all())
    data["characters"] = [dict(id=cid, name=names.get(cid, str(cid)),
                               is_template_available=bool(find_character_template("uploads", cid)))
                          for cid in data["slots"]]
    return data


@router.get("/{token}/card.png")
def card(token: str, db: Session = Depends(get_db)):
    data = snapshot(token, db)
    date = datetime.fromtimestamp(data["capturedAt"] / 1000, timezone.utc).strftime("%Y.%m.%d")
    icons = []
    for cid in data["slots"]:
        path = find_character_template("uploads", cid)
        icons.append((cid, path, path.stat().st_mtime_ns if path else 0))
    image = render_card(tuple(icons), data["server"], data["season"], data["phase"], date,
                        data["wins"], data["total"], data["winRate"], data["attack"], data["defense"])
    return Response(content=image, media_type="image/png", headers={"Cache-Control": "public, max-age=300"})
