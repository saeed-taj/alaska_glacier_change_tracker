"""DagsHub bucket access (S3 API via boto3) + the local package folder.

Rules this file enforces:
  * a package is "ready" only when ALL four files exist, and meta.json is uploaded LAST;
  * only a real 404 means "not in the bucket" - auth/network errors are raised, never swallowed;
  * downloads go to a temp folder and are renamed into place, so a half-download never looks ready;
  * uploads run on ONE background thread and never block a request or the inference worker.
"""
import json
import logging
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Optional

from botocore.exceptions import ClientError

from . import config

log = logging.getLogger("storage")

FILES = ("outline.geojson", "confidence.tif", "elevation.tif", "meta.json", "ortho.jpg")   # ortho new added for better and clear visual
SYNCED = ".synced"                                                             # marker: bucket has this package
_NOT_FOUND = {"404", "NoSuchKey", "NotFound"}

_client = None
_client_lock = threading.Lock()
_upload_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="upload")
_uploading: set = set()
_uploading_lock = threading.Lock()


def _s3():
    """Created lazily so the API starts (and tests run) without DagsHub credentials."""
    global _client
    with _client_lock:
        if _client is None:
            from dagshub.repo_bucket import get_repo_bucket_client
            _client = get_repo_bucket_client(config.DAGSHUB_REPO)
        return _client


def _key(glacier: str, year: int, name: str = "") -> str:
    return f"packages/{glacier}/{year}/{name}"


# ---- local ----------------------------------------------------------------------
def local_dir(glacier: str, year: int) -> Path:
    return config.PACKAGES_DIR / glacier / str(year)


def local_ready(glacier: str, year: int) -> bool:
    d = local_dir(glacier, year)
    return all((d / f).exists() for f in FILES)


# ---- remote reads -----------------------------------------------------------------
def remote_has(glacier: str, year: int) -> bool:
    try:
        _s3().head_object(Bucket=config.BUCKET, Key=_key(glacier, year, "meta.json"))
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code", "") in _NOT_FOUND:
            return False
        raise


def remote_years(glacier: str) -> set:
    years = set()
    pages = _s3().get_paginator("list_objects_v2").paginate(Bucket=config.BUCKET, Prefix=f"packages/{glacier}/")
    for page in pages:
        for obj in page.get("Contents", []):
            parts = obj["Key"].split("/")                  # packages / glacier / year / file
            if len(parts) == 4 and parts[3] == "meta.json" and parts[2].isdigit():
                years.add(int(parts[2]))
    return years


def read_remote_meta(glacier: str, year: int) -> dict:
    obj = _s3().get_object(Bucket=config.BUCKET, Key=_key(glacier, year, "meta.json"))
    return json.loads(obj["Body"].read())


def download_package(glacier: str, year: int) -> None:
    final = local_dir(glacier, year)
    tmp = final.with_name(f".tmp_{year}")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    for name in FILES:
        _s3().download_file(Bucket=config.BUCKET, Key=_key(glacier, year, name), Filename=str(tmp / name))
    (tmp / SYNCED).touch()
    shutil.rmtree(final, ignore_errors=True)
    tmp.rename(final)                                      # atomic on the same filesystem


# ---- remote writes (background) -----------------------------------------------------
def _upload_now(glacier: str, year: int) -> None:
    d = local_dir(glacier, year)
    for name in FILES:                                     # order matters: meta.json goes last
        _s3().upload_file(Filename=str(d / name), Bucket=config.BUCKET, Key=_key(glacier, year, name))
    (d / SYNCED).touch()


def upload_async(glacier: str, year: int, on_synced: Optional[Callable[[], None]] = None) -> None:
    key = (glacier, year)
    with _uploading_lock:
        if key in _uploading:
            return
        _uploading.add(key)

    def task():
        try:
            _upload_now(glacier, year)
            log.info("uploaded %s %s", glacier, year)
            if on_synced:
                on_synced()
        except Exception:
            # Stays without a .synced marker; sweep_unsynced() retries on the next server start.
            log.exception("upload failed for %s %s", glacier, year)
        finally:
            with _uploading_lock:
                _uploading.discard(key)

    _upload_pool.submit(task)


def sweep_unsynced(on_synced: Optional[Callable[[str, int], None]] = None) -> None:
    """On startup: push every local package that never made it to the bucket."""
    if not config.PACKAGES_DIR.exists():
        return
    for gdir in config.PACKAGES_DIR.iterdir():
        if not gdir.is_dir() or gdir.name.startswith("."):
            continue
        for ydir in gdir.iterdir():
            if ydir.name.isdigit() and local_ready(gdir.name, int(ydir.name)) and not (ydir / SYNCED).exists():
                g, y = gdir.name, int(ydir.name)
                upload_async(g, y, on_synced=(lambda g=g, y=y: on_synced(g, y)) if on_synced else None)
