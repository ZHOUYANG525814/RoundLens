import { expect, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export async function collectFiveDownloads(page: Page, individual: boolean): Promise<Map<string, Buffer>> {
  const downloads: Download[] = [];
  const listener = (download: Download) => downloads.push(download);
  page.on("download", listener);
  try {
    if (individual) {
      for (const artifact of ["master", "combination", "runStats", "qcReport", "config"]) {
        await page.getByRole("button", { name: `Download artifact ${artifact}`, exact: true }).click();
      }
    } else {
      await page.getByRole("button", { name: "Download all", exact: true }).click();
    }
    await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(5);
    const files = new Map<string, Buffer>();
    for (const download of downloads) {
      const path = await download.path();
      if (!path) throw new Error(`Browser did not retain ${download.suggestedFilename()}.`);
      files.set(download.suggestedFilename(), await readFile(path));
    }
    return files;
  } finally {
    page.off("download", listener);
  }
}

// Keep parity, cancellation and recovery tests on the original golden inputs,
// independent of the four-round teaching example.
export async function loadParityFixture(page: Page) {
  const { parse } = await import("yaml");
  const folder = new URL("../../../packages/core/test/fixtures/", import.meta.url);
  const primers = parse(await readFile(new URL("primers.yaml", folder), "utf8"));
  const rounds = Object.keys(primers.rounds).map(name => {
    const r = primers.rounds[name];
    return { name, fwPrimer: r.fw_primer, rvPrimer: r.rv_primer, cdsStart: r.cds_start, cdsEnd: r.cds_end, expectedFileNames: [] };
  });
  const config = {
    project: "parity", schemaVersion: "cdna-display-config/v2", calculationModel: "rpm-pseudocount-v1",
    pseudocountUnit: "RPM", pipelineMode: "multiplexed", rounds,
    sources: { expectedFileNames: ["sample_1k.fastq"] },
    reference: rounds.map(r => r.fwPrimer + "A".repeat(r.cdsEnd) + "CAATCGATCGATCGATCGATGC").join("NNNNN"),
    fixedSafeguards: { adaptivePrimerMatching: true },
    settings: { filterStop: true, useWasm: true, minMeanPhred: 20, minMeanPhredCds: 20, pseudocount: 0.5 },
  };
  await page.locator('input[type="file"][accept*="application/json"]').setInputFiles({
    name: "parity.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(config)),
  });
  await expect(page.getByText(/Project config imported/)).toBeVisible();
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "sample_1k.fastq", mimeType: "text/plain", buffer: await readFile(new URL("sample_1k.fastq", folder)),
  });
  await expect(page.getByRole("button", { name: "Remove sample_1k.fastq" })).toBeVisible();
}

// The count CSV is available independently of the optional visual summary.
export async function collectCounts(page: Page) {
  const button = page.getByRole("button", { name: "Download counts", exact: true });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Download/i })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Download report", exact: true })).toBeVisible();
  await expect(page.locator('[data-testid="count-trajectory"], [aria-label="Reference label"]')).toHaveCount(0);
  await expect(page.getByText(/enrichment|trajectory|pseudocount|FDR/i)).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const name = download.suggestedFilename();
  expect(name).toMatch(/_Counts\.csv$/);
  const bytes = await readFile(await download.path());
  return { name, bytes };
}

export async function countCheckpoint(page: Page, inputName?: string) {
  const state = await page.evaluate(async (source) => {
    const root = await navigator.storage.getDirectory();
    for await (const [name] of root.entries()) {
      if (!name.startsWith("rl-ngs-t6-")) continue;
      const dir = await root.getDirectoryHandle(name);
      const f = await (await dir.getFileHandle("state.json")).getFile();
      const body = JSON.parse(await f.text()).body;
      if (!source || body.includes(JSON.stringify(source))) return JSON.parse(body);
    }
    throw Error("Missing t6 checkpoint");
  }, inputName);
  expect(state.protocol).toBe("roundlens-fastq-t6/v2");
  expect(state.stats.summary).toBeUndefined();
  expect(state.stats.zeros).toBeUndefined();
  expect(state.stats.qc.statistical_model).toBeUndefined();
  expect(state.next).toBe(state.stats.partitions);
  expect(state.check).toEqual(state.stats.samples.map((n: string) => state.stats.qc.rounds[n].passed_qc));
  return state;
}

export async function expectParityCounts(page: Page, copies = 1) {
  const { bytes } = await collectCounts(page);
  const golden = await readFile(new URL("../../../packages/core/test/fixtures/golden/Master_Enrichment_Matrix.csv", import.meta.url), "utf8");
  const [header, ...rows] = bytes.toString().trimEnd().split("\n");
  const [original, ...reference] = golden.trimEnd().split(/\r?\n/);
  const indices = original!.split(",").flatMap((key, i) => key.startsWith("Count_") ? [i] : []);
  expect(indices).toHaveLength(2);
  expect(header).toBe("Peptide_Seq,Count_Round_0,Count_Round_1");
  expect(rows.sort()).toEqual(reference.map(line => {
    const cells = line.split(",");
    return [cells[0], ...indices.map(i => Number(cells[i]) * copies)].join(",");
  }).sort());
  return bytes;
}
