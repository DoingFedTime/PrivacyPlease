"""Cuts the hype video from the takes of scenes/takes.py: the shots on the beat grid of the music, the cards, the sound.

Usage: RAW_DIR=RAW_DIR OVERLAY_RENDERER=... python3 media/build_promo.py RAW_DIR WORK_DIR MUSIC_FILE UNPACKED_PACKAGE_DIR
Environment: OVERLAY_RENDERER  the script that draws overlay.html to a PNG sequence (arguments: html --frames N --fps F --out DIR)
Reads media/cutlist.py (the shots, the cards and the sound events, all on the beat grid) and media/music.json (the track's tempo and which beats of
the track play under which beats of the video). Writes WORK_DIR/base.mp4 (the picture), overlay/ (the cards), audio.wav, master-4k.mp4, web-1080p.mp4,
poster.png and cuts.json. The numbers on the cards are computed here from the built package and from the takes' own facts; none is typed.
RAW_DIR in the environment names the folder of the takes (the cutlist reads the takes' network logs from it)."""
import importlib.util
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
RAW, WORK, MUSIC, PKG = [os.path.abspath(a) for a in sys.argv[1:5]]
RENDERER = os.environ["OVERLAY_RENDERER"]
FPS = 30
FULL = (0.0, 0.0, 1.0, 1.0)     # crops are fractions of the take's width and height, so a take may be filmed at any size
os.makedirs(WORK, exist_ok=True)

music = json.load(open(os.path.join(HERE, "music.json")))
BEAT = 60.0 / music["bpm"]
SEGMENTS = [[vb * BEAT, music["phase"] + tb * BEAT, nb * BEAT] for vb, tb, nb in music["segments"]]    # video s, track s, length s
sys.path.insert(0, os.path.join(HERE, "scenes"))
from session import hosts_of  # noqa: E402

spec = importlib.util.spec_from_file_location("cutlist", os.path.join(HERE, "cutlist.py"))
CL = importlib.util.module_from_spec(spec)
spec.loader.exec_module(CL)

TAKE_BEATS, OFFSET, SIZE = {}, {}, {}
for f in os.listdir(RAW):
    if f.endswith(".json") and not f.endswith(("-facts.json", "-netlog.json")):
        j = json.load(open(os.path.join(RAW, f)))
        TAKE_BEATS[f[:-5]] = {k: v for k, v in j["beats"]}
        OFFSET[f[:-5]] = j.get("offset", 0.0)
        probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", os.path.join(RAW, f[:-5] + ".mp4")],
                               capture_output=True, text=True).stdout.strip().split(",")
        SIZE[f[:-5]] = (int(probe[0]), int(probe[1]))
FACTS = {}
for f in os.listdir(RAW):
    if f.endswith("-facts.json"):
        FACTS[f[:-11]] = json.load(open(os.path.join(RAW, f)))


def src_time(s):
    if isinstance(s, (int, float)):
        return float(s)
    take, name, off = s
    return TAKE_BEATS[take][name] + off - OFFSET[take]


