Records narrated tutorial videos. The app no longer ships or shows videos: to bring them back, add a video block to src/lib/guide.ts and src/pages/Guide.tsx (see git history).

# Tutorial videos (Panduan)

Regenerates the narrated videos in `public/tutorial/` after a UI change.
The browser runs against an in-memory stand-in for Supabase (`emu.cjs`), so no real data is touched.

Needs: Playwright with Chromium and ffmpeg. Voice (`TUT_VOICE`):

- `supertonic` (used for the published videos): Supertonic 3, local, Indonesian voice F4, OpenRAIL-M licence (commercial use allowed).
  `pip install supertonic faster-whisper jiwer` in a venv; download `Supertone/supertonic-3` (config.json, onnx/, voice_styles/) to `TUT_MODEL`.
  Optional `TUT_ASR` = a faster-whisper model dir (e.g. `Systran/faster-whisper-small`): each sentence is made up to 4 times and the take
  the recogniser hears most accurately is kept (`out/audio/*.heard` shows what it heard).
- `google`: Google Cloud Text-to-Speech, key added by the environment's network secret (`X-Goog-Api-Key`).
- default: espeak-ng + MBROLA id1 (`apt-get install espeak-ng mbrola mbrola-id1`), robotic.

Finished takes are cached in `voice-cache/` (next to `out/`), so record once to make the speech, then record again for videos without pauses.

```bash
npx vite --port 5175 --strictPort            # in the project root, keep it running
TUT_VOICE=supertonic TUT_PY=venv/bin/python TUT_MODEL=supertonic-3 TUT_ASR=faster-whisper-small node tools/tutorial/run.cjs v1 v0 v2 v3 v4 v5 v6
for f in tools/tutorial/out/0*.mp4; do ffmpeg -y -i "$f" -c:v copy -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:a aac -b:a 96k -movflags +faststart "public/tutorial/$(basename "$f")"; done
```

Videos run in order (v1 creates the order that v2 to v5 continue). Each step's caption is also the narration;
`SAY` in `rec.cjs` holds how English words are pronounced. `out/` is scratch output, not committed.
