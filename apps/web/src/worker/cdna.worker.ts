import * as Comlink from "comlink";
import { runCounts } from "./t6/count.mjs";
import { MAX_BARCODE_ERROR, MIN_VICTORY_MARGIN, runPipeline, translateDna, type PipelineProgress } from "@cdna/core";
import type { IAuthProvider, IFastqSource } from "@cdna/types";
import { LocalFastqSource } from "../adapters/LocalFastqSource";
import { DriveFastqSource } from "../adapters/DriveFastqSource";
import { AutoDecompressFastqSource } from "../adapters/AutoDecompressFastqSource";
import {
  streamParseEnrichmentBlob,
  type StreamCsvOptions,
  type StreamCsvResult,
} from "../tools/cdna-display/viz/csvParse";
import type {
  PipelineJob,
  PipelineLogMsg,
  PipelineOutcome,
  PipelineProgressMsg,
} from "./types";
import { buildRunProvenance } from "./provenance";

function refreshingAuth(
  initialToken: string | undefined,
  refresh?: () => Promise<string>,
): IAuthProvider {
  return {
    async signIn() {},
    async signOut() {},
    async getToken() {
      if (refresh) return refresh();
      if (initialToken) return initialToken;
      throw new Error("Drive token is unavailable.");
    },
    isSignedIn() { return Boolean(refresh || initialToken); },
  };
}

const api = {
  async run(
    job: PipelineJob,
    onProgress?: (message: PipelineProgressMsg) => void,
    onLog?: (message: PipelineLogMsg) => void,
    refreshDriveToken?: () => Promise<string>,
  ): Promise<PipelineOutcome> {
    if (job.driveFiles.length > 0 && !job.driveToken && !refreshDriveToken) {
      throw new Error("Drive files specified but no OAuth token attached to the job.");
    }
    const auth = job.driveFiles.length > 0
      ? refreshingAuth(job.driveToken, refreshDriveToken)
      : null;
    // This snapshot travels with the verified checkpoint, including across
    // recovery in a different session. Never persist the job's OAuth token.
    const run = {
      project: job.projectName, startedUtc: new Date().toISOString(),
      mode: job.mode === "per-round" && job.sourceRoundIndices ? "per-round" : "multiplexed",
      includesDemo: job.includesDemo,
      revision: import.meta.env.VITE_ROUNDLENS_REVISION,
      workerBuild: self.location.pathname.match(/cdna\.worker-[\w-]+\.js$/)?.[0],
      maxBarcodeError: MAX_BARCODE_ERROR, minMargin: MIN_VICTORY_MARGIN,
    };
    const sources: IFastqSource[] = [
      ...job.localFiles.map((file) => new AutoDecompressFastqSource(new LocalFastqSource(file))),
      ...job.driveFiles.map((file) =>
        new AutoDecompressFastqSource(new DriveFastqSource(file, auth!)),
      ),
    ];
    const names = [...job.localFiles.map((file) => file.name), ...job.driveFiles.map((file) => file.name)];
    const sampleNames = job.rounds.map(round => round.name);
    const provenanceForJob = () => buildRunProvenance({
      localFiles: job.localFiles,
      driveFiles: job.driveFiles,
      ...(job.sourceRoundIndices ? { sourceRoundIndices: job.sourceRoundIndices } : {}),
      roundNames: job.rounds.map((round) => round.name),
      reference: job.reference ?? "",
      configVersion: "cdna-display-config/v2",
      runtime: { scoringEngine: job.useWasm ? "cdna-wasm" : "typescript" },
    });
    let lastProgress: PipelineProgressMsg | undefined;
    const request = {
      sources,
      rounds: job.rounds,
      settings: job.settings,
      pseudocount: job.pseudocount,
      useWasm: job.useWasm,
      onProgress: (progress: PipelineProgress) => {
        lastProgress = {
          ...progress, fileName: names[progress.sourceIndex] ?? "",
        };
        onProgress?.(lastProgress);
      },
      ...(job.mode === "per-round" && job.sourceRoundIndices
        ? { sourceRoundIndices: job.sourceRoundIndices }
        : {}),
    };
    // All browser jobs end at the partitioned CSV. The core analysis API
    // remains independent of this entry point, even for older job payloads.
    const inputBytes = [...job.localFiles.map(f => f.size), ...job.driveFiles.map(f => f.sizeBytes ?? 0)]
      .reduce((sum, n) => sum + n, 0);
    return runCounts({
      samples: sampleNames,
      paired: job.saveDna === true,
      length: Math.max(...job.rounds.map(r => (r.cdsEnd - r.cdsStart + 1) / 3)),
      inputBytes,
      async consume(accept) {
        const qc = await runPipeline({
          ...request,
          onAcceptedDna(round, dna) { accept(round, translateDna(dna), dna); },
        });
        return {
          ...JSON.parse(qc.runStatsJson),
          settings: job.settings, design: job.rounds, run,
          provenance: await provenanceForJob(),
        };
      },
    }, (done, total) => {
      if (lastProgress) onProgress?.({ ...lastProgress, partitions: { done, total } });
      if (done === 0) onLog?.({ text: "Input scan complete. Saving count partitions…", tag: "info" });
    });
  },

  async resumeCounts(folder: string, progress: (done: number, total: number) => void) {
    return runCounts({ folder }, progress);
  },

  async parseCsv(blob: Blob, options: StreamCsvOptions = {}): Promise<StreamCsvResult> {
    return streamParseEnrichmentBlob(blob, options);
  },
};

export type CdnaWorkerApi = typeof api;
Comlink.expose(api);
self.postMessage({ __ready: true, ts: Date.now() });
