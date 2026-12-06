# ytStudio

A local video-production workbench that turns a topic and optional source notes into an editable YouTube short or long-form video, from story plan to MP4 and publishing metadata.

![Offline ytStudio demonstration: enter a topic, edit the draft, run the pipeline and play the resulting video](docs/media/offline-studio.gif)

*17-second screen recording of the local mock workflow. The generated MP4 is 540 × 960 at 14.2 seconds.*

**Stack:** Node.js 24+ · native HTTP server · vanilla JavaScript/CSS · SQLite · Playwright/Chrome · FFmpeg · Python speech-model workers (optional) · D3/TopoJSON

## What It Does

ytStudio organizes the work of producing a video around a project, not just a single generation request. A creator selects a genre template, provides a topic and optionally supporting text, and gets a scene-by-scene plan and script. They can change the draft and individual assets before building a video with narration, timed captions, animated layouts and a thumbnail. The interface is currently in Korean.

## Why I Built It

Writing a script, creating imagery, recording narration, timing captions and assembling a video are different jobs. Repeating them for each episode means keeping the script and media in sync whenever a scene changes.

The design here puts those jobs in one persistent, editable pipeline. An LLM can propose creative decisions, but templates, validation, timing and rendering remain application-controlled. A creator can keep a promising plan, revise only the parts that need work, and export a file without being required to publish it.

## Key Features

- **Genre-driven production:** JSON templates define short and long-form scene roles, target durations, visual styles and chapter structures.
- **Editable story planning:** generate candidate angles, choose a direction, build a beat sheet, review the draft and rewrite selected scenes.
- **Scene-level editing:** revise narration, upload a picture or regenerate a scene's voice or visual. Script changes invalidate the previous voice timing and render.
- **Timed audiovisual composition:** local or configured speech synthesis, frame-aligned shot timing, caption overlays, generated effects and audio mixing.
- **Two rendering paths:** documentary layouts render local HTML compositions in Chrome; the alternative path assembles stills, motion clips and ASS subtitles with FFmpeg.
- **Review and packaging:** representative-frame review with bounded repair rounds, MP4 exports, contact sheets, title candidates, descriptions, tags and thumbnails. Review scores and model judgments are not proof of editorial or factual quality.
- **Optional integrations:** the code includes external image/video adapters, reference-video analysis and explicit YouTube OAuth/upload operations. These are not necessary for local export.

## Demo

The recording above shows the actual local application with a fictional honey-jar experiment. The input source is hand-written and fabricated, the planning provider returns mock responses, and narration is manually edited before rendering. A locally drawn jar illustration is uploaded into the first scene. The final player uses an MP4 produced by the normal pipeline; it is not an animated UI mockup.

The silent GIF joins two real Playwright browser recordings of the same project, cutting out waiting time. The MP4 uses macOS system speech, locally generated graphics and effects. The server and capture browser were restricted to loopback; external image/video providers were disabled. The generated script, overlay examples and mock scores are placeholders, not research findings. Frame QA is intentionally skipped for this demo.

## Architecture

```mermaid
flowchart TD
    UI["Browser: project editor and preview"] <-->|JSON API and media| HTTP["Node HTTP server"]
    HTTP --> DB[("SQLite: project state and JSON")]
    HTTP --> JOB["Pipeline: background jobs, stage status"]
    T["Genre templates"] --> JOB
    DB <--> JOB
    JOB --> PLAN["Plan → script → critique/rewrite"]
    PLAN <-->|structured JSON| LLM["Mock or configured LLM adapter"]
    PLAN --> VOICE["Voice → caption and shot timing"]
    VOICE --> VIS["Visuals → optional motion"]
    VIS --> RENDER["HTML/Chrome or FFmpeg composition"]
    RENDER --> QA["Frame QA and bounded repairs"]
    QA -->|repair and rerender| RENDER
    QA --> PACK["Packaging: titles, description, thumbnail"]
    RENDER --> FILES[("Project files: audio, images, MP4, contact sheet")]
    PACK --> FILES
    FILES --> HTTP
    HTTP -.->|explicit upload with OAuth| YT["YouTube API"]
```

## Technical Highlights

