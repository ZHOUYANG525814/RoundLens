# RoundLens

RoundLens offers two desktop browser workflows. **NGS** counts peptides in
FASTQ files and offers a count CSV and an editable Word report. **Nanopore** analyzes predefined
targets and linked states within individual reads.

- Open local FASTQ or FASTQ.gz files and organize them by round.
- Use **Inputs → Design → Analyze → Results** to prepare and save the output.
- Process reads locally in a desktop browser using Web Workers and WebAssembly. Optional Google Drive input retrieves user-authorized files.

[Open the application](https://roundlens-web.vercel.app/) · [Source code](https://github.com/ZHOUYANG525814/RoundLens)

## Supported workflows

**NGS:** multiplexed or round-separated short reads are filtered, translated and counted as peptides. The output contains raw integer counts per round. Where paired reads need merging, merge them before import.

**Targeted Nanopore:** round-separated long reads are aligned to a reference and evaluated at configured targets. Target and linked-combination outputs retain their respective callable populations. This is a targeted analysis workflow; biological-replicate inference is outside the current scope.

### NGS count results

Choose **Count peptides** on the **Analyze** step, then **Download counts**
on **Results**. Both input layouts use t6 automatically. The single
uncompressed `<project>_Counts.csv` contains `Peptide_Seq` followed by
`Count_<round>` columns in the configured order. Rows follow partition
order and are sorted by peptide within each partition.

Choose **Download report** for an editable `<project>_Methods.docx`.
It includes a Methods draft, read totals, quality filters, per-round primer
sequences and coding coordinates. The report uses the saved run even after
**Resume and verify**. It includes project and round names. Check these and
the primers before sharing. It omits raw reads, input filenames and Drive
credentials. Add laboratory details from your records before publication.

The NGS job keeps existing read assignment, quality filters and translation.
The worker checks each output column against the reads that passed filtering.
Results shows a numeric table followed by two charts. Each chart can be
downloaded as PNG or SVG.

- **Descriptive statistics** lists total input, unassigned and passing reads.
  The overall pass rate uses all input reads. Per-round rates use reads
  assigned to that round, including those subsequently filtered out.
- **Quality control flow** uses existing run counters. The Sankey diagram
  separates unassigned reads from reads filtered after round assignment.
  Each read ends in one outcome. Empty branches are hidden.
- **Count distribution** groups detected peptides by read count in the
  selected round. The denominator is the number of distinct peptides in
  that round. Zero counts and empty ranges are omitted.

The table and flow are available immediately. For CSVs up to 16 MiB a
separate worker automatically streams the saved counts to populate the
distribution. For larger files choose **Generate distribution**. Cancelling or retrying
this step leaves the CSV and count checkpoints intact. The summary checks
the header, row count and per-round totals. It does not rank peptides,
estimate enrichment or run statistical tests.

**Try with demo data** generates a deterministic [four-round synthetic FASTQ](apps/web/src/tools/cdna-display/demo.ts)
in the browser. With default filters, 4,066 input reads yield 200 unassigned,
270 filtered after assignment and 3,596 passing reads. The four count columns
sum to 874, 894, 892 and 936. The original two-round test fixture remains
independent of this example.

The [t6 worker](apps/web/src/worker/t6/count.mjs) packs full peptide keys,
combines repeated observations, partitions to browser-private storage
(OPFS), and merges bounded CSV chunks from up to four workers. The NGS form supports
2–8 rounds and peptides up to 64 residues, including X and retained stops.
A count above 4,294,967,295 per peptide per round fails explicitly. A secure
context, OPFS synchronous handles, Web Locks and enough disk quota for the
partitions and CSV are required. The table budget and disk quota can limit
a run. File size alone does not predict capacity.

After the scan and initial checkpoint, progress is saved every 16 partitions.
Reopen **Inputs** in the same browser profile and origin (including port),
then choose **Resume and verify** to check the committed CSV and finish the
remaining partitions. Recovery offers the count CSV and Word report independently of the open design.
The v2 checkpoint reader accepts v1 count workspaces and discards their
display summaries when writing the next checkpoint. An interrupted scan requires the original inputs. Local site
data includes the result, input names and design and may be evicted.
Finish downloads before choosing **Clear saved counts**. Standalone t6
observation files and workspaces use a different format.

## Naming and compatibility

RoundLens was previously named cDNA-DISPLAY Analyzer. The application name now covers both supported workflows. Existing `@cdna/*` workspace imports, saved-project schema identifiers and internal tool IDs are retained so existing configurations and development commands remain compatible. Historical evidence keeps its original names and checksums. The existing application URL remains valid.

## Architecture

The NGS browser worker connects the core FASTQ reader to the t6 counter.
The CSV is a file in browser-private storage. The Results page downloads
that file directly. The summary worker retains only per-round totals and
fixed-size histograms while reading the file in chunks.

The split is deliberate:

- **`packages/core`** is pure isomorphic TypeScript. No DOM, no `window`, no
  `fetch`. Runs in a browser Web Worker, in Node (for tests), or in a future
  server backend with zero changes.
- **`packages/core-wasm`** is a Rust crate compiled to WebAssembly. It owns
  the per-read scoring loop (the only meaningfully hot path).
- **`apps/web`** is the React shell: UI, adapters that talk to browser-only
  APIs (Drive, File, Blob), and the Worker host. None of this is in `core`.
- **`packages/types`** holds the interfaces (`IFastqSource`, `IAuthProvider`,
  `IExporter`) that let the browser today and a Node backend tomorrow plug
  into the same algorithm.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Hot path | **Rust → WebAssembly** | Cross-browser performance floor (V8 happens to JIT TS scoring well; SpiderMonkey/JavaScriptCore don't). Linear memory dodges GC pauses on big libraries. |
| Worker | Web Worker + **Comlink** | Pipeline never blocks the main thread; clean async over `postMessage`. |
| Streaming | Native **Web Streams** | `file.stream()` and `fetch().body` are `ReadableStream<Uint8Array>` — no buffering, backpressure-aware. |
| Drive | **Drive API v3** + **Picker API** + **GIS** | `drive.file` scope = per-file consent, no app verification needed. |
| UI | React + Tailwind + shadcn primitives | Light theme; bioinformatics-feel, not desktop port. |
| State | Zustand with granular selectors | Progress fires ~60–120×/sec during a run; selectors keep React out of the way. |
| Build | Vite + pnpm workspaces | Native ESM, zero-config Worker bundling. |

## Correctness

The [browser tests](apps/web/e2e/count-results.spec.ts) download the NGS CSV
and compare peptide keys and integer columns with the existing fixture.
They check ordinary and gzip inputs, recovery and quota errors. The
retained core analysis interfaces have separate parity tests. The
[`test/parity.test.ts`](./packages/core/test/parity.test.ts) suite runs the
TypeScript pipeline (both pure-TS and WASM scoring paths) on a 1,000-read
synthetic fixture and asserts:

- `run_stats.json` is identical to the Python output (sort_keys=True, indent=2,
  same key order)
- `Master_Enrichment_Matrix.csv` matches bit-for-bit (pandas defaults: integer
  floats with `.0` suffix, `True`/`False` not `1`/`0`, `NaN` as empty, stable
  sort with `Peptide_Seq` tiebreaker)
- Numeric: the RPM+p ratio and unit-consistent four-term variance match for
  both `p=0.5 RPM` and `p=1.0 RPM`

```bash
$ pnpm --filter @cdna/core test parity
✓ p=0.5: TS and WASM paths match the Python CSV/JSON golden
✓ p=1.0: TS and WASM paths match the Python CSV/JSON golden
```

The fixture itself is synthetic — see
[`packages/core/test/fixtures/generate.py`](./packages/core/test/fixtures/generate.py)
for the seeded generator that produces both the FASTQ and the primer config.
Real lab data is not in this repo.

## Performance

The WASM hot path went through three iterations. Measured on a 50,000-read
sample under Node 24, 3 trials median:

| Iteration | TS end-to-end | WASM end-to-end | Speedup |
|---|---|---|---|
| Phase 2: WASM returns a `Vec<f64>` per call | 316 ms | 337 ms | **0.94× (slower!)** |
| Phase 2.5: WASM returns a `Float64Array` view aliasing linear memory | 320 ms | 293 ms | **1.08–1.18×** |

The first iteration was an honest negative result — V8 JIT-compiles the TS
byte-comparison loop about as well as `wasm-pack --release` does, and the
per-call boundary overhead (a `Vec<f64>` malloc + a slice copy) wiped out
any execution advantage. The fix was to put a `[f64; 4]` field inside the
Rust `Scorer` struct and hand JS a `Float64Array::view()` aliasing it — no
allocation, no copy. That moved the boundary cost below the per-record
scoring cost and crossed WASM over to faster than TS.

Other improvements that came out of the perf review:

- **Per-RC scratch buffer** in `pipeline.ts` — was allocating a new
  `Uint8Array(150)` for every read that needed an antisense retry (~30–50% of
  reads). Now reuses a grow-on-demand buffer.
- **NGS CSV downloads** use a file-backed browser URL. Count-only checkpoints
  retain integrity checks and omit display data.
- **Granular Zustand selectors** in the run screen, plus an isolated
  `<LogViewer />` that doesn't re-render on progress ticks.

## Repo layout

```
web/
├── apps/web/                 # React shell + browser adapters
│   ├── src/
│   │   ├── App.tsx
│   │   ├── adapters/         # Local / Drive sources, GIS auth, exporter
│   │   ├── worker/           # Comlink-exposed pipeline.worker.ts
│   │   ├── state/            # Zustand store
│   │   └── tools/            # Per-tool modules
│   │       ├── cdna-display/         # Primer-demultiplexed cDNA pipeline
│   │       ├── nanopore-ssm/         # Retained legacy implementation/tests
│   │       └── nanopore-targeted/    # Unified Nanopore UI + full-amplicon core
│   └── test/                 # Browser-side smoke tests
├── packages/
│   ├── core/                 # Pure isomorphic pipeline
│   │   ├── src/{dna,fastq,demultiplex,analyzer,pipeline,wasm}.ts
│   │   └── test/             # Unit + parity tests, fixtures, bench
│   ├── core-wasm/            # Rust crate → WASM
│   │   └── src/lib.rs        # Scorer + reverse_complement + mean_phred
│   └── types/                # IFastqSource, IAuthProvider, ...
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

## Develop

Use the full term at the first visible use of a scientific abbreviation in each step. Explain the coordinate system beside the fields where users enter positions.

Requires Node 20+ and pnpm. The Rust toolchain (for `core-wasm`) is only
needed if you actually want to rebuild the WASM — the compiled artifact is
checked in via the build cache.

```bash
pnpm i
pnpm -r build       # build all packages (incl. WASM via wasm-pack)
pnpm -r test        # run the existing unit and parity suites
pnpm dev            # http://localhost:5173
```

To exercise the Drive flow locally:

1. Set up a Google Cloud project with the Drive API and Picker API enabled.
2. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in
   `VITE_GOOGLE_CLIENT_ID` + `VITE_GOOGLE_API_KEY`.
3. Add yourself as a test user on the OAuth consent screen.

Register the actual local origin and redirect URI (including the path) in
the OAuth client. Sign in before selecting files. The redirect reloads the
page and the browser cannot restore local file selections. Drive response
bodies stream into the worker, with incremental gzip decompression if needed.
An expired token during a run stops the job and leaves the tab in place.

The local-files flow needs no setup. Use one FASTA record per reference.
The NGS reference file picker accepts files up to 2 MiB. Reference input
accepts A, C, G, T, N and whitespace, with at most 50,000 bases.
Unsupported characters must be corrected before analysis.

## Status

RoundLens exposes NGS and targeted Nanopore workflows. The Nanopore
workflow supports both small-site SSM and multi-codon targeted NNK libraries
through the full-amplicon core; see its
[processing contract](./docs/NANOPORE_TARGETED_WEB_MODE.md) and the original
[architecture audit](./docs/NANOPORE_MTG_INITIAL_AUDIT.md).
