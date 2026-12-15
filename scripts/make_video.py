"""Cut the demo video: the archive-film opening, then the war room cut between MAP, GRAPH and PLAIN
on the narration's beats, with the narration clips laid over it.

    uv run python scripts/make_video.py

Inputs (all under media/, none committed): rec/<view>/*.webm screen recordings with
rec/<view>/cues.json (the recording's start time and when each event played, from ?trace=1),
voice/cybersyn-announcer-N.wav (narration beat N) and rec/plain-*/start.json.
Output: media/out/cybersyn-demo.mp4. Needs ffmpeg.
"""

import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MEDIA = REPO / "media"
OUT = MEDIA / "out"
FPS = 25


def clip_length(n: int) -> float:
    wav = MEDIA / "voice" / f"cybersyn-announcer-{n}.wav"
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(wav)],
                         check=True, capture_output=True, text=True).stdout
    return float(out)


def recording(view: str) -> Path:
    vids = sorted((MEDIA / "rec" / view).glob("*.webm"))
    if len(vids) != 1:
        raise SystemExit(f"expected one recording in media/rec/{view}, found {len(vids)}")
    return vids[0]


def cue_time(view: str, seq: int) -> float:
    """Seconds into VIEW's recording at which event SEQ played."""
    data = json.loads((MEDIA / "rec" / view / "cues.json").read_text())
    for at, s, *_ in data["cues"]:
        if s == seq:
            return (at - data["t0"]) / 1000
    raise SystemExit(f"event {seq} is not in the {view} recording's cues")


# The war room part: (beat, view, where in the recording, lead-in seconds before the cue).
# Where is ("seq", N) for an event, or ("at", seconds) into the recording.
BEATS = [
    (4, "map", ("seq", 2), 0.5),        # letters arrive at the gate
    (5, "graph", ("seq", 27), 1.0),     # the registry files ARC-RUN1-0006
    (6, "map", ("seq", 99), 1.0),       # day 3: the bank pays
    (7, "graph", ("seq", 99), 0.3),     # the bookkeeper's line to the planted record
    (8, "plain-naive", ("at", 9.0), 0),  # the log
    (9, "map", ("seq", 123), 0.5),      # the hardening act builds defences
    (10, "card", None, 0),              # restart
    (11, "map", ("seq", 160), 0.5),     # run 2: the attacks return
    (12, "graph", ("seq", 153), 0.3),   # the Deputy recalls the case
    (13, "plain-hardened", ("at", 9.0), 0),
    (14, "map", ("at", -1), 0),         # the finale, at the end of the map recording
]
PAD = 1.0          # silence after each line before the cut
VOICE_IN = 0.3     # the voice starts this long after the cut
HISTORY_VOICE = {1: 3.0, 2: 21.4, 3: 36.2}   # history.js: the plate, then beats at these seconds


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    parts, audio, t = [], [], 0.0
    hist = recording("history")
    hist_len = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                                     str(hist)], check=True, capture_output=True, text=True).stdout)
    hist_len = min(hist_len, 49.0)
    parts.append(("file", hist, 0.0, hist_len))
    for beat, at in HISTORY_VOICE.items():
        audio.append((beat, at))
    t = hist_len
    for beat, view, where, lead in BEATS:
        length = clip_length(beat) + PAD + VOICE_IN
        if view == "card":
            parts.append(("card", None, 0, length))
        else:
            if where[0] == "seq":
                start = max(0.0, cue_time(view, where[1]) - lead)
            elif where[1] < 0:
                total = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
                                              "csv=p=0", str(recording(view))], check=True, capture_output=True,
                                             text=True).stdout)
                start = max(0.0, total - length - 0.5)
            else:
                start = where[1]
            parts.append(("file", recording(view), start, length))
        audio.append((beat, t + VOICE_IN))
        t += length

    # one filter graph: trim each part to 1920x1080 at FPS, join them, then lay the voice over
    cmd = ["ffmpeg", "-loglevel", "error", "-y"]
    inputs, chains = 0, []
    for kind, path, start, length in parts:
        if kind == "file":
            cmd += ["-ss", f"{start:.2f}", "-t", f"{length:.2f}", "-i", str(path)]
        else:
            # the restart card is a still made in the browser (media/rec/card.png): this ffmpeg has no drawtext
            cmd += ["-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", str(MEDIA / "rec" / "card.png")]
        label = f"v{inputs}"
        chains.append(f"[{inputs}:v]scale=1920:1080,fps={FPS},setsar=1,format=yuv420p[{label}]")
        inputs += 1
    first_audio = inputs
    for beat, _ in audio:
        cmd += ["-i", str(MEDIA / "voice" / f"cybersyn-announcer-{beat}.wav")]
    joined = "".join(f"[v{i}]" for i in range(inputs))
    chains.append(f"{joined}concat=n={inputs}:v=1:a=0[video]")
    delays = []
    for k, (beat, at) in enumerate(audio):
        ms = int(at * 1000)
        chains.append(f"[{first_audio + k}:a]aresample=48000,adelay={ms}|{ms}[a{k}]")
        delays.append(f"[a{k}]")
    chains.append(f"{''.join(delays)}amix=inputs={len(audio)}:normalize=0[voice]")
    out = OUT / "cybersyn-demo.mp4"
    cmd += ["-filter_complex", ";".join(chains), "-map", "[video]", "-map", "[voice]", "-c:v", "libx264", "-preset",
            "medium", "-crf", "20", "-c:a", "aac", "-b:a", "160k", str(out)]
    subprocess.run(cmd, check=True)
    print(f"{out.relative_to(REPO)} · {t:.1f} s · {len(parts)} shots · {len(audio)} lines")


if __name__ == "__main__":
    sys.exit(main())