def shot_cmd(i, s, t_beat):
    nb = s["beats"]
    f0, f1 = round(t_beat * BEAT * FPS), round((t_beat + nb) * BEAT * FPS)
    n = f1 - f0
    speed = s.get("speed", 1.0)
    crop = tuple(s.get("crop", FULL))
    if not s.get("black"):
        sw, sh = SIZE[s["take"]]
        crop = (round(crop[0] * sw), round(crop[1] * sh), round(crop[2] * sw), round(crop[3] * sh))
    ss = src_time(s["src"]) if not s.get("black") else 0.0
    out = os.path.join(WORK, f"seg_{i:03d}.mp4")
    pad = ",pad=3840:2160:(ow-iw)/2:(oh-ih)/2:black" if s.get("pad") else ""
    fit = "scale=3840:2160:force_original_aspect_ratio=decrease:flags=lanczos" if s.get("pad") else "scale=3840:2160:flags=lanczos"
    hold = ",tpad=stop_mode=clone:stop_duration=12" if s.get("hold", True) else ""
    push = s.get("push", 0.0)
    dur = n / FPS
    if push:   # a slow push-in toward a point (fx, fy in 0..1 of the crop): the size grows by `push` over the shot, the crop window stays fixed
        fx, fy = s.get("focus", (0.5, 0.5))
        z = f"(1+{push}*t/{dur:.4f})"
        zoom = (f",scale=w='3840*{z}':h='2160*{z}':eval=frame:flags=bicubic,crop=3840:2160:'3840*{push}*t/{dur:.4f}*{fx}':'2160*{push}*t/{dur:.4f}*{fy}'")   # the window's offset is the growth so far times the focus
    else:
        zoom = ""
    vf = (f"setpts=(PTS-STARTPTS)/{speed},fps={FPS}{hold},crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]},"
          f"{fit}{pad}{zoom}")
    if s.get("fade"):
        vf += f",fade=t=out:st={dur - s['fade']:.3f}:d={s['fade']}"
    if s.get("black"):   # a shot of nothing: black frames on the beat
        cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=black:s=3840x2160:r={FPS}", "-frames:v", str(n), "-c:v", "libx264",
               "-preset", "fast", "-crf", "12", "-pix_fmt", "yuv420p", out]
    else:
        cmd = ["ffmpeg", "-v", "error", "-y", "-ss", f"{ss:.3f}", "-i", os.path.join(RAW, s["take"] + ".mp4"), "-vf", vf, "-frames:v", str(n), "-an",
               "-threads", "8", "-c:v", "libx264", "-preset", "fast", "-crf", "12", "-pix_fmt", "yuv420p", out]
    if os.path.exists(out) and os.path.getsize(out) > 1000 and os.path.exists(out + ".cmd") and open(out + ".cmd").read() == " ".join(cmd):
        cmd = None
    else:
        open(out + ".cmd", "w").write(" ".join(cmd))
    return out, cmd, {"i": i, "beat": t_beat, "t": f0 / FPS, "frames": n, "take": s.get("take"), "src": None if s.get("black") else ss,
                      "crop": crop, "speed": speed, "label": s.get("label", "")}


def sh(cmd, **kw):
    print("+", " ".join(str(c) for c in cmd)[:220], flush=True)
    return subprocess.run(cmd, check=True, **kw)


