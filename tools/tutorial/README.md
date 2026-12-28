# Tutorial videos (Panduan)

Regenerates the narrated videos in `public/tutorial/` after a UI change.
The browser runs against an in-memory stand-in for Supabase (`emu.cjs`), so no real data is touched.

Needs: Playwright with Chromium, ffmpeg, `espeak-ng` + `mbrola-id1` (Indonesian voice: `apt-get install espeak-ng mbrola mbrola-id1`).

```bash
npx vite --port 5175 --strictPort            # in the project root, keep it running
node tools/tutorial/run.cjs v1 v0 v2 v3 v4 v5 v6
for f in tools/tutorial/out/0*.mp4; do ffmpeg -y -i "$f" -c:v copy -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:a aac -b:a 96k -movflags +faststart "public/tutorial/$(basename "$f")"; done
```

Videos run in order (v1 creates the order that v2 to v5 continue). Each step's caption is also the narration;
`SAY` in `rec.cjs` holds how English words are pronounced. `out/` is scratch output, not committed.
