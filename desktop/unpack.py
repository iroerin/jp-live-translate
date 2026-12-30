"""Extract only runtime components of an already pinned llama.cpp release."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import hashlib
import os
import shutil
import sys

def digest(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()

archive, destination, expected = sys.argv[1:]
base = Path(destination)
base.mkdir(parents=True, exist_ok=True)
with open(archive, 'rb') as source, TemporaryDirectory(dir=base) as work:
    if hashlib.file_digest(source,'sha256').hexdigest() != expected:
        raise ValueError("archive mismatch")
    with ZipFile(source) as pack:
        names = []
        for info in pack.infolist():
            name = Path(info.filename).name
            if not name or info.is_dir() or ':' in name:
                continue
            if not (name.lower().endswith('.dll') or name == 'llama-server.exe'
                    or name.lower().startswith(('license','notice','copying'))):
                continue
            if name in names or info.file_size > 1024**3:
                raise ValueError('unexpected member')
            names.append(name)
            with pack.open(info) as src, (Path(work)/name).open('xb') as target:
                shutil.copyfileobj(src, target, 1024*1024)
        for name in names:
            if (base/name).exists() and digest(base/name) != digest(Path(work)/name):
                raise ValueError('existing runtime differs')
        for name in sorted(names, key=lambda n:n.lower() in ('llama-server.exe','cublaslt64_12.dll')):
            if not (base/name).exists():
                os.link(Path(work)/name, base/name)
