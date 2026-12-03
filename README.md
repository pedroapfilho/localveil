<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/localveil-logo-dark.svg">
    <img alt="localveil" src="./assets/localveil-logo-light.svg" width="320">
  </picture>
  <br />
  <br />
</div>

localveil blacks out personal data in your files without uploading them. Choose files or a whole folder, or drop in text, a PDF, or a photo of a document, and a named-entity model finds the names, emails, phone numbers, addresses, dates, account numbers and secrets, then paints over them. The model runs in a Web Worker on your own machine, the files never leave the tab, and the result comes back as a ZIP.

There is no account and no server. Once the model is cached, the page works offline. The same pipeline runs in a terminal through the CLI.

**At a glance**

- **What it is:** an app that redacts personal data from files locally, in the browser or the terminal.
- **What it takes:** plain text, Markdown, CSV, JSON, logs, PDFs, and images, in English, Portuguese or Spanish.
- **What it gives back:** the same files with the personal data covered, in a ZIP.
- **Where it runs:** entirely in the tab or in your shell. Nothing is uploaded. The only network traffic is the detection weights, fetched once, and a Tesseract language file the first time something scanned is read in a given language.

## Quickstart

```bash
pnpm install
pnpm dev --filter=web
```

Open `https://localveil.web.localhost` and choose files or a folder, or drop files and folders on the page. Folder selections keep their relative paths in the output ZIP and are capped at 200 files so one accidental drop cannot exhaust the tab's memory.

The first run downloads the detection model, which is large and takes a while. It is fetched as six ranges at a time and each one is written to browser storage as it lands, so a refresh part way through picks up the ranges it is missing rather than starting again. Every run after that loads from cache in a few seconds.

For the terminal:

```bash
pnpm --filter cli start                    # browse and pick files
pnpm --filter cli start scan.pdf           # or name them up front
pnpm --filter cli start --jobs 2 *.pdf     # cap how many files run at once
pnpm --filter cli start --model gliner-pii-base scan.pdf   # use another detection model
pnpm --filter cli start models             # list the models and which are downloaded
pnpm --filter cli start models download gliner-pii-base
pnpm --filter cli start models remove gliner-pii-base
pnpm --filter cli start --help             # every command and option
```

The CLI writes `localveil.zip` into the working directory and keeps its own copy of the model under `~/.cache/localveil/models`. Each run keeps a fresh filename (`localveil (2).zip`, and so on), including concurrent runs. The output filesystem must support hard links. Without `--jobs` it runs half the core count, up to four files at once. `models` is a subcommand only as the first argument, so a folder that happens to be called `models` is still reachable as `./models`.

## What gets covered

The model tags eight kinds of personal data.

| Label             | Example                    |
| ----------------- | -------------------------- |
| `private_person`  | Maria Garcia               |
| `private_email`   | maria.garcia@example.com   |
| `private_phone`   | 555-0181                   |
| `private_address` | 42 Oak Street, Springfield |
| `private_date`    | 14 March 2024              |
| `private_url`     | a personal profile link    |
| `account_number`  | an IBAN or a card number   |
| `secret`          | an API key or password     |

