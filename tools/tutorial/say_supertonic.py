# Writes one narration clip with the Supertonic 3 Indonesian voice.
# usage: python say_supertonic.py <model_dir> <voice> <out.wav> <text> [whisper_dir]
# With a faster-whisper model dir, it makes up to 4 takes, transcribes each, and keeps the clearest one.
import sys, re, subprocess
from supertonic import TTS
model_dir, voice, out, text = sys.argv[1:5]
asr_dir = sys.argv[5] if len(sys.argv) > 5 else ''
tts = TTS(model_dir=model_dir, auto_download=False)
style = tts.get_voice_style(voice_name=voice)
take = lambda: tts.synthesize(text, voice_style=style, lang="id", total_steps=16, speed=1.0)[0]
if not asr_dir:
    tts.save_audio(take(), out); sys.exit()
import numpy as np, jiwer
from faster_whisper import WhisperModel
asr = WhisperModel(asr_dir, device="cpu", compute_type="int8")
# English words the recogniser spells its own way are not counted as errors
words = lambda s: re.sub(r"[^a-z ]", " ", s.lower().replace("lead", "lid").replace("lit", "lid")).split()
best = None
for i in range(4):
    wav = take(); tts.save_audio(wav, out + ".try.wav")
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', out + ".try.wav", '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], capture_output=True).stdout
    heard = " ".join(s.text for s in asr.transcribe(np.frombuffer(pcm, np.int16).astype(np.float32) / 32768, language="id", beam_size=5)[0])
    err = jiwer.wer(" ".join(words(text)), " ".join(words(heard)) or "x")
    if best is None or err < best[0]: best = (err, wav, heard)
    if err <= 0.05: break
tts.save_audio(best[1], out)
open(out[:-4] + ".heard", "w").write("%.2f %s" % (best[0], best[2].strip()))
