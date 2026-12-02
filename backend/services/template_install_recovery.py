"""Make new templates visible only once their database transaction commits."""

from dataclasses import dataclass
import os
from pathlib import Path

from sqlalchemy import select, text

import models
from services.template_management import PENDING_TEMPLATE_NAME, safe_template_path, template_sha256


@dataclass(frozen=True)
class TemplateInstall:
    destination: Path
    staged: Path


def sync_directory(path):
    if hasattr(os, "O_DIRECTORY"):
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def stage_template(db, destination, png, audit):
    """Caller holds the shared template lock through the commit and settlement."""
    db.flush()
    txid = db.scalar(text("SELECT txid_current()")) if db.get_bind().dialect.name == "postgresql" else 0
    staged = destination.with_name(f".{destination.name}.install-{txid}-{audit.id}.pending")
    created = False
    try:
        with staged.open("xb") as output:
            created = True
            output.write(png)
            output.flush()
            os.fsync(output.fileno())
        sync_directory(staged.parent)
    except Exception:
        if created:
            staged.unlink(missing_ok=True)
        raise
    return TemplateInstall(destination, staged)


def settle_template(install, *, committed):
    if not committed:
        install.staged.unlink(missing_ok=True)
    elif install.destination.exists() or install.destination.is_symlink():
        # Never overwrite a formal asset, even if an operator added it during downtime.
        if (install.destination.is_symlink() or
                template_sha256(install.destination) != template_sha256(install.staged)):
            raise OSError("Pending template conflicts with an existing asset")
        install.staged.unlink()
    else:
        os.replace(install.staged, install.destination)
    sync_directory(install.staged.parent)


def recover_pending_templates(root, engine, installs=None, *, rolled_back=False):
    """Leave unresolved or inconsistent files hidden. Caller holds the template lock."""
    if installs is None:
        installs = []
        for staged in root.glob(".*.install-*.pending"):
            match = PENDING_TEMPLATE_NAME.fullmatch(staged.name)
            if match and staged.is_file() and not staged.is_symlink():
                try:
                    destination = safe_template_path(root, match["filename"])
                except ValueError:
                    print("[template-install] pending destination requires review")
                    continue
                installs.append(TemplateInstall(destination, staged))

    for install in installs:
        match = PENDING_TEMPLATE_NAME.fullmatch(install.staged.name)
        if not match or not install.staged.is_file() or install.staged.is_symlink():
            continue
        try:
            with engine.connect() as connection:
                audit = models.CharacterTemplateAudit.__table__
                digest = connection.scalar(select(audit.c.sha256).where(
                    audit.c.id == int(match["audit"]),
                    audit.c.action.in_(("bulk_add", "registration_add")),
                    audit.c.target_filename == install.destination.name,
                    audit.c.success.is_(True),
                ))
                if digest is not None:
                    if template_sha256(install.staged) != digest:
                        print("[template-install] pending image digest requires review")
                        continue
                    committed = True
                elif int(match["txid"]):
                    tx_status = connection.scalar(text("SELECT txid_status(CAST(:txid AS BIGINT))"),
                                                  {"txid": int(match["txid"])})
                    if tx_status == "committed":
                        # Commit could have become visible after the audit SELECT.
                        continue
                    if tx_status != "aborted":
                        continue
                    committed = False
                elif rolled_back:
                    committed = False
                else:
                    continue
            settle_template(install, committed=committed)
        except Exception:
            print("[template-install] pending image retained for recovery")
