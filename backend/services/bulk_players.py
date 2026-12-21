"""Validation and atomic publication of a reviewed bracket roster."""

from base64 import b64decode
from binascii import Error as Base64Error
from hashlib import sha256
from io import BytesIO
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import time

from fastapi import HTTPException
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import models
from services.player_icons import encode_webp, icon_mutation_lock, InvalidIcon, server_icon_storage_enabled

ICON_BYTES = 256 * 1024
SAVE_BYTES = 3 * 1024 * 1024
ICON_NAME = re.compile(r"bulk_\d+_[a-f0-9]{32}\.webp")
STAGED_NAME = re.compile(r"\.bulk_[a-f0-9]{24}\.tmp")


class ReviewedPlayer(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    position: int = Field(ge=1, le=8)
    expected: str = Field(pattern=r"^[a-f0-9]{64}$")
    private_name: str | None = Field(max_length=50)
    icon: str | None = Field(default=None, max_length=((ICON_BYTES + 2) // 3) * 4)


class ReviewedRoster(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    players: list[ReviewedPlayer] = Field(min_length=8, max_length=8)


async def bounded_body(request, limit):
    declared = request.headers.get("content-length")
    if declared is not None and (not declared.isascii() or not declared.isdigit() or len(declared) > 10 or int(declared) > limit):
        raise HTTPException(413, "画像または送信データの容量上限を超えています。")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "画像または送信データの容量上限を超えています。")
        data.extend(chunk)
    return bytes(data)


def parse_reviewed_roster(raw):
    try:
        roster = ReviewedRoster.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "指揮官の登録内容を確認してください。") from None
    rows = {row.position: row for row in roster.players}
    if len(rows) != 8:
        raise HTTPException(422, "8つの枠を重複なく指定してください。")
    for row in rows.values():
        if row.private_name and any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in row.private_name):
            raise HTTPException(422, "非公開ネームに使用できない文字が含まれています。")
        row.private_name = (row.private_name or "").strip() or None
    return rows


def encode_icons(rows):
    icons = {}
    for position, row in rows.items():
        if row.icon is None:
            continue
        try:
            raw = b64decode(row.icon, validate=True)
            if not raw or len(raw) > ICON_BYTES:
                raise ValueError()
            with Image.open(BytesIO(raw)) as image:
                if max(image.size) > 512:
                    raise ValueError()
            icons[position] = encode_webp(raw)
        except (Base64Error, ValueError, InvalidIcon, OSError, Image.DecompressionBombError):
            raise HTTPException(422, "指揮官アイコンを確認してください。") from None
    return icons


def positions(tournament, group):
    if tournament.registration_scope == "full_64" and 1 <= group <= 8:
        return "seed_number", {n: (group - 1) * 8 + n for n in range(1, 9)}
    if tournament.registration_scope == "champion_8" and group == 1:
        return "champion_slot", {n: n for n in range(1, 9)}
    raise HTTPException(422, "対象のトーナメント枠を指定してください。")


def current_players(tournament, group, db):
    field, keys = positions(tournament, group)
    column = getattr(models.Player, field)
    players = db.query(models.Player).filter(models.Player.tournament_id == tournament.id, column.in_(keys.values())).populate_existing().all()
    by_key = {getattr(p, field): p for p in players}
    return field, keys, {n: by_key.get(key) for n, key in keys.items()}


def revision(player, tournament_id, group, position, key, root):
    record = [tournament_id, group, position, None]
    if player is not None:
        icon_stamp = None
        prefix = "/api/uploads/player_icons/"
        url = (player.icon_url or "").partition("?")[0]
        if url.startswith(prefix):
            path = (root / url.removeprefix(prefix)).resolve()
            if path.is_relative_to(root.resolve()):
                try:
                    stat = path.stat()
                    icon_stamp = (stat.st_size, stat.st_mtime_ns, stat.st_ino)
                except FileNotFoundError:
                    pass
        record[-1] = [player.id, player.seed_number, player.champion_slot, player.private_name, player.icon_url, icon_stamp]
    return hmac.new(key.encode(), json.dumps(record).encode(), sha256).hexdigest()


def target_payload(tournament, group, db, key, root):
    field, keys, current = current_players(tournament, group, db)
    return {
        "format": tournament.registration_scope,
        "targets": [
            {"position": position, "number": number,
             "player": {"id": player.id, "seed_number": player.seed_number,
                        "private_name": player.private_name, "icon_url": player.icon_url} if player else None,
             "expected": revision(player, tournament.id, group, position, key, root)}
            for position, number in keys.items() for player in [current[position]]
        ],
    }


def icon_name(player_id, encoded):
    return f"bulk_{player_id}_{sha256(encoded).hexdigest()[:32]}.webp"


def icon_url(tournament_id, filename):
    return f"/api/uploads/player_icons/tournament_{tournament_id}/{filename}"


def save_reviewed_roster(tournament, group, rows, icons, db, key, root, public_name):
    """Caller owns the tournament row lock. File paths are immutable by content."""
    if not server_icon_storage_enabled():
        icons = {}
    field, keys, players = current_players(tournament, group, db)
    target_dir = root / f"tournament_{tournament.id}"
    attempted_commit = False
    created = []
    staged = []
    with icon_mutation_lock(root):
        stale = [position for position, player in players.items()
                 if not hmac.compare_digest(rows[position].expected, revision(player, tournament.id, group, position, key, root))]
        if stale:
            # Exact desired state is safe after a lost response. A partial
            # match indicates a concurrent edit, so the whole request stops.
            replay = all(
                player is not None and player.private_name == rows[position].private_name
                and (position not in icons or (
                    player.icon_url == icon_url(tournament.id, icon_name(player.id, icons[position]))
                    and (target_dir / icon_name(player.id, icons[position])).is_file()
                ))
                for position, player in players.items()
            )
            if replay:
                return {"saved": 8, "player_ids": [players[position].id for position in sorted(players)]}
            raise HTTPException(409, "登録内容が変更されました。最新の枠を読み直して確認してください。")

        if icons and os.environ.get("PLAYER_ICON_WRITES_PAUSED") == "1":
            raise HTTPException(503, "指揮官アイコンのメンテナンス中です。")

        try:
            for position, number in keys.items():
                player = players[position]
                if player is None:
                    player = models.Player(tournament_id=tournament.id, name=public_name(field, number), **{field: number})
                    db.add(player)
                    players[position] = player
                player.private_name = rows[position].private_name
            db.flush()

            for position, encoded in icons.items():
                player = players[position]
                filename = icon_name(player.id, encoded)
                final = target_dir / filename
                target_dir.mkdir(parents=True, exist_ok=True)
                if final.is_file():
                    if final.read_bytes() != encoded:
                        raise OSError("Icon content does not match its path")
                else:
                    temporary = target_dir / f".bulk_{secrets.token_hex(12)}.tmp"
                    staged.append(temporary)
                    with temporary.open("xb") as output:
                        output.write(encoded)
                        output.flush()
                        os.fsync(output.fileno())
                    os.replace(temporary, final)
                    created.append(final)
                player.icon_url = icon_url(tournament.id, filename)

            if created and hasattr(os, "O_DIRECTORY"):
                descriptor = os.open(target_dir, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    os.fsync(descriptor)
                finally:
                    os.close(descriptor)

            ids = [players[position].id for position in sorted(players)]
            db.flush()
            attempted_commit = True
            db.commit()
        except Exception:
            db.rollback()
            # A lost commit acknowledgement may refer to files from a
            # successful transaction. The locked sweep handles unused files.
            if not attempted_commit:
                for path in created:
                    remove_file(path)
            raise
        finally:
            for path in staged:
                remove_file(path)
    return {"saved": 8, "player_ids": ids}


def remove_file(path):
    try:
        path.unlink(missing_ok=True)
    except OSError:
        # Retried by the sweeper. Never log private paths or image payloads.
        pass


def sweep_unused_icons(root: Path, db, max_age_hours=24):
    if not root.is_dir():
        return
    cutoff = time.time() - max_age_hours * 3600
    with icon_mutation_lock(root):
        referenced = {url.partition("?")[0] for (url,) in db.query(models.Player.icon_url)
                      .filter(models.Player.icon_url.like("%/bulk_%.webp")).all()}
        for folder in root.glob("tournament_*"):
            if folder.is_symlink() or not re.fullmatch(r"tournament_\d+", folder.name) or not folder.is_dir():
                continue
            tournament_id = int(folder.name.removeprefix("tournament_"))
            for path in folder.iterdir():
                if (ICON_NAME.fullmatch(path.name) or STAGED_NAME.fullmatch(path.name)) and not path.is_symlink():
                    try:
                        if path.is_file() and path.stat().st_mtime < cutoff and icon_url(tournament_id, path.name) not in referenced:
                            remove_file(path)
                    except FileNotFoundError:
                        pass
