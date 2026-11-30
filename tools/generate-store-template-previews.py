"""Generate five-second silent previews; keep full reference recordings intact."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "backend/store-template-catalog.json"
MEDIA = ROOT / "reference-media"


def generate(job):
    item, prefix = job
    source = MEDIA / item[f"{prefix}video_file"]
    if sha256(source.read_bytes()).hexdigest() != item[f"{prefix}sha256"]:
        raise ValueError(f"Reference checksum mismatch: {source.name}")
    duration = float(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=nw=1:nk=1", str(source),
    ]))
    temporary = MEDIA / f"{item['id']}-{prefix}preview-5s.tmp.mp4"
    subprocess.run([
        "ffmpeg", "-v", "error", "-y", "-i", str(source), "-an",
        "-vf", f"fps={150 / duration},settb=1/30,setpts=N,"
        "scale='min(1280,iw)':-2,tpad=stop_mode=clone:stop_duration=5",
        "-t", "5", "-r", "30", "-c:v", "libx264", "-preset", "fast",
        "-crf", "23", "-pix_fmt", "yuv420p", "-threads", "2",
        "-movflags", "+faststart", str(temporary),
    ], check=True)
    digest = sha256(temporary.read_bytes()).hexdigest()
    name = f"{item['id']}-{prefix.replace('_', '-')}preview-5s-{digest[:12]}.mp4"
    temporary.replace(MEDIA / name)
    item[f"{prefix}preview_video_file"] = name
    item[f"{prefix}preview_sha256"] = digest
    item[f"{prefix}preview_duration_seconds"] = 5
    print(name, flush=True)


if __name__ == "__main__":
    catalog = json.loads(CATALOG.read_text())
    jobs = [(item, prefix) for item in catalog for prefix in ("", "mobile_")
            if f"{prefix}video_file" in item]
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(generate, jobs))
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n")
