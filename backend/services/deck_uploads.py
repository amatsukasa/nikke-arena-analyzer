"""Bounded uploads shared by individual and bulk deck analysis."""

from contextlib import asynccontextmanager
from io import BytesIO
import re
from tempfile import NamedTemporaryFile
import warnings

from fastapi import HTTPException
from PIL import Image, UnidentifiedImageError
from starlette.formparsers import MultiPartException, MultiPartParser

MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_MULTIPART_BYTES = 5 * MAX_IMAGE_BYTES + 256 * 1024
IMAGE_TYPES = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}


class OversizeDeckUpload(MultiPartException):
    pass


async def bounded_stream(request, limit):
    declared = request.headers.get("content-length")
    if declared is not None and (not re.fullmatch(r"[0-9]{1,10}", declared) or int(declared) > limit):
        raise OversizeDeckUpload("画像またはリクエストが容量上限を超えています。")
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > limit:
            raise OversizeDeckUpload("画像またはリクエストが容量上限を超えています。")
        yield chunk


@asynccontextmanager
async def deck_form(request, max_files, max_fields):
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "multipart/form-data":
        raise HTTPException(422, "編成画像を指定してください。")
    try:
        form = await MultiPartParser(
            request.headers, bounded_stream(request, min(MAX_MULTIPART_BYTES, max_files * MAX_IMAGE_BYTES + 256 * 1024)),
            max_files=max_files, max_fields=max_fields, max_part_size=8192,
        ).parse()
    except OversizeDeckUpload as error:
        raise HTTPException(413, error.message) from None
    except MultiPartException:
        raise HTTPException(422, "編成画像の送信形式を確認してください。") from None
    try:
        yield form
    finally:
        await form.close()


def validate_image(file, mime):
    if mime not in IMAGE_TYPES:
        raise HTTPException(422, "PNG・JPEG・WebPの画像を指定してください。")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(file) as image:
                if max(image.size) > 6000 or image.width * image.height > 16_000_000:
                    raise HTTPException(413, "画像の解像度が上限を超えています。")
                if image.format != IMAGE_TYPES[mime] or getattr(image, "n_frames", 1) != 1:
                    raise HTTPException(422, "画像の形式を確認してください。")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(413, "画像の解像度が上限を超えています。") from None
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError):
        raise HTTPException(422, "画像を読み込めません。") from None


async def read_single_deck(request):
    mime = request.headers.get("content-type", "")
    if mime not in IMAGE_TYPES:
        raise HTTPException(422, "PNG・JPEG・WebPの画像を指定してください。")
    data = bytearray()
    try:
        async for chunk in bounded_stream(request, MAX_IMAGE_BYTES):
            data.extend(chunk)
    except OversizeDeckUpload as error:
        raise HTTPException(413, error.message) from None
    validate_image(BytesIO(data), mime)
    return data


async def stage_deck_images(form, paths, directory, max_files, *, image_field="images"):
    images = form.getlist(image_field)
    if not 1 <= len(images) <= max_files:
        raise HTTPException(422, "編成画像の枚数を確認してください。")
    for image in images:
        mime = getattr(image, "content_type", None)
        if mime not in IMAGE_TYPES:
            raise HTTPException(422, "PNG・JPEG・WebPの画像を指定してください。")
        total = 0
        with NamedTemporaryFile(dir=directory, prefix="deck_input_", suffix=".tmp", delete=False) as output:
            paths.append(output.name)
            while chunk := await image.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_IMAGE_BYTES:
                    raise HTTPException(413, "画像が20 MiBの上限を超えています。")
                output.write(chunk)
        with open(paths[-1], "rb") as source:
            validate_image(source, mime)
    return [
        str(value).strip().lower() in {"1", "true", "yes", "on"}
        for value in form.getlist("image_pre_cropped")
    ]
