# RoundLens

**[Open RoundLens][app]** for the maintained version, including [DNA counts, filters and Top 100](#choosing-files-in-the-user-edition).

**[Open the frozen benchmark version][benchmark]** to use the NGS application tested in the study. [View the source at `b9e6a44`][revision].

[Example](#worked-example) · [Performance](#performance) · [Methods and citation](#methods-and-citation) · [Source guide](#source-guide) · [Report an issue][issues]

RoundLens counts peptides across sequencing rounds and reports quality control metrics in a desktop browser. It reads local FASTQ and FASTQ.gz files on your computer without uploading them to a RoundLens server. Google Drive is optional.

| Module | Question | Main outputs |
| --- | --- | --- |
| Next-generation sequencing (NGS) | How many reads support each peptide in each round? | Peptide counts, optional DNA counts, filtered tables, QC charts and one editable Word report |
| Targeted Nanopore | Which states occur at the specified positions, and which occur together on the same read? | Per-target and linked-combination tables, a QC report and run records |

Use a [desktop or laptop browser][device]. The application does not support phones or tablets. In NGS, the four views are **Inputs**, **Design**, **Analyze** and **Results**.

## Worked example

**Try with demo data** uses a synthetic four-round dataset. The [browser test][demo] specifies these results for the default settings.

| Input reads | Unassigned | Filtered after assignment | Passed QC | Distinct peptides |
| ---: | ---: | ---: | ---: | ---: |
| 4,066 | 200 | 270 | 3,596 (88.44%) | 491 |

**491 rows account for 3,596 reads.** A peptide observed in several rounds occupies a single row. The totals for `Round_0` through `Round_3` are 874, 894, 892 and 936 respectively. Together they account for every read that passed QC.

Compare each column total with **Passed QC** for that round in your report. A match confirms the read total but cannot detect reads attributed to the wrong peptide within the same round.

Select **Save DNA counts alongside peptide counts** on Analyze to see the same 491 peptides represented by 492 distinct coding sequences in the demo. The extra row illustrates how two DNA sequences can share one peptide.

## Performance

The optional DNA output and filtered exports are outside the scope of the frozen benchmark. In a separate Chrome benchmark, we timed the NGS worker in [`b9e6a44`][revision] on seven synthetic datasets, with three runs per dataset. The largest contained **100 million distinct peptide identifiers** across four rounds. At that scale, the worker produced the complete CSV in a median of **77 min 44 s**.

| Distinct identifiers across rounds | Uncompressed input | Median (s) | Min–max (s) |
| ---: | ---: | ---: | ---: |
| 1 million | 4 GB | 44.7 | 44.6–45.3 |
| 10 million | 40 GB | 460.1 | 455.7–462.2 |
| 30 million | 120 GB | 1,389.2 | 1,379.4–1,390.1 |
| 100 million | 400 GB | 4,664.2 | 4,650.2–4,882.8 |

**What was timed.** The table shows four of the seven sizes. All tests ran on one Linux workstation (AMD Ryzen 7 9800X3D, Chrome for Testing 156, headless). Timing began just before the local build started its NGS worker and ended when it returned the complete CSV in browser storage. Browser launch, interface rendering, file download, output validation, charts and Word export were outside the timed interval.

**What was checked.** All 21 outputs passed row-by-row checks against the expected identifiers and round counts. The three runs at each size used the same input and produced matching CSV SHA-256 digests.

Input size and the number of identifiers increased together under a fixed synthetic distribution. Sizes are logical file sizes in decimal GB. The largest case describes this test only. Capacity and timing on other datasets will vary.

## NGS results

NGS accepts separate files for each round or files containing pooled reads. Both layouts produce the same columns. RoundLens does not merge paired-end reads. Report any prior merging separately.

### Choosing files in the user edition

On **Analyze**, select **Save DNA counts alongside peptide counts** before counting if you need both tables. It is off by default because it increases local storage and computation. New runs and legacy config imports start in peptide-only mode. **Run again** keeps the previous choice.

| File | Contents |
| --- | --- |
| `<project>_Counts.csv` | One row per peptide and one integer count per round |
| `<project>_DNA_Counts.csv` | One row per distinct coding sequence passing QC, its peptide label and counts in the same round order |
| Filtered Peptide and Filtered DNA | Rows with counts strictly above the chosen threshold in every round, in original order |
| Filtered Peptide Top 100 and Filtered DNA Top 100 | Up to 100 passing rows, sorted by normalized ratio for the two checked rounds |
| `<project>_Methods.docx` | Run settings, full QC totals and the current prepared table settings |

DNA counts preserve the normalized coding sequence seen by the counter. Read names, quality strings and flanking bases are excluded. An older peptide table cannot recover DNA. A zero in a count column means no passing read supported that key in that round.

Set the two thresholds independently. A threshold of zero still requires a positive count in every round. To rank rows, check two rounds. RoundLens divides the later column's share by the earlier column's share, in saved column order. The denominator for each share is that round's full QC-passing total. Ties are resolved by sequence in ascending order. This ratio is descriptive.

Select **Prepare** and then **Download** for each derived table. Download the report after preparing all desired tables. Changing a threshold invalidates that level's two derived tables. Changing the pair invalidates both rankings. After **Inputs → Resume and verify**, file names share a workspace ID. Prepare derived tables again to include them in a recovered report.

A filtered copy of a source table larger than 16 MiB uses browser storage. Finish downloads in all tabs before choosing **Clear filtered copies**. This keeps full counts and recovery data. **Clear saved counts** removes the entire workspace.

### Reading the results page

| View | What to look for |
| --- | --- |
| Descriptive statistics | The overall pass rate uses all input reads. Each round’s pass rate uses all reads assigned to that round, including those later filtered out. |
| Quality control flow | Each read has one final outcome. Unassigned reads are shown separately from reads filtered after assignment. |
| Count distribution | Each bar shows a fraction of the distinct peptides detected in the selected round. A peptide with 12 reads contributes once to its count range. Empty ranges are omitted. |

Both charts export as PNG or SVG. For a CSV larger than 16 MiB, select **Generate distribution** to display the chart. Cancelling this step leaves the CSV available.

## Targeted Nanopore results

`*_Master_Enrichment_Matrix.csv.gz` reports individual targets. The optional `*_Combination_Enrichment_Matrix.csv.gz` reports linked states across multiple targets. The set of reads that can be evaluated may differ between a target and a combination. Report the denominator for each outcome.

The results page includes **Methods & column reference → This run**. Keep `*_QC_Summary_Report.txt`, `*_run_stats.json` and `*_locked_config.json` with the tables. See the [export module][nanoreport] for file definitions.

## Methods and citation

### Writing the Methods section

**With an NGS report.** Open the Word file and edit a copy of **Methods draft**. Check it against **Analysis settings** and add the sample design, replicates, instrument, read length and any processing before import from your records. Use **Read counts by round** and **Where reads were lost** for observed totals in Results or supplementary material.

**With a count table and separate records.** A CSV alone cannot reconstruct the analysis settings. Replace the brackets with verified details. Omit inapplicable sentences.

> We analysed [sample groups] from [rounds]. [Describe the replicate design.] Sequencing was performed on [instrument] using [read layout and length]. [Describe any processing performed before import and identify the software used.]
>
> FASTQ files were analysed with RoundLens [verified revision]. [Describe the input layout, round assignment and quality criteria, or refer to the corresponding supplementary table.] Each read that passed quality control contributed one count to its peptide sequence in the assigned round. We recorded raw read counts for each peptide and round.

**For targeted Nanopore.** Use the QC report and the settings for that run.

> We analysed targeted Nanopore data with RoundLens [verified revision]. We report [outcome and unit] relative to [denominator]. The analysis settings are given in [location].

Describe any subsequent normalisation or statistical analysis separately. A report marked **Synthetic demo data** is for illustration only.

### Citing the software

In the NGS report, look for **Run record → Build**. If the value is a Git commit, cite that revision. The code links in this guide point to the snapshot below. Use this citation only for runs that match it.

> RoundLens [computer software]. Git commit [`b9e6a44`][revision], 28 December 2026.

A worker filename or a reference fingerprint cannot substitute for the [commit ID][build]. If the exact revision is unknown, cite the [repository][repo], give the access date and state that the revision could not be verified. The latest commit may contain documentation changes made after the run.

## Storage and recovery

- **Local data.** NGS counts, the design and input names may remain in the browser’s storage for this site. Download the files before selecting **Clear saved counts**. Browsers may reclaim storage.
- **Recovery.** After an initial checkpoint, use **Inputs → Resume and verify** in the same browser profile and at the same site address, including the port. An interruption before the first checkpoint requires the original input files.
- **Capacity.** NGS counting requires a secure context, synchronous access to the origin private file system (OPFS), Web Locks and space for temporary files and the CSV. The number of distinct sequences and available storage both matter. Input size alone cannot predict whether a run will finish.
- **Sharing.** Google Drive access requires a network connection and authorisation. Check project names, round names and primer sequences in the Word report before sharing it.

## Source guide

The [module registry][modules] lists the two workflows. For an existing NGS result, start at [`ResultsStep.tsx`][result]. The distribution chart reads the same CSV that you download. The QC flow and Word report use the corresponding run record.

| Question | Source | Check |
| --- | --- | --- |
| Where do the percentages come from? | [Read totals][summary] and [distribution summary][chart] | [Results panel][panel] |
| What does the Word file contain? | [Report generator][report] | [Report tests][reporttest] |
| What happens after reopening a run? | [Recovery screen][recovery] | [Browser tests][e2e] |

See the [commit history][changes] for the changes behind each feature. The [React application][ui] manages the interface and [Web Workers][workers]. Shared packages contain [TypeScript logic][core], [WebAssembly components][wasm] and [types][types]. The internal names `@cdna/*` and `cdna-display` preserve compatibility with the earlier cDNA-DISPLAY Analyzer.

### Local development

The [workspace][package] requires Node.js ≥ 20 and pnpm ≥ 9. Run these commands from the repository root, then open the address Vite prints.

```sh
pnpm install --frozen-lockfile
pnpm -r build
pnpm dev
```

The [default build][prebuilt] can reuse precompiled WebAssembly files even after Rust source changes. The [explicit rebuild script][wasmbuild] assumes a Mamba environment named `cdna-web`. Google Drive development settings are listed in [`apps/web/.env.example`][drive]. Local files require no Google credentials.

| Test suite | Command | Scope |
| --- | --- | --- |
| Unit and parity tests | `pnpm -r test` | Includes [compatibility checks][maintest] for older core interfaces |
| [Browser tests][webpkg] | `pnpm --filter @cdna/web test:e2e` | Separate Playwright suite. Install the [configured browsers][browser] and their system dependencies. |

## Support and licence

Open a [GitHub issue][issues] with the revision, operating system, browser version, expected behaviour and actual result. Include a small synthetic example or a redacted screenshot. Keep unpublished data, credentials and unreviewed reports out of public issues.

Copyright © 2026 Zhouyang Zhou. Released under the [MIT License][license].

[app]: https://roundlens-web.vercel.app/
[benchmark]: https://cdna-display-analyzer-a1456pd0d-zhou-s-projects8.vercel.app/
[issues]: https://github.com/ZHOUYANG525814/RoundLens/issues
[device]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/App.tsx#L166-L179
[demo]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/e2e/count-results.spec.ts#L234-L278
[result]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/cdna-display/steps/ResultsStep.tsx
[recovery]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/cdna-display/steps/CountRecovery.tsx#L58-L78
[nanoreport]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/adapters/TargetedNanoporeExporter.ts
[revision]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306
[build]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/vite.config.ts
[repo]: https://github.com/ZHOUYANG525814/RoundLens
[modules]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/registry.ts
[summary]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/cdna-display/readSummary.ts
[chart]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/cdna-display/viz/countSummary.ts
[panel]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/tools/cdna-display/viz/CountPanel.tsx
[report]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/adapters/CountReport.ts
[reporttest]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/test/countReport.test.ts
[changes]: https://github.com/ZHOUYANG525814/RoundLens/commits/main/
[ui]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src
[workers]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/src/worker
[core]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/core
[wasm]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/core-wasm
[types]: https://github.com/ZHOUYANG525814/RoundLens/tree/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/types
[package]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/package.json
[prebuilt]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/core-wasm/build-if-needed.cjs
[wasmbuild]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/core-wasm/package.json
[drive]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/.env.example
[maintest]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/packages/core/test/parity.test.ts
[webpkg]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/package.json
[browser]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/playwright.config.ts
[license]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/LICENSE
[e2e]: https://github.com/ZHOUYANG525814/RoundLens/blob/b9e6a4433e34a61df4dd3ca8f89d768b04ded306/apps/web/e2e/count-results.spec.ts
