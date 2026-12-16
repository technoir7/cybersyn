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
# The opening: the archive photos whole at full height, no text, under narration lines 1-3.
# (still, start, end) in seconds; stills are web/archive/*.jpg or cards in media/rec/.
ARCHIVE = REPO / "web" / "archive"
HISTORY_SHOTS = [
    (MEDIA / "rec" / "plate.png", 0.0, 2.4),
    (ARCHIVE / "telex-bank.jpg", 2.4, 7.2),
    (ARCHIVE / "teletype.jpg", 7.2, 12.0),
    (ARCHIVE / "computer-room.jpg", 12.0, 17.3),
    (ARCHIVE / "keypunch.jpg", 17.3, 21.6),
    (ARCHIVE / "document-room.jpg", 21.6, 25.0),
    (MEDIA / "rec" / "coup.png", 25.0, 30.7),
    (ARCHIVE / "exchange-board.jpg", 30.7, 39.8),
]
HISTORY_TEMPO = 1.1   # the owner asked for a tighter opening: these three lines play 10% faster
# (beat, when, seconds cut from the line's start): line 3's first sentence is cut at the owner's request
HISTORY_VOICE = [(1, 0.8, 0.0), (2, 17.3, 0.0), (3, 30.8, 2.1)]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    parts, audio = [], []
    for still, start, end in HISTORY_SHOTS:
        parts.append(("still", still, 0.0, end - start))
    for beat, at, cut in HISTORY_VOICE:
        audio.append((beat, at, cut, HISTORY_TEMPO))
    t = HISTORY_SHOTS[-1][2]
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
        audio.append((beat, t + VOICE_IN, 0.0, 1.0))
        t += length

    # one filter graph: trim each part to 1920x1080 at FPS, join them, then lay the voice over
    cmd = ["ffmpeg", "-loglevel", "error", "-y"]
    inputs, chains = 0, []
    for kind, path, start, length in parts:
        if kind == "file":
            cmd += ["-ss", f"{start:.2f}", "-t", f"{length:.2f}", "-i", str(path)]
        else:
            # cards are stills made in the browser (media/rec/*.png): this ffmpeg has no drawtext
            still = path if kind == "still" else MEDIA / "rec" / "card.png"
            cmd += ["-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", str(still)]
        label = f"v{inputs}"
        if kind == "still":
            # whole photo at full height on black, a slow push-in and film grain
            frames = int(length * FPS)
            chains.append(f"[{inputs}:v]scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1,"
                          f"zoompan=z='1+0.04*on/{frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1920x1080:fps={FPS},"
                          f"noise=alls=10:allf=t,format=yuv420p[{label}]")
        else:
            chains.append(f"[{inputs}:v]scale=1920:1080,fps={FPS},setsar=1,format=yuv420p[{label}]")
        inputs += 1
    joined = "".join(f"[v{i}]" for i in range(inputs))
    chains.append(f"{joined}concat=n={inputs}:v=1:a=0[video]")
    picture = OUT / "picture.mp4"
    cmd += ["-filter_complex", ";".join(chains), "-map", "[video]", "-c:v", "libx264", "-preset", "medium",
            "-crf", "20", str(picture)]
    subprocess.run(cmd, check=True)

    # the voice is mixed on its own: mixing it in the same graph as the stills broke the audio timestamps
    acmd, achains = ["ffmpeg", "-loglevel", "error", "-y"], []
    for k, (beat, at, cut, tempo) in enumerate(audio):
        acmd += ["-i", str(MEDIA / "voice" / f"cybersyn-announcer-{beat}.wav")]
        ms = int(at * 1000)
        shape = (f"atrim=start={cut}," if cut else "") + (f"atempo={tempo}," if tempo != 1.0 else "")
        achains.append(f"[{k}:a]aresample=48000,{shape}asetpts=N/SR/TB,adelay={ms}|{ms}[a{k}]")
    achains.append(f"{''.join(f'[a{k}]' for k in range(len(audio)))}amix=inputs={len(audio)}:normalize=0[voice]")
    voice = OUT / "voice.wav"
    subprocess.run(acmd + ["-filter_complex", ";".join(achains), "-map", "[voice]", str(voice)], check=True)

    out = OUT / "cybersyn-demo.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(picture), "-i", str(voice), "-map", "0:v",
                    "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", str(out)], check=True)
    print(f"{out.relative_to(REPO)} · {t:.1f} s · {len(parts)} shots · {len(audio)} lines")


if __name__ == "__main__":
    sys.exit(main())