Three things put a box on the page: a named-entity model, a pattern layer beneath it for numbers that carry their own arithmetic, and a repeat pass over the whole document. All three are described in [Models](#models).

A name the model tags once gets covered everywhere else it appears in the same document, including on pages it was never tagged on. A model that catches a full name in one sentence will often walk past the bare first name two lines down.

## Models

Two models run here, and neither is bundled. Both are downloaded on first use and cached from then on.

### Detection

Spans come from `gliner_multi_pii-v1`, a GLiNER model whose training languages include Portuguese and whose label set was built for exactly this: CPF, CNPJ and driver's licence numbers are things it was trained to recognise, not things it has to guess at.

The weights are the ONNX export of that model, [`onnx-community/gliner_multi_pii-v1`](https://huggingface.co/onnx-community/gliner_multi_pii-v1), pinned to one commit rather than tracked on `main`. Unpinned, a download resumed across an update splices bytes from two revisions into a single file, and the cache key never moves when the model does. The tokenizer's two files are fetched at the same commit and kept in the same cache as the weights, then handed to `@huggingface/transformers`. Its own loader checks whether `tokenizer_config.json` exists on `main` before it reads anything, whatever revision it is given, which made an unpinned request on every load and failed outright with the network off.

One export, `model_q4.onnx`, is used in both the browser and the CLI: 4-bit weights with activations left in fp32. The dynamic-int8 export is a third of the size and scores correctly on native CPU, but it collapses in the browser, where a name scoring 0.999 natively came back at 0.17 on wasm and 0.09 on WebGPU. Re-quantizing per channel rather than per tensor does not rescue it; that was measured, not assumed, and the numbers are in `packages/eval/BASELINE.md`. The fp16-activation exports either cannot create a session at all, because the model's LSTM has no fp16 CPU kernel, or crush the person head on WebGPU. Carrying one file also means the terminal and the tab cannot disagree about a document, and it makes the WebGPU-to-wasm fallback a cache hit rather than a second download.

### Choosing a model

The detection model is a choice, made from the picker beside the language selector in the web app and with `--model` in the CLI. The catalogue lives in `packages/pii-detect/src/catalog.ts`, and every entry in it follows the rules above: a commit SHA rather than a branch, one export shared by the tab and the terminal, and each file run on native CPU, browser wasm and WebGPU before it is listed.

| Model              | Weights                                                                                                                      | Download | Whole-analysis F1 | Recall |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------- | ------ |
| `gliner-multi-pii` | [`onnx-community/gliner_multi_pii-v1`](https://huggingface.co/onnx-community/gliner_multi_pii-v1), `model_q4.onnx` (default) | 894 MB   | 98.6              | 100.0  |
| `gliner-pii-base`  | [`knowledgator/gliner-pii-base-v1.0`](https://huggingface.co/knowledgator/gliner-pii-base-v1.0), `model_quint8.onnx`         | 197 MB   | 92.8              | 87.1   |
| `gliner-pii-edge`  | [`knowledgator/gliner-pii-edge-v1.0`](https://huggingface.co/knowledgator/gliner-pii-edge-v1.0), `model_quint8.onnx`         | 46 MB    | 86.4              | 77.1   |

The scores are the eval corpus's whole-analysis table at the 0.65 floor, and the full tables are in `packages/eval/BASELINE.md`. `gliner-pii-base` is a quarter of the download and slightly more precise (99.2 against 97.2), but it was trained on English, it asks for entities in its own vocabulary (`name`, `dob`, `location address`), and it misses about one name in five and every address the pattern layer does not already catch. Its int8 export survives the browser, unlike the multilingual one's: a name that scores 0.905 natively scores 0.905 on wasm and 0.904 on WebGPU, and its model card credits quantization-aware training for that. It is there for a machine that cannot spare the larger download, not as a default.

`gliner-pii-edge` is a twentieth of the default's download and still precise (98.2), but it covers only about half the names, so the pattern layer and the review list carry more of the work. It is the one model whose tab and terminal do not agree to the digit. On the check sentence WebGPU matches native CPU exactly, while wasm scores the name about 0.05 higher (0.776 against 0.725) with the same labels and the same ranking. That is drift, not the collapse the multilingual model's int8 export shows, but on a name near the floor it can decide whether the tab covers what the terminal only suggests.

Knowledgator also publishes small (83 MB) and large (648 MB) PII models. They were measured and left out: small scores 77.2 and large 84.3 at their best floors, so each is bigger and worse than a model already listed, and large finds under a third of the names at any floor.

The picker says which models are downloaded, partly downloaded or absent, and can download, stop or remove each one. A stopped download keeps the ranges it banked, so the next one starts where it left off. Downloaded means every file the detector asks for is in Cache Storage, the tokenizer as well as the weights, so the next load makes no request at all; partly downloaded counts the ranges an interrupted download banked in IndexedDB. Switching replaces the model worker outright, because two sessions of that size do not fit side by side and terminating the worker is the only way to be sure the old one lets go. A switch waits while files are still reaching the model, so no file is analysed half by one model and half by the other. Files already in review keep the analysis their model gave them.

A model can join the catalogue if it is GLiNER in either of its two shapes, set by `decoding` in the catalogue. A span-level graph takes `input_ids`, `attention_mask`, `words_mask`, `text_lengths`, `span_idx` and `span_mask`, and scores every span up to its widest as one output of shape `[batch, positions, widths, entities]`. A token-level graph takes the first four only and scores each word as a start, an end and inside, `[batch, words, entities, 3]`; the decoder follows GLiNER's own, joining a start to an end across words that all score inside and scoring the span by its weakest word. Feeds are built from the inputs the graph declares, so neither shape is sent a tensor it does not know. Token-level scores run lower, since a span is only as confident as its weakest word, which is why the shared floor was swept for each model before keeping it. Run a paired candidate directory (`model.onnx`, `tokenizer.json`, `tokenizer_config.json`) through `pnpm --filter @repo/eval start --model <id> --candidate <directory>` and through `apps/web/wasm-check.html?model=<id>&candidate=/candidate` on both devices before listing it. See [model export](tools/model-export/README.md) for the setup.

### Where the model runs

In the browser, `onnxruntime-web` takes WebGPU when `navigator.gpu` yields an adapter and wasm when it does not. In the CLI, `onnxruntime-node` runs on native CPU and already spreads one inference across every core.

Either way there is exactly one session. The browser keeps it in a worker of its own, the CLI on its main thread, and the workers redacting files reach it over a `MessagePort` instead of loading their own copy. Nearly a gigabyte of weights per worker is not affordable; a port is.

### How text reaches it

GLiNER classifies against label strings handed to it at inference time, so the eight labels above are asked for as 24 prompts: `person`, `username`, `cpf`, `iban`, `driver's license number`, `password` and the rest. The wording is the model card's own, because an in-distribution string scores higher than a synonym, and the list is capped at 25 because that is how many types the model was trained to take in one pass.

| Setting      | Value     | Why                                                                             |
| ------------ | --------- | ------------------------------------------------------------------------------- |
| Chunk size   | 280 words | Trained at 384 words per example; the rest is headroom for the label prompts    |
| Overlap      | 24 words  | An entity split across a boundary is still seen whole by one chunk or the other |
| Longest span | 12 words  | The model's own `gliner_config.json` says so                                    |
| Score floor  | 0.65      | Measured: 92.5 F1 at 0.35, 95.3 at 0.65, and Portuguese recall holds at 96.5    |

Chunks are measured in words rather than characters because the model's context is a word count. A character budget silently overshoots it on short-word text, and whatever falls off the end is personal data nobody scanned. Each chunk comes back with its own spans, overlapping ones are suppressed, and the rest are merged into a single set of ranges over the original text.

Lines in capitals go through twice. Named-entity models lean on capitalisation so heavily that recall collapses without it: a shouted invoice header went undetected at every threshold, while the same text in title case was tagged at once. Only lines carrying two runs of capitals in a row are retried, since one alone is an acronym far more often than a name, and `INFO` on every line of a log would send the whole file through again.

### The pattern layer

Beneath the model, a pattern pass catches the numbers that can be checked rather than guessed at. It runs on every document.

| Matched            | Kept only if                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| CPF, CNPJ          | the check digits agree                                                                             |
| IBAN               | mod-97 agrees                                                                                      |
| Card numbers       | Luhn agrees                                                                                        |
| RG, CNH, CEP       | the number sits beside the label a Brazilian document prints, and only the number is covered       |
| `dd/mm/yyyy` dates | the day and the month are in range                                                                 |
| Phone numbers      | a country code, brackets or a hyphen is there, and the match is not a span of years like 2019-2024 |
| Email addresses    | it has the shape of an address                                                                     |

So an invoice number that merely looks like a CPF is left alone, and a licence keeps the word `RG` readable next to the blacked-out number.

### Recognition

Anything scanned goes through `tesseract.js`, whose `eng`, `por` and `spa` language files are fetched the first time each is needed and whose worker per language is then kept and reused.

Confidence is read per word rather than per page, because a page average on anything security-printed is a mean over two populations: a driving licence measured 244 words with 56 of them above 90, and a page average of 46 that would have vetoed all of it. Words scoring under 60 are dropped, and a page that loses more than a quarter of its words that way comes back untouched with a warning rather than covered in guesses.

Language detection is not a model. It scores stopword frequency across the three supported languages, written without accents because the English pass drops most of them, and the lists include the field labels identity documents print.

### Reading documents

`pdfjs-dist` renders the pages, `pdf-lib` writes the redacted document back out, and `fflate` packs the result. A page whose text layer says enough is read from that layer, and a page whose layer is thin or missing is rendered and recognised instead. A thin layer is still read, and a typed page that carries pictures large enough to hold a line of text is recognised as well. A text layer whose characters are mapped wrongly, and a picture drawn through a pattern, are not caught by either rule.

## Formats

| Input                                                      | How it is read                     | What comes back                                                               |
| ---------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `.txt` `.md` `.csv` `.json` `.log`                         | Read as text                       | The same file with covered runs replaced by `█`                               |
| `.pdf`                                                     | From its text layer, or recognised | Covered pages as images with a rebuilt searchable text layer; the rest copied |
| `.png` `.jpg` `.webp` `.gif` `.bmp` `.tif` `.avif` `.heic` | Recognised with OCR                | The same image with black rectangles painted on                               |

HEIC and TIFF open only where something decodes them. Among browsers that is Safari; Chromium and Firefox fail such a file, and the CLI does not list either, because its canvas has no decoder for them.

A redacted PDF is rasterised rather than annotated. Drawing boxes over live text leaves the words in the file for anyone to copy out, which is not redaction. Rasterising costs the original text layer, so one is rebuilt from the recognised words that were not covered, and the output stays searchable.

A page with nothing to cover is copied instead, with its annotations taken off first, so nothing they point at travels with it. What a form field, a comment or a link says is read like the rest of the page. A page that carries a field, a comment or a stamp is recognised as well, because what a stamp draws is in no text layer, and is rebuilt as an image, because those are part of what it shows; a page whose only annotations are links is still copied.

## Privacy

- **Files stay in the tab:** the app reads them with `FileReader`, processes them in a Web Worker, and writes them back through `Blob`. No `fetch` anywhere touches them.
- **The only requests are the models:** the detection weights come from Hugging Face on first use, pinned to one revision, and the Tesseract language file for `eng`, `por` or `spa` is fetched the first time something scanned is read in that language. Both stay cached, and after that the page works with the network off. Every catalogued model keeps its weights through a switch; weights for a revision or export the catalogue no longer lists are deleted from the cache rather than left to sit there, and the model picker removes any model on request.
- **Nothing is stored server-side** because there is no server. The app is a static bundle.
- **Language starts from the browser:** the interface follows `navigator.languages` across English, Portuguese and Spanish, and a picker in the corner overrides it. That choice and the chosen detection model are the only things the app keeps in `localStorage`, and they are a language tag and a model name, not your data.

`vercel.json` sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so the page is cross-origin isolated, which is what lets ONNX Runtime use `SharedArrayBuffer` and multithreaded wasm. The dev server sends the same pair.

## Architecture

```mermaid
flowchart LR
  web["<b>web</b><br/>dropzone · job list"] --> pool["<b>worker pool</b><br/>one file per worker"]
  cli["<b>cli</b><br/>Ink terminal app"] --> threads["<b>worker pool</b><br/>one file per thread"]

  subgraph redact["@repo/redact"]
    node["<b>node</b><br/>canvas shims for Node"]
    formats["<b>formats</b><br/>format → redactor"]

    subgraph redactors["one redactor per format"]
      text["<b>text</b>"]
      pdf["<b>pdf</b>"]
      image["<b>image</b>"]
    end

    ocr["<b>ocr</b><br/>Tesseract · language · legibility"]
    pipeline["<b>pipeline</b><br/>analysis · repeats · rects · verification"]
  end

  threads --> node
  pool --> formats
  node --> formats
  formats --> redactors
  pdf --> ocr
  image --> ocr
  redactors --> pipeline

  pool -. port .-> detect["<b>@repo/pii-detect</b><br/>one GLiNER session · patterns · model cache"]
  threads -. port .-> detect

  pipeline --> core["<b>@repo/redact-core</b><br/>labels · languages · spans"]
  detect --> core
```

`@repo/redact-core` owns the vocabulary the detector and the redactors share: the labels, the document languages, what a span is and how nested spans merge. `@repo/redact` is everything that turns a file into a redacted one, a folder per concern: the analysis pipeline, page geometry, OCR, a redactor per format, the format table, the worker transport and the Node entry. Every redactor implements the same `Redactor` shape. The format table declares the extensions and MIME types each one takes; the dropzone, the CLI's file browser and both workers read that one table, so the worker resolves a redactor from the file and knows nothing else about it. Adding a format means adding a redactor and a row to that table, not editing the worker. The CLI reuses the same redactors through `@repo/redact/node`, which supplies the canvas globals a browser would have provided.

Files run side by side, four at most. Each worker holds pdf.js, a Tesseract worker per language and page-sized canvases, so a pool of one worker per core, which is what `workerpool` does left alone, runs a laptop out of memory. The browser sizes its pool from `hardwareConcurrency` and `deviceMemory`, holding two cores back for the model and the page itself; the CLI takes half the core count, since `onnxruntime-node` already spreads a single inference across all of them. The weights are not part of that arithmetic: one session is loaded once and served to every worker over a port, which is what makes running files in parallel affordable at all.

## Packages

| Package             | Purpose                                                                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@repo/redact-core` | The vocabulary every package shares: labels, document languages, spans and how nested ones merge.                                                                |
| `@repo/pii-detect`  | GLiNER span detection over `gliner_multi_pii-v1`, the entity prompts, the checksum patterns, and the resumable model cache.                                      |
| `@repo/redact`      | Turns a file into a redacted one: the analysis pipeline, OCR, the text, PDF and image redactors, the format table, the worker transport, ZIP building, and Node. |
| `@repo/eval`        | The labelled corpus and the script that scores a model against it.                                                                                               |
| `@repo/i18n`        | Typed message catalogues for English, Portuguese and Spanish.                                                                                                    |
| `@repo/ui`          | Shared components: dropzone, attachment, progress, select, checkbox, collapsible, scroll area, skeleton, button, card, toaster.                                  |

The apps are `web`, the browser app, and `cli`, the Ink terminal app. `@repo/typescript-config` and `@repo/config-vitest` hold the shared tooling config.

## How a file is redacted

<details>
<summary><b>Text</b>: read, detect, mask</summary>

The file is read as a string, chunked by words with an overlap so an entity split across a boundary is still seen whole, and each chunk goes to the model. Spans come back as character ranges, get merged, and each covered grapheme becomes `█`, so an emoji or an accented letter takes one block rather than two.

Line breaks inside a covered range survive. A span that runs off the end of one line would otherwise weld two rows of a log or a CSV together.

A `.csv` or a `.json` gets a second layer beneath the model, in the same spirit as the pattern layer: a column headed `email` guarantees every cell under it is an email, and a key named `cpf` guarantees the same about its value. The model still reads the whole file, and the structural layer only adds to what it found. Field names are matched with case, separators and accents folded away, so `Nome_Completo`, `nome completo` and `nomeCompleto` are one name. Generic names like `id`, `date` and `data` map to nothing, and so does a bare `city`, which the model does not cover in prose either.

The output is still the original string with runs replaced, never a reserialised document. A reserialised JSON is not your file.

</details>

<details>
<summary><b>PDF</b>: render, recognise, paint, rebuild</summary>

A page with a full text layer is read from it, each word placed by the measured width of the text before it. A page without one is rendered at twice its point size onto an `OffscreenCanvas` and recognised.

Every page is read before any page is painted, so a name that only gets tagged on the last page is still covered on the first. Pages are rendered a second time for painting rather than held in memory, because a hundred A4 canvases is most of a gigabyte.

The output embeds each painted page as an image and redraws the surviving words as invisible text, so the file stays searchable.

</details>

<details>
<summary><b>Images</b>: recognise, paint, re-encode</summary>

Recognition gives word boxes, those feed the same span-to-rectangle mapping the PDF path uses, and the rectangles get filled on a canvas. The result goes back out as the input's own type, or PNG for anything the encoder will not take, and a file written as PNG is named `.png` in the archive.

</details>

<details>
<summary><b>Language</b>: detected, or told</summary>

A PDF with a usable text layer gets sampled directly, then recognised once in whatever language that text is written in. An image has no text until something reads it, so it goes through English first, the language comes from that pass, and a second pass runs only when the answer is not English.

Detection scores stopword frequency across the three supported languages, written without accents because the English probe drops most of them. The lists include the field labels identity documents print, because an ID card carries almost no prose to vote with: on a Brazilian licence, the evidence is words like `nome` and `filiação` and the `da` in the holder's name.

</details>

<details>
<summary><b>Unreadable pages</b>: left alone, with a warning</summary>

A page whose fonts do not resolve renders as a wall of boxes. Recognisers read that as gibberish, and a detection model will confidently tag a long run of it as somebody's name, which paints a black rectangle over every line.

A scanned page or an image that reads mostly as noise is thresholded to black and white and read again, and the reading with more legible words is kept. An image keeps the other reading too, so a value only it could make out is still covered.

Under a confidence floor localveil looks for nothing. The page comes back untouched and carries a warning, so you can see it was unreadable and go and check it yourself.

</details>

<details>
<summary><b>Review</b>: see it before it is written</summary>

Detection and writing are two steps, not one. The first reads the file and hands back what it found: every span with its label, its confidence, the page it sits on, and the text it would cover. Nothing is painted yet.

The list groups by label, lowest confidence first, because those are the ones worth a human's eye. Uncheck anything that is not personal data and press apply; the file is written from what survives. A toggle beside the dropzone turns the step off, and the terminal never asks.

The pause is free. The worker is released while you read, so a long review does not hold a slot the other files in the queue are waiting for.

</details>

<details>
<summary><b>The result</b>: read back and checked</summary>

Every finished file goes back through the detector once more, over what is left showing: the masked string for text, and the words no rectangle covers for a PDF or an image. Anything the model still recognises there raises a warning.

This catches painting and plumbing, not detection. A rectangle that lands a few pixels short, a word written back into a PDF's searchable layer that should have been dropped, a span whose coordinates came out reversed: those produce a file that looks redacted and is not, and nothing else in the pipeline would notice. What it cannot catch is a name the model walked past on the way in, because the same model reads the output.

</details>

## Stack

- **App:** React 19 + Vite 8, Tailwind CSS 4, shadcn-style components over Base UI, motion for the few animations, zustand for job state, sonner for toasts.
- **CLI:** Ink 7 run through `tsx`, with `@napi-rs/canvas` standing in for the browser's drawing surfaces.
- **Parallelism:** `workerpool` in both apps, one file per worker, with the detection session shared over a `MessagePort`.
- **Detection:** GLiNER (`gliner_multi_pii-v1`, ONNX, `model_q4.onnx`) on ONNX Runtime: `onnxruntime-web` with WebGPU and a wasm fallback in the browser, `onnxruntime-node` on native CPU in the CLI. The tokenizer loads through `@huggingface/transformers`.
- **Documents:** `pdfjs-dist` for rendering, `pdf-lib` for rebuilding, `tesseract.js` for recognition, `fflate` for the ZIP.
- **Build:** Turborepo + pnpm workspaces.
- **Linting / formatting:** oxlint + oxfmt, run over staged files by husky and lint-staged, with `fallow` for dead exports and duplication.
- **Testing:** Vitest on jsdom, Testing Library for components, `ink-testing-library` for the terminal app, `@vitest/coverage-v8` for coverage. About 500 unit and component tests.

## Setup

### Prerequisites

- **Node.js 24** (`nvm install 24 && nvm use 24`)
- **pnpm 11** (`npm install -g pnpm@11`)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Run the app

```bash
pnpm dev --filter=web
```

The dev server sends the cross-origin isolation headers the model needs, so run it through `pnpm dev` rather than serving `apps/web` some other way.

### 3. Try it

`fixtures/` holds one document per accepted format, each carrying the same invented people, so you can see what the output looks like without reaching for anything real.

## Scripts

| Command              | Description                                |
| -------------------- | ------------------------------------------ |
| `pnpm dev`           | Start the app in development mode.         |
| `pnpm build`         | Build every package and the app.           |
| `pnpm test`          | Run tests across the monorepo.             |
| `pnpm test:coverage` | Run tests with coverage.                   |
| `pnpm lint`          | Run oxlint.                                |
| `pnpm format`        | Format with oxfmt.                         |
| `pnpm format:check`  | Check formatting without writing.          |
| `pnpm typecheck`     | Run TypeScript checks across the monorepo. |
| `pnpm clean`         | Clean all build artifacts.                 |
| `pnpm fallow:dead`   | Find unused exports.                       |

Two suites need the real model weights or Tesseract's language data, so locally they run only when asked: `PII_MODEL_TEST=1 pnpm --filter @repo/pii-detect test` and `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact test`. CI sets `OCR_PIPELINE_TEST`, so the second one runs on every pull request.

## Limits

- **The model misses things.** It is a statistical tagger rather than a rule set, so it sometimes walks past a name it should have caught. Read the output before you send it anywhere.
- **Recognition sets the ceiling on scanned input.** A blurry photo or a PDF with broken fonts yields text nothing can redact, and the app says so rather than guessing.
- **A redacted PDF is images.** The text layer is rebuilt from recognised words, so it is searchable but not identical to the original, and the file is larger.
- **Two choices are still open.** Where the OCR engine is downloaded from, and which browsers the app supports, are written up in [open decisions](docs/open-decisions.md).
- **The first run is a large download.** Once, resumable, and fetched several ranges at a time. For a given model the browser and the terminal run the same weights, so they redact a document the same way. The smaller model trades recall for size, and the multilingual model's smaller exports are unusable, both for the reasons under [Models](#models).
