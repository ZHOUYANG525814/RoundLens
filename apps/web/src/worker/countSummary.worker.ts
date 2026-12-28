import { summarizeCounts } from "../tools/cdna-display/viz/countStream";

self.onmessage = async ({ data }: MessageEvent<{
  file: File; samples: string[]; rows: number; totals: number[];
}>) => {
  try {
    const { file, samples, rows, totals } = data;
    self.postMessage({ summary: await summarizeCounts(file, samples, rows, totals) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
