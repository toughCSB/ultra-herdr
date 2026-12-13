"""Frozen, hash-checked inputs for an Ultra-herdr release."""
import base64
import binascii
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tempfile

import device


def artifact_path(root, manifest):
    version = manifest['version']
    if not isinstance(version, str) or not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version):
        raise RuntimeError('Invalid release version')
    return root / '.state' / 'releases' / version / (device.digest(device.encoded(manifest)) + '.json')


def validate_manifest(manifest):
    if not isinstance(manifest, dict) or set(manifest) != {'schema', 'version', 'inputs'} or manifest['schema'] != 1:
        raise RuntimeError('Invalid release manifest')
    artifact_path(Path('.'), manifest)
    hashes = manifest['inputs']
    if not isinstance(hashes, dict) or not hashes:
        raise RuntimeError('Invalid release inputs')
    for name, digest in hashes.items():
        if not isinstance(name, str):
            raise RuntimeError('Invalid release input path or hash')
        p = PurePosixPath(name)
        if (not p.parts or p.is_absolute() or '..' in p.parts
                or '\\' in name or str(p) != name or
                not (name in ('VERSION', 'devices.json') or p.parts[0] in ('src', 'profiles', 'tools'))
                or not isinstance(digest, str) or len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest)):
            raise RuntimeError('Invalid release input path or hash')
    if not {'VERSION', 'devices.json'} <= hashes.keys():
        raise RuntimeError('Release inputs omit VERSION or devices.json')


def validate_files(manifest, files):
    if not isinstance(files, dict) or set(files) != set(manifest['inputs']):
        raise RuntimeError('Release artifact inputs differ from manifest')
    raw = {}
    for name, content in files.items():
        try:
            value = base64.b64decode(content, validate=True)
        except (TypeError, ValueError, binascii.Error) as error:
            raise RuntimeError('Invalid release artifact encoding: ' + name) from error
        if device.digest(value) != manifest['inputs'][name]:
            raise RuntimeError('Release artifact hash mismatch: ' + name)
        raw[name] = value
    if raw['VERSION'].decode().strip() != manifest['version']:
        raise RuntimeError('Release artifact VERSION mismatch')
    return raw


def capture(root, manifest):
    validate_manifest(manifest)
    files = {}
    for name in manifest['inputs']:
        source = root / name
        if not source.resolve().is_relative_to(root.resolve()):
            raise RuntimeError('Release input escapes source root: ' + name)
        files[name] = base64.b64encode(source.read_bytes()).decode()
    validate_files(manifest, files)
    path = artifact_path(root, manifest)
    path.parent.mkdir(parents=True, exist_ok=True)
    safe_path(root, path)
    content = device.encoded({'schema': 1, 'manifest': manifest, 'files': files}) + b'\n'
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.capture-', delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temporary, path)
    except FileExistsError:
        if path.read_bytes() != content:
            raise RuntimeError('Existing release artifact differs: ' + str(path))
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return path


def safe_path(root, path):
    for candidate in (root / '.state', root / '.state/releases', path.parent, path):
        if candidate.is_symlink():
            raise RuntimeError('Release artifact symlink refused: ' + str(candidate))


def load(root, manifest):
    validate_manifest(manifest)
    path = artifact_path(root, manifest)
    safe_path(root, path)
    if path.exists():
        artifact = json.loads(path.read_text())
        if set(artifact) != {'schema', 'manifest', 'files'} or artifact['schema'] != 1 or artifact['manifest'] != manifest:
            raise RuntimeError('Release artifact manifest mismatch')
        return validate_files(manifest, artifact['files'])
    if path.parent.exists() and any(path.parent.iterdir()):
        raise RuntimeError('Release artifact for version has a different manifest')
    # A later commit may contain unsealed edits. Only a release.json history
    # commit whose entire input tree matches the manifest is eligible.
    history = subprocess.run(['git', '-C', str(root), 'log', '--format=%H', '--', 'release.json'], capture_output=True, text=True)
    if history.returncode:
        raise RuntimeError('Committed release history unavailable')
    def committed(commit, name):
        result = subprocess.run(['git', '-C', str(root), 'show', commit + ':' + name], capture_output=True)
        if result.returncode:
            raise RuntimeError('Committed release input unavailable: ' + name)
        return result.stdout
    for commit in history.stdout.splitlines():
        if not re.fullmatch(r'[0-9a-f]{40,64}', commit):
            continue
        try:
            if json.loads(committed(commit, 'release.json')) != manifest:
                continue
            files = {name: base64.b64encode(committed(commit, name)).decode() for name in manifest['inputs']}
            return validate_files(manifest, files)
        except (RuntimeError, ValueError):
            continue
    raise RuntimeError('No committed sealed snapshot matches release.json')