- [Pipeline orchestration](lib/pipeline.mjs) persists a project's status after each step, prevents duplicate in-process runs for the same project, and marks interrupted jobs for resume on restart.
- [Script generation](lib/script.mjs) combines template constraints with model-generated JSON and bounded review/rewrite rounds. [Voice timing](lib/voice.mjs) measures synthesized audio, splits captions and allocates integer frame counts around cue boundaries.
- [Documentary composition](lib/compose.mjs) builds HTML overlays and scene animations, captures frames with headless Chrome, and encodes clips with FFmpeg. [The alternate renderer](lib/render.mjs) uses FFmpeg filters and ASS subtitles.
- [Visual QA](lib/qa.mjs) samples representative frames, rejects missing or malformed decisions as unreviewed, and limits layout corrections to supported operations. [The pipeline](lib/pipeline.mjs) retains unresolved frame-review issues as an error rather than declaring the project complete.
- [Storage](lib/db.mjs) uses SQLite for project records with JSON scene data; project media lives under the configured data directory. [Provider adapters](providers/) separate model calls from composition and allow deterministic example outputs for testing.
- [Reference trials](lib/reference-trials.mjs) track tool-specific execution receipts, failures and repeatable request scopes. Live providers are guarded against execution in mock mode.

## Getting Started

The following is the macOS local preview path. It needs Node.js 24 or newer, Google Chrome, the Korean system voice **Yuna** and the FFmpeg binary installed by the npm dependency. The application uses system fonts; other operating systems or voice configurations have not been verified here.

Install from the lockfile (the FFmpeg package's binary installation may need network access):

```bash
npm ci --ignore-scripts
npm rebuild ffmpeg-static
./node_modules/ffmpeg-static/ffmpeg -version
```

Use FFmpeg 6 from the package for the current renderer; FFmpeg 9 removed the `filter_complex_script` option used by the audio mixer.

Start a disposable local preview with a fresh environment and loopback-only network permissions for the server:

```bash
demo=$(mktemp -d)
mkdir -p "$demo"/{home,tmp,data,music}
printf '%s\n' '(version 1)' '(allow default)' \
  '(deny network-outbound)' \
  '(allow network-outbound (remote ip "localhost:*"))' > "$demo/offline.sb"

sandbox-exec -f "$demo/offline.sb" env -i \
  HOME="$demo/home" TMPDIR="$demo/tmp/" PATH="$PATH" \
  YTS_DATA_DIR="$demo/data" YTS_CODEX_AUTH_PATH="$demo/home/no-auth.json" \
  YTS_LLM=mock YTS_IMAGE=none YTS_PHOTO_SOURCE=none YTS_TTS=say \
  YTS_QA_ROUNDS=0 YTS_RENDER_SCALE=0.5 YTS_MUSIC_DIR="$demo/music" \
  HOST=127.0.0.1 PORT=5310 npm start
```

Open `http://127.0.0.1:5310` in a fresh browser profile. Choose **정보 설명** (explainer), **숏폼 9:16** (short), enter a fictional topic and source, and select **기획·대본까지만** (plan and script). Edit the scene text, optionally upload your own illustration, then select **음성부터 다시** (resume from voice). Wait for rendering and packaging to finish before downloading the MP4.

Mock mode does not globally disable every network-capable route. Avoid topic discovery, reference analysis, external settings and YouTube controls in this preview. The sandbox is macOS-specific; do not expose an unauthenticated preview to other machines. If port 5310 is in use, select a free local port instead.

Run the automated suite with the same isolated environment and provider settings, replacing `npm start` with `npm test`. Tests run local fixture servers and use mock responses for external services. In the isolated macOS verification run, all **91 tests passed**, including short/long renders, scene invalidation, authentication and simulated provider/upload contracts.

## Project Status and License / Privacy

This is a personal development project, version 0.1.0. The local demonstration verifies the editable short-form workflow and real media rendering. The live AI adapters, reference providers, production hosting, account connections and YouTube upload are code-inspected only for this portfolio; neither live credentials nor paid APIs were used.

Starting with a configured public origin requires password authentication; the repository also contains optional settings and OAuth token storage. Review deployment and credential handling before using real accounts. The mock LLM is a shape-compatible example generator, not a fact-checker or a measure of video quality. No channel performance, publishing result or production reliability is claimed.

No repository license file is present; public visibility is not a license grant. Check the terms of external providers, speech models and media before reuse. The silent demonstration uses self-authored fictional text and art plus app-generated graphics (map data: [Natural Earth, public domain](https://www.naturalearthdata.com/about/terms-of-use/)); it includes no private runtime data, account details or third-party footage.
