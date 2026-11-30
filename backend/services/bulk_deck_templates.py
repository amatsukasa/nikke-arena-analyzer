"""Memory-only crop previews and scope-bound receipts for accepted templates."""

import base64
import binascii
from hashlib import sha256
import hmac
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import time

import cv2
from fastapi import HTTPException
import numpy as np
from pydantic import BaseModel, ConfigDict, Field

from services.image_processor import crop_deck_slot, crop_deck_slots, is_empty_character_face
from services.template_matcher import get_templates, predict_character_match

CROP_TTL_SECONDS = 10 * 60
MAX_CROP_BYTES = 96 * 1024


class TemplateChoice(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    character_id: int = Field(gt=0, le=2_147_483_647)
    png: str = Field(max_length=MAX_CROP_BYTES * 4 // 3)
    receipt: str = Field(pattern=r"^[0-9]{1,12}\.[a-f0-9]{64}$")


def _signature(png, identity, expires, key):
    data = json.dumps(["bulk-deck-crop-v1", identity, expires, sha256(png).hexdigest()])
    return hmac.new(key.encode(), data.encode(), sha256).hexdigest()


def preview_crop(data, pre_cropped, round_number, position, identity, key):
    face = crop_deck_slot(data, pre_cropped, round_number, position)
    if is_empty_character_face(face):
        raise ValueError("Empty character slot")
    success, encoded = cv2.imencode(".png", face, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    if not success:
        raise ValueError("Could not encode crop")
    png = encoded.tobytes()
    expires = int(time.time()) + CROP_TTL_SECONDS
    prediction = predict_character_match(face, get_templates(), threshold=0.65)
    return {"png": base64.b64encode(png).decode(), "receipt": f"{expires}.{_signature(png, identity, expires, key)}",
            "predicted_id": prediction.character_id, "similarity": prediction.similarity}


def recheck_slots(data, pre_cropped, round_number, positions, character_id):
    faces = crop_deck_slots(data, pre_cropped, round_number, positions)
    templates = get_templates()
    # Compare with the full catalog so a similar character can still win.
    return [position for position, face in faces.items()
            if not is_empty_character_face(face) and predict_character_match(face, templates).character_id == character_id]


def verify_crop(choice, identity, key):
    try:
        png = base64.b64decode(choice.png, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "切り出し画像が不正です。") from None
    expires_text, signature = choice.receipt.split(".", 1)
    expires = int(expires_text)
    if expires < time.time() or not 0 < len(png) <= MAX_CROP_BYTES or not hmac.compare_digest(
        signature, _signature(png, identity, expires, key)
    ):
        raise HTTPException(422, "切り出しの有効期限または対象枠を確認し、元画像から再生成してください。")
    face = cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_COLOR)
    if face is None or face.shape[:2] != (160, 160) or is_empty_character_face(face):
        raise HTTPException(422, "切り出し画像のサイズを確認してください。")
    return face


def write_accepted_template(destination, face):
    success, encoded = cv2.imencode(".png", face, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    if not success:
        raise OSError("Could not encode template")
    staged = None
    try:
        with NamedTemporaryFile(dir=destination.parent, prefix=".bulk_template_", suffix=".tmp", delete=False) as file:
            staged = Path(file.name)
            file.write(encoded.tobytes())
            file.flush()
            os.fsync(file.fileno())
        os.replace(staged, destination)
    finally:
        if staged:
            staged.unlink(missing_ok=True)
