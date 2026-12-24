"""Job folder on S3, or a plain local folder for development. Same layout in both:

    job.json, <geometry file>            written by the web app
    status.json                          rewritten while the job runs
    checkpoint/mesh.tar, state.json      lets a spot replacement carry on
    results/...                          what the web app shows
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from urllib.parse import urlparse

CONTENT_TYPES = {".json": "application/json", ".csv": "text/csv", ".vtp": "application/octet-stream",
                 ".log": "text/plain; charset=utf-8", ".tar": "application/x-tar"}


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root

    def download(self, key: str, target: Path) -> bool:
        source = self.root / key
        if not source.is_file():
            return False
        shutil.copyfile(source, target)
        return True

    def upload(self, source: Path, key: str) -> None:
        target = self.root / key
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)


class S3Storage:
    def __init__(self, bucket: str, prefix: str):
        import boto3
        self.client = boto3.client("s3")
        self.bucket, self.prefix = bucket, prefix.strip("/")

    def download(self, key: str, target: Path) -> bool:
        from botocore.exceptions import ClientError
        try:
            self.client.download_file(self.bucket, f"{self.prefix}/{key}", str(target))
            return True
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey"):
                return False
            raise

    def upload(self, source: Path, key: str) -> None:
        extra = {"ContentType": CONTENT_TYPES.get(source.suffix, "application/octet-stream")}
        if key.startswith("checkpoint/"):
            extra["Tagging"] = "kopel=checkpoint"       # the bucket deletes these after 3 days
        self.client.upload_file(str(source), self.bucket, f"{self.prefix}/{key}", ExtraArgs=extra)


def open_storage(uri: str):
    parsed = urlparse(uri)
    if parsed.scheme == "s3":
        if not parsed.netloc or not parsed.path.strip("/"):
            raise ValueError("Job URI must look like s3://bucket/jobs/<id>")
        return S3Storage(parsed.netloc, parsed.path)
    return LocalStorage(Path(uri))


def put_json(storage, work: Path, key: str, value) -> None:
    path = work / key.replace("/", "_")
    path.write_text(json.dumps(value, indent=2))
    storage.upload(path, key)


def get_json(storage, work: Path, key: str):
    path = work / key.replace("/", "_")
    return json.loads(path.read_text()) if storage.download(key, path) else None
