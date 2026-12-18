# 🎯 ThumbnailScore

**Free, open-source AI thumbnail analyzer for YouTube creators.** Drop a thumbnail, get an instant 0–100 score with a full breakdown, an estimated CTR range, a small-size readability simulator, and concrete tips to fix it — all in your browser. No sign-up, no uploads, no tracking.

![ThumbnailScore screenshot](docs/screenshot.png)
<!-- TODO: add screenshots — main analyzer, A/B compare, feed mockup -->

## Why

Your thumbnail is the single biggest lever on click-through rate, and most creators guess. ThumbnailScore replaces guessing with measurement — and gets smarter every time a creator reports a real result.

## Features

- **Instant score 0–100** with a transparent 5-factor breakdown:
  1. **Contrast & brightness** — luminance spread; flat, washed-out thumbnails lose in the feed.
  2. **Text load** — estimates text/detail density; ≤3 huge words win, clutter loses.
  3. **Face & emotion** — face-region detection; a big expressive face is the strongest known CTR driver.
  4. **Color pop** — saturation balance: vivid, not chaotic.
  5. **Small-size readability** — contrast survival when shrunk to 120px and 60px.
- **Estimated CTR range** from a transparent weighted model (see Methodology).
- **Small-size simulator + YouTube feed mockup** — see your thumbnail the way viewers actually see it, next to competitors.
- **A/B Compare** — score two versions side by side and pick the winner before publishing.
- **My Projects** — every scored thumbnail is saved in your browser with its score and history. Your workflow lives here.
- **Report Real CTR** — after your video runs, submit the real CTR from YouTube Studio. This is the flywheel (below).

## The data flywheel (why this gets better)

ThumbnailScore's moat is not secret code — it's **data + habit**:

1. Creators score thumbnails and save projects (workflow lock-in: their history, comparisons, and wins accumulate here).
2. Creators report real CTRs from YouTube Studio (features only — images never leave the browser).
3. Reports grow the open dataset (`data/sample-dataset.json`), which recalibrates the CTR model.
4. Sharper predictions attract more creators → more reports → sharper predictions.

Every reported row makes the next creator's estimate more accurate. That dataset — real thumbnail features paired with real CTRs — cannot be copied overnight; it can only be earned.

## Methodology

Model `heuristic-0.2` is a transparent weighted score:

```
score = 0.20·contrast + 0.20·text + 0.25·face + 0.15·color + 0.20·readability
raw CTR ≈ 1.2% + 8.5% · (score/100)
adjusted CTR = 1.8% + (raw − 1.8%) · shrink(stage)
  shrink: new channel 0.25 · growing 0.55 · established 1.0
  range spread: new ±45% · growing ±35% · established ±28%
```

The 0–100 score rates the thumbnail itself; the CTR estimate adjusts for channel stage, because the same thumbnail earns very different CTRs on a brand-new channel versus an established one. Each factor is computed from image statistics (luminance mean/std, saturation, edge density, skin-region ratio, small-size contrast retention) with documented curves in `app.js`. Face detection currently uses a skin-region heuristic (works offline, zero dependencies); a `face-api.js` upgrade path is planned. As real reports accumulate, weights and shrink factors will be refit against the dataset and the model version bumped — every saved project keeps the version it was scored with.

### Honest calibration example

Scored 2026-12-17 on the Epic Tales channel:

| Thumbnail | Score | v0.1 est. | v0.2 est. (new channel) | Real CTR | Impressions |
|---|---|---|---|---|---|
| Fox mascot "SMART BUT BROKE?" | **81** | 5.8–10.3% | **1.9–4.9%** | **0.9%** | 114 |
| Whiteboard-style "DOCTORS GO BROKE?" | **60** | 4.5–8.1% | **1.6–4.2%** | pending | — |

The fox thumbnail scored 81 (contrast 92, color 100, readability 94) yet earned 0.9% CTR on a brand-new channel with only 114 impressions — a reminder that CTR also depends on channel size, traffic source, and title pairing, which v0.1 did not model. **v0.2 fixes exactly this**: it shrinks CTR estimates toward a new-channel baseline and labels confidence, cutting the fox estimate from 5.8–10.3% to 1.9–4.9%. One real row taught the model that lesson — that is the flywheel working. We publish our misses, not just our wins.

## Run it

No build step. Clone and open `index.html`, or serve the folder:

```bash
git clone https://github.com/YOUR_USERNAME/thumbnailscore.git
cd thumbnailscore
python3 -m http.server 8000   # then open http://localhost:8000
```

Or deploy free with **GitHub Pages**: repo Settings → Pages → Deploy from branch `main`.

## Roadmap

- [ ] `face-api.js` emotion detection (shocked/happy/sad) with heuristic fallback
- [ ] OCR word counting (Tesseract.js) for exact text scoring
- [x] Channel-stage CTR calibration from first real rows (model v0.2)
- [ ] Regression-refit weights from the growing dataset (model v0.3)
- [ ] Title–thumbnail pairing score (does the text repeat the title?)
- [ ] Community template library (winning layouts contributed by creators)
- [ ] Optional hosted version with accounts + cloud project sync

## Contribute

The most valuable contribution is a **data row**: score a thumbnail, publish your video, then use *Report Real CTR* and add the downloaded JSON row to `data/` via pull request. Code contributions welcome too — vanilla JS, no build step, keep it that way.

## Privacy

Images are processed locally with the Canvas API and never uploaded. Saved projects live in your browser's localStorage. Dataset rows contain image *features* (numbers), never images.

## License

MIT — see [LICENSE](LICENSE). Free forever, including commercially.
