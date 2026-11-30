#!/usr/bin/env python3
"""Send static working files to the build's preview, without changing its review candidate."""
import argparse
import base64
import fcntl
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.request

EXTENSIONS = {'.html', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.mp4', '.webm', '.woff', '.woff2', '.glb', '.gltf'}
SKIP = {'node_modules', '.git', '.agent', 'self-check', 'evidence', '__pycache__', 'ref', 'reference-media', 'ads', 'wejscie', 'wynik'}

def files_at(root):
    files = []
    for folder, dirs, names in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not d.startswith('.') and not Path(folder, d).is_symlink())
        for name in sorted(names):
            file = Path(folder, name)
            if name.startswith('.') or name in {'package.json', 'package-lock.json', 'tsconfig.json'} or file.is_symlink() or file.suffix.lower() not in EXTENSIONS:
                continue
            info = file.stat()
            if info.st_size > 50_000_000:
                raise ValueError('Working file exceeds 50 MB: ' + str(file.relative_to(root)))
            files.append((file, info.st_size, info.st_mtime_ns))
    if len(files) > 1000 or sum(f[1] for f in files) > 120_000_000:
        raise ValueError('Working preview exceeds the bundle limit')
    return files

def request(url, body=None):
    data = json.dumps(body, separators=(',', ':')).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=90) as response:
        return json.load(response)

def save_notes(path, notes):
    # Operator notes for the running agent, outside the site directory (never uploaded with the preview).
    data = json.dumps({'operator_notes': notes}, ensure_ascii=False, indent=1)
    if path.exists() and path.read_text() == data:
        return
    temp = path.with_name(path.name + '.tmp')
    temp.write_text(data)
    os.replace(temp, path)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', required=True)
    parser.add_argument('--config', required=True)
    parser.add_argument('--watch', action='store_true')
    parser.add_argument('--parent-pid', type=int)
    args = parser.parse_args()
    root = Path(args.root).resolve()
    config = json.loads(Path(args.config).read_text())
    lock = open(args.config + '.lock', 'a+')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return
    lock.seek(0)
    lock.truncate()
    lock.write(str(os.getpid()))
    lock.flush()
    notes_file = Path(args.config).resolve().parent / 'operator-notes.json'
    previous = None
    # The monotonic clock may start near zero (Python on macOS), so the first state check must not depend on its value.
    last_state = None
    deadline = time.monotonic() + 43200
    while time.monotonic() < deadline:
        try:
            if args.parent_pid:
                try:
                    os.kill(args.parent_pid, 0)
                except ProcessLookupError:
                    return
            if last_state is None or time.monotonic() - last_state > 15:
                state = request(config['state_url'])
                if not state['open']:
                    return
                if state.get('operator_notes') is not None:
                    save_notes(notes_file, state['operator_notes'])
                last_state = time.monotonic()
            if root.is_dir():
                files = files_at(root)
                indexes = sorted((f for f, _, _ in files if f.name == 'index.html'), key=lambda f: (len(f.relative_to(root).parts), str(f)))
                if not indexes:
                    if not args.watch:
                        raise SystemExit(1)
                    time.sleep(3)
                    continue
                entry = indexes[0]
                signature = [(str(f.relative_to(root)), size, stamp) for f, size, stamp in files]
                if signature != previous:
                    bundle = {'version': 1, 'files': [{'path': str(f.relative_to(root)), 'base64': base64.b64encode(f.read_bytes()).decode()} for f, _, _ in files]}
                    # Some builders keep the page in src/ and assets beside it. Preserve those
                    # relative links without changing the files being edited by the agent.
                    if entry.parent != root:
                        html = entry.read_text()
                        base = '<base href="./' + str(entry.parent.relative_to(root)) + '/">'
                        html = re.sub(r'(<head\b[^>]*>)', lambda m: m[1] + base, html, count=1, flags=re.I) if re.search(r'<head\b', html, re.I) else base + html
                        bundle['files'].append({'path': 'index.html', 'base64': base64.b64encode(html.encode()).decode()})
                    # Do not send a mixture of files that were still being saved.
                    if signature == [(str(f.relative_to(root)), size, stamp) for f, size, stamp in files_at(root)]:
                        result = request(config['upload_url'], bundle)
                        previous = signature
                        print('Working preview updated: ' + result['hash'][:12], flush=True)
                        if not args.watch:
                            return
        except urllib.error.HTTPError as error:
            if error.code in (401, 403, 409):
                return
            print('Working preview upload will retry: HTTP ' + str(error.code), flush=True)
        except (OSError, ValueError, urllib.error.URLError) as error:
            print('Working preview will retry: ' + type(error).__name__, flush=True)
        if not args.watch:
            raise SystemExit(1)
        time.sleep(3)

if __name__ == '__main__':
    main()
