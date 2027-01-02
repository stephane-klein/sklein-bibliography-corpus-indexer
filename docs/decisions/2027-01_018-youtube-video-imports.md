---
status: accepted
date: 2027-01-02
decision-makers: Stéphane Klein
ai-assistants: Claude Opus 5.6 (OpenRouter)
---

# ADR 018 — Import YouTube videos through the import pipeline

## Context and Problem Statement

The corpus has about 1,000 YouTube transcripts. Each one needed two commands on a
developer machine: `youtube-to-markdown`, then the import command of this project.

How can an administrator add one video from the web interface?

## Decision Drivers

- The administrator gives only the URL of the video.
- The text stays the words of the speakers, with the time of each paragraph.
- The authors are correct, because the search filters use them.
- The queue, the cache, the costs and the pages of the imports are used again.

## Considered Options

- **A. Port the conversion code** — the import stages contain the code for the videos.
- **B. Run the `youtube-to-markdown` command in the worker** — the image contains the
  npm package, and a stage starts it.
- **C. Publish a shared library** — the command and this project use the same package.

## Decision Outcome

Chosen option: **A. Port the conversion code**, because the pipeline already has a model
client, a cache, a budget and a progress display. The command has its own versions of
them.

### A video is an import without a file

`imports.source_url` holds the URL, and the file columns are `NULL`. A `CHECK` accepts a
file or a URL, never both. The id of the video identifies the import, so the same video
is refused the second time. New subtitles for the same video need a rerun.

### yt-dlp reads YouTube

The container image contains one version of `yt-dlp` with its checksum. It runs with
Node.js, because `yt-dlp` no longer recommends a run without JavaScript. One run needs
about 350 MB of memory, so each worker process reads one video at a time.

### The model proposes the authors, the code decides to ask

YouTube gives only the name of the channel. The model proposes the authors from the
title, the description, the channel and the start of the text. The import waits for the
administrator when a name is new in the corpus or when nobody is proposed.

### A model names the speakers, with a warning

The subtitles do not tell who speaks. In a dialogue, the model deduces it from the text. It
gives only the sentences where the speaker changes, so it cannot change a word. It can use
only the names of the confirmed authors. Another voice is "Intervenant non identifié".

A name can still be wrong, mostly in short replies. So the document page and the MCP answers
always show a warning. An administrator can also create an import without names.

`imports.speaker_attribution` stores the choice: `text` or `none`. A later version can add
`audio`, where a program recognizes the voices.

### One model for all the imports

The videos use the model of the other imports, `tencent/hy4-flash` in production. Six
published videos were converted again with it. It kept 97.9 % to 100 % of the words, for
less than $0.004 per video. It leaves more spelling errors of the subtitles than the
published versions, mostly in names: "média part" for "Mediapart".

Three other settings were tried on two of these videos:

- A stronger instruction corrected names, but it removed spoken words from one video.
- A low reasoning effort used all the output tokens before the end of the answer.
- `deepseek/deepseek-v4.1-flash` corrected more words for about the same price.

We keep one model, because a second setting is one more thing to maintain. The errors stay
in the text and in the search.

### Strengths and weaknesses of the chosen option

- Good, because a video uses the same pages, actions and costs as a book.
- Good, because a rerun does not call YouTube again while the cache exists.
- Bad, because the conversion code exists in two projects.
- Bad, because misheard names stay in the text.
- Bad, because some sentences can have the name of the wrong speaker.
- Bad, because `yt-dlp` needs regular updates.
- Bad, because YouTube can refuse the IP address of a server.

## Pros and Cons of the Other Options

### B. Run the `youtube-to-markdown` command in the worker

- Good, because no code is copied.
- Bad, because its costs, its cache and its errors stay outside the pipeline.

### C. Publish a shared library

- Good, because one version of the code exists.
- Bad, because each change needs a release before this project can use it.

## More Information

Possible next steps, not decided:

- Let ordinary users submit a video.
- Start an import from MCP.
- Import a channel or a playlist.
- Recognize the voices in the audio, as an option.
- [ADR 010](./2026-12_010-video-timecodes.md) describes the timecodes.
- [ADR 013](./2026-12_013-import-pipeline.md) describes the pipeline.