def main():
    segs, cuts, t_beat = [], [], 0.0
    for i, s in enumerate(CL.SHOTS):
        out, cmd, c = shot_cmd(i, s, t_beat)
        segs.append((out, cmd))
        cuts.append(c)
        t_beat += s["beats"]
    dur = round(t_beat * BEAT * FPS) / FPS

    def vt(take, name, off=0.0, after=0.0, label=None):
        """Where a moment of a take lands on the timeline (seconds, in the first shot at or after `after` that shows it; with `label`, in that shot), or None."""
        s_t = TAKE_BEATS[take][name] + off - OFFSET[take]
        for c in cuts:
            if c["take"] == take and c["t"] >= after and (label is None or c["label"] == label) and c["src"] - 1e-6 <= s_t <= c["src"] + c["frames"] / FPS * c["speed"]:
                return c["t"] + (s_t - c["src"]) / c["speed"]
        return None

    man = json.load(open(os.path.join(PKG, "manifest.json")))
    ctx = {"beat": BEAT, "dur": dur, "vt": vt, "manifest": man, "facts": FACTS, "pkg": PKG, "hosts": hosts_of(PKG)}
    cards, ev, numbers = CL.cards_and_events(ctx)
    for c in cards:   # every card is on screen long enough to read: 3 words a second and half a second more
        text = " ".join(p[0] for ln in c.get("lines", []) + c.get("facts", []) for p in ln)
        words = len([w for w in text.replace("-", " ").split() if any(ch.isalnum() for ch in w)])
        need = words / 3.0 + 0.5
        if c["kind"] in ("word", "full") and c["t1"] - c["t0"] < need - 1e-6:
            raise SystemExit(f"card {c['lines']} is up {c['t1'] - c['t0']:.2f}s, needs {need:.2f}s for {words} words")
    json.dump({"cuts": cuts, "duration": dur, "beats": t_beat, "cards": cards, "events": ev, "numbers": numbers, "beat_s": BEAT},
              open(os.path.join(WORK, "cuts.json"), "w"), indent=1)
    if "--only-spec" in sys.argv:
        print(json.dumps(numbers), dur)
        return
    if "--skip-picture" not in sys.argv:
        with ThreadPoolExecutor(3) as ex:
            list(ex.map(lambda sc: sc[1] and subprocess.run(sc[1], check=True), segs))
        lst = os.path.join(WORK, "concat.txt")
        with open(lst, "w") as f:
            for out, _ in segs:
                f.write(f"file '{out}'\n")
        sh(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", os.path.join(WORK, "base.mp4")])
    if "--picture-only" in sys.argv:
        return
    html = open(os.path.join(HERE, "overlay.html")).read()
    a, z = html.index("/*SPEC*/"), html.index("/*END*/")
    spec_html = os.path.join(WORK, "overlay.html")
    open(spec_html, "w").write(html[:a] + json.dumps({"cards": [{**c, "t0": c["t0"] * 1000, "t1": c["t1"] * 1000} for c in cards]}) + html[z + 7:])
    frames = round(dur * FPS)
    ov = os.path.join(WORK, "overlay")
    os.makedirs(ov, exist_ok=True)
    if "--skip-overlay" not in sys.argv:
        sh(["python3", RENDERER, spec_html, "--frames", str(frames), "--fps", str(FPS), "--out", ov, "--workers", "8"])
    ejson = os.path.join(WORK, "events.json")
    json.dump({"duration": dur, "segments": SEGMENTS, "music_fade_out": CL.FADE_OUT, "music_fade_in": getattr(CL, "FADE_IN", 0.0), "events": ev, "music_gain": CL.MUSIC_GAIN,
               "music_gain_ranges": CL.gain_ranges(ctx)}, open(ejson, "w"))
    wav = os.path.join(WORK, "audio.wav")
    sh(["python3", os.path.join(HERE, "promo_audio.py"), ejson, MUSIC, wav])
    m = subprocess.run(["ffmpeg", "-hide_banner", "-i", wav, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True).stderr
    j = json.loads(m[m.rindex("{"):m.rindex("}") + 1])
    af = ("loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=%s:measured_TP=%s:measured_LRA=%s:measured_thresh=%s:offset=%s:linear=true"
          % (j["input_i"], j["input_tp"], j["input_lra"], j["input_thresh"], j["target_offset"]))
    af += ",alimiter=limit=0.70:level=disabled:attack=3:release=60"   # the AAC encode overshoots a normalised peak: keep the true peak at or under -1 dBFS
    master = os.path.join(WORK, "master-4k.mp4")
    sh(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(WORK, "base.mp4"), "-framerate", str(FPS), "-i", os.path.join(ov, "%06d.png"), "-i", wav,
        "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto:shortest=1,eq=contrast=1.03:saturation=1.03,vignette=PI/9[v]",
        "-map", "[v]", "-map", "2:a", "-af", af, "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-profile:v", "high",
        "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-t", f"{dur:.3f}", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact", "-movflags", "+faststart", master])
    web = os.path.join(WORK, "web-1080p.mp4")
    sh(["ffmpeg", "-v", "error", "-y", "-i", master, "-vf", "scale=1920:-2:flags=lanczos", "-c:v", "libx264", "-preset", "slow", "-crf", "20",
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-c:a", "copy", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact",
        "-movflags", "+faststart", web])
    for f in (master, web):   # no encoder text in the file: the stream tags and the encoder's own settings note (an SEI unit) are taken out, picture and sound are copied as they are
        tmp = f + ".clean.mp4"
        sh(["ffmpeg", "-v", "error", "-y", "-i", f, "-c", "copy", "-bsf:v", "filter_units=remove_types=6", "-map_metadata", "-1", "-map_metadata:s:v", "-1",
            "-map_metadata:s:a", "-1", "-fflags", "+bitexact", "-movflags", "+faststart", tmp])
        os.replace(tmp, f)
    sh(["ffmpeg", "-v", "error", "-y", "-ss", f"{CL.POSTER_AT:.3f}", "-i", web, "-frames:v", "1", os.path.join(WORK, "poster.png")])
    print("done", dur)


if __name__ == "__main__":
    main()
