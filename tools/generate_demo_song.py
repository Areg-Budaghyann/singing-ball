#!/usr/bin/env python3
"""
Синтезирует демо-песню «Twinkle, Twinkle, Little Star» (мелодия и стихи — общественное достояние):
  public/songs/twinkle/minus.mp3 — аккомпанемент (бас, аккорды, шейкер)
  public/songs/twinkle/plus.mp3  — тот же аккомпанемент + ведущая мелодия вместо вокала

Нужны numpy и ffmpeg. Без ffmpeg сохраняются .wav — тогда поправьте имена файлов в song.json.
Тайминг совпадает с lyrics.lrc: 96 BPM, вступление 2 такта, строка = 2 такта = 5 секунд.
"""
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np

SR = 22050
BPM = 96
BEAT = 60 / BPM
OUT = Path(__file__).resolve().parent.parent / "public" / "songs" / "twinkle"

# мелодия строк: 6 четвертей + половинная
MELODY = {
    "A": [60, 60, 67, 67, 69, 69, 67],
    "B": [65, 65, 64, 64, 62, 62, 60],
    "C": [67, 67, 65, 65, 64, 64, 62],
}
# аккорды по полтакта (2 доли) на строку
CHORDS = {"A": ["C", "C", "F", "C"], "B": ["F", "C", "G", "C"], "C": ["C", "F", "C", "G"]}
VOICING = {"C": [60, 64, 67], "F": [60, 65, 69], "G": [59, 62, 67]}
BASS = {"C": 36, "F": 41, "G": 43}
VERSE = ["A", "B", "C", "C", "A", "B"]

# структура в долях: вступление 8, куплет 48, проигрыш 8, куплет 48, кода 8
INTRO = ["C", "C", "G", "G"]
BREAK = ["F", "C", "G", "G"]
CODA = ["C", "C", "C", "C"]


def hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def env(n: int, attack: float, decay: float) -> np.ndarray:
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-t / decay)


def add(buf: np.ndarray, start: float, sig: np.ndarray, gain: float) -> None:
    i = int(start * SR)
    j = min(len(buf), i + len(sig))
    if i < len(buf):
        buf[i:j] += sig[: j - i] * gain


def keys(freq: float, dur: float) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = sum(a * np.sin(2 * np.pi * freq * k * t) for k, a in [(1, 1.0), (2, 0.35), (3, 0.12), (4, 0.06)])
    return s * env(n, 0.005, 0.45)


def bass(freq: float, dur: float) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(4 * np.pi * freq * t)
    return s * env(n, 0.008, 0.6)


def shaker(dur: float, rng: np.random.Generator) -> np.ndarray:
    n = int(dur * SR)
    noise = rng.standard_normal(n)
    noise = np.diff(noise, prepend=0)  # грубый ФВЧ
    return noise * env(n, 0.002, 0.03)


def kick(dur: float = 0.25) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 50 + 70 * np.exp(-t / 0.04)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.002, 0.12)


def voice(freq: float, dur: float) -> np.ndarray:
    """Ведущая мелодия «под голос»: гармоники, вибрато, мягкая атака."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.005 * np.sin(2 * np.pi * 5.5 * t) * np.clip((t - 0.12) / 0.2, 0, 1)
    phase = 2 * np.pi * np.cumsum(freq * vib) / SR
    s = sum(a * np.sin(k * phase) for k, a in [(1, 1.0), (2, 0.5), (3, 0.32), (4, 0.18), (5, 0.1)])
    a = np.clip(t / 0.04, 0, 1)
    r = np.clip((dur - t) / 0.09, 0, 1)
    return s * a * r


def render_chords(buf: np.ndarray, start_beat: float, chords: list[str], rng: np.random.Generator) -> None:
    for half, ch in enumerate(chords):
        b0 = start_beat + half * 2
        for beat in range(2):
            t = (b0 + beat) * BEAT
            for m in VOICING[ch]:
                add(buf, t, keys(hz(m), BEAT * 1.6), 0.09)
            add(buf, t + BEAT / 2, shaker(0.08, rng), 0.05)
        add(buf, b0 * BEAT, bass(hz(BASS[ch]), BEAT * 1.9), 0.32)
        if half % 2 == 0:
            add(buf, b0 * BEAT, kick(), 0.35)


def main() -> None:
    rng = np.random.default_rng(1806)
    total_beats = 8 + 48 + 8 + 48 + 8
    length = total_beats * BEAT + 2
    music = np.zeros(int(length * SR))
    lead = np.zeros_like(music)

    beat = 0
    render_chords(music, beat, INTRO, rng)
    beat += 8
    for verse in range(2):
        for line in VERSE:
            render_chords(music, beat, CHORDS[line], rng)
            for k, m in enumerate(MELODY[line]):
                dur = 2 if k == 6 else 1
                add(lead, (beat + k) * BEAT, voice(hz(m), dur * BEAT * 0.94), 0.22)
            beat += 8
        render_chords(music, beat, BREAK if verse == 0 else CODA, rng)
        beat += 8

    plus = music + lead
    peak = max(np.max(np.abs(plus)), 1e-6)
    gain = 0.89 / peak  # одинаковое усиление: минус и плюс звучат на одной громкости
    OUT.mkdir(parents=True, exist_ok=True)
    have_ffmpeg = shutil.which("ffmpeg") is not None

    for name, sig in [("minus", music * gain), ("plus", plus * gain)]:
        wav = OUT / f"{name}.wav"
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes((np.clip(sig, -1, 1) * 32767).astype("<i2").tobytes())
        if have_ffmpeg:
            mp3 = OUT / f"{name}.mp3"
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-b:a", "96k", str(mp3)],
                check=True,
            )
            wav.unlink()
            print("готово:", mp3)
        else:
            print("готово:", wav, "(ffmpeg не найден — поправьте song.json на .wav)")


if __name__ == "__main__":
    main()
