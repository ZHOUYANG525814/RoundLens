import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { gzipSync } from "node:zlib";
import { collectCounts, countCheckpoint, loadParityFixture, expectParityCounts } from "./downloads";
import { resolve } from "node:path";

async function save(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const file = await download.path();
  if (!file) throw new Error("Download did not complete");
  return { name: download.suggestedFilename(), bytes: await readFile(file) };
}
test("plain and gzip inputs download identical t6 CSVs with unchanged integer counts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const raw = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"));
  let first: Buffer | undefined;
  for (const compressed of [false, true]) {
    await page.goto("/");
    await loadParityFixture(page);
    await page.getByRole("button", { name: "Clear all" }).click();
    const name = compressed ? "sample.fastq.gz" : "sample.fastq";
    await page.locator('input[type="file"][multiple]').setInputFiles({
      name, mimeType: compressed ? "application/gzip" : "text/plain", buffer: compressed ? gzipSync(raw) : raw,
    });
    await expect(page.getByRole("button", { name: "Remove " + name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: /Continue to Analyze/ }).click();
    await page.getByRole("button", { name: "Count peptides", exact: true }).click();
    const bytes = await expectParityCounts(page);
    const state = await countCheckpoint(page, name);
    expect(state.size).toBe(bytes.length);
    if (first) expect(bytes.equals(first)).toBe(true);
    else first = bytes;
  }
  expect(errors).toEqual([]);
});

test("separate files by round preserve round order and every column total", async ({ page }) => {
  const root = resolve(import.meta.dirname, "../../../../mock_data");
  const { existsSync } = await import("node:fs");
  const example = resolve(root, "NGS/per_round/tiny_1k");
  test.skip(!existsSync(example), "Local compatibility fixtures are outside the public repository.");
  await page.goto("/");
  await page.locator('input[type="file"][accept*="application/json"]').setInputFiles(
    resolve(root, "FIXED_CONFIG/NGS_PER_ROUND_FIXED_CONFIG.json")
  );
  await expect(page.getByText(/(?:Project|Locked) config imported/i)).toBeVisible();
  const files = page.locator('input[type="file"][multiple]');
  await expect(files).toHaveCount(4);
  for (let i = 0; i < 4; i++) await files.nth(i).setInputFiles(resolve(example, "Round_" + i, "shard_01.fastq"));
  await page.getByRole("button",{ name: "Continue", exact:true }).click();
  await page.getByRole("button",{ name: /Continue to Analyze/ }).click();
  await page.getByRole("button",{ name: "Count peptides", exact:true }).click();
  const { bytes } = await collectCounts(page);
  const [header, ...rows] = bytes.toString().trimEnd().split("\n");
  expect(header).toBe("Peptide_Seq,Count_Round_0,Count_Round_1,Count_Round_2,Count_Round_3");
  expect(rows.length).toBeGreaterThan(0);
  const state = await countCheckpoint(page);
  expect(rows).toHaveLength(state.stats.rows);
  const totals = [0, 0, 0, 0];
  const ids = new Set<string>();
  for (const row of rows) {
    const [id, ...values] = row.split(",");
    ids.add(id!);
    expect(values).toHaveLength(4);
    values.forEach((v,i) => {
      expect(v).toMatch(/^\d+$/);
      totals[i] += Number(v);
    });
  }
  expect(ids.size).toBe(rows.length);
  expect(totals).toEqual(state.check);
});

test("there is no analysis switch and clearing a saved CSV returns to counting", async ({ page }) => {
  await page.goto("/");
  await loadParityFixture(page);
  await page.getByRole("button", {name:"Continue", exact:true}).click();
  await page.getByRole("button", {name:/Continue to Analyze/}).click();
  await expect(page.getByText(/Counts only|enrichment|pseudocount|multiple testing/i)).toHaveCount(0);
  await page.getByRole("button", {name:"Count peptides", exact:true}).click();
  const first = await expectParityCounts(page);
  expect((await collectCounts(page)).bytes.equals(first)).toBe(true);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name:"Clear saved counts"}).click();
  await expect(page.getByRole("button", {name:"Count peptides", exact:true})).toBeEnabled();
  await page.reload();
  await expect(page.getByText("Saved counts on this device")).toHaveCount(0);
});

test("t6 merges gzip shards and recovers a verified CSV without the original FASTQ", async ({ page }) => {
  await page.goto("/");
  await loadParityFixture(page);
  const raw = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"));
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "second.fastq.gz", mimeType: "application/gzip", buffer: gzipSync(raw),
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  const actual = await expectParityCounts(page, 2);
  await page.reload();
  await page.getByRole("button", { name: "Resume and verify" }).click();
  const restored = await save(page, page.getByRole("button", { name: "Download recovered counts" }));
  expect(restored.bytes.equals(actual)).toBe(true);
  const report = await save(page, page.getByRole("button", { name: "Download recovered report" }));
  const document = strFromU8(unzipSync(report.bytes)["word/document.xml"]!);
  expect(document).toContain("parity");
  expect(document).toContain("2 FASTQ files");
  expect(document).toContain("1 gzip compressed");
  expect(document).toContain("1,816");
  expect(document).not.toContain("second.fastq.gz");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Clear saved counts" }).click();
  await expect(page.getByText("Saved counts on this device")).toHaveCount(0);
});

test("t6 resumes an interrupted batch and refuses altered checkpoint bytes", async ({ page }) => {
  // Interrupt cleanup after the first committed batch. A real worker must
  // pick up the remaining partitions, including any surviving stale bins.
  await page.route(/\/cdna\.worker[.-].*/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `
      const originalRemove = FileSystemDirectoryHandle.prototype.removeEntry;
      FileSystemDirectoryHandle.prototype.removeEntry = function (name, options) {
        if (name === "p0") throw Error("Simulated cleanup interruption");
        return originalRemove.call(this, name, options);
      };
    ` + await response.text() });
  }, { times: 1 });
  await page.goto("/");
  await loadParityFixture(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Simulated cleanup interruption");
  await page.reload();
  await expect(page.getByText(/16\/256 partitions/)).toBeVisible();

  async function writeToCsv(append: boolean) {
    await page.evaluate(async append => {
      const root = await navigator.storage.getDirectory();
      for await (const [name] of root.entries()) {
        if (!name.startsWith("rl-ngs-t6-")) continue;
        const dir = await root.getDirectoryHandle(name);
        const file = await dir.getFileHandle("counts.csv");
        const size = (await file.getFile()).size;
        const out = await file.createWritable({ keepExistingData: true });
        await out.seek(append ? size : 0);
        await out.write("X");
        await out.close();
        return;
      }
      throw Error("Missing test workspace");
    }, append);
  }

  // Exercise compatibility with a partially written v1 workspace. Its
  // display metadata must be ignored and omitted at the next checkpoint.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const [name] of root.entries()) {
      if (!name.startsWith("rl-ngs-t6-")) continue;
      const dir = await root.getDirectoryHandle(name);
      const handle = await dir.getFileHandle("state.json");
      const old = JSON.parse(JSON.parse(await (await handle.getFile()).text()).body);
      old.protocol = "roundlens-fastq-t6/v1";
      old.stats.summary = { top: [], columns: [] };
      old.stats.zeros = 0;
      const body = JSON.stringify(old);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
      const sha = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
      const output = await handle.createWritable();
      await output.write(JSON.stringify({ body, sha }));
      await output.close();
      return;
    }
    throw Error("Missing checkpoint");
  });
  await writeToCsv(true);
  await page.getByRole("button", { name: "Resume and verify" }).click();
  const result = await save(page, page.getByRole("button", { name: "Download recovered counts" }));
  const golden = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/golden/Master_Enrichment_Matrix.csv"), "utf8");
  const expected = golden.trimEnd().split(/\r?\n/).map(row => {
    const cells = row.split(",");
    return [cells[0], cells[3], cells[4]].join(",");
  });
  expect(result.bytes.toString().trimEnd().split("\n").sort()).toEqual(expected.sort());
  await countCheckpoint(page);
  await writeToCsv(false);
  await page.getByRole("button", { name: "Resume and verify" }).click();
  await expect(page.getByText("Damaged checkpoint CSV")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download recovered counts" })).toHaveCount(0);
});

test("t6 fails closed on exhausted local space and never falls back to analysis", async ({ page }) => {
  await page.route(/\/cdna\.worker[.-].*/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body:
      "navigator.storage.estimate = async () => ({ quota: 100, usage: 99 });\n" + await response.text() });
  }, { times: 1 });
  await page.goto("/");
  await loadParityFixture(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Insufficient quota");
  await expect(page.getByRole("button", { name: "Download counts" })).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const [name] of root.entries()) if (name.startsWith("rl-ngs-t6-")) return false;
    return true;
  })).toBe(true);
  await expect(page.getByRole("button", { name: /^(Download|Run analysis)/ })).toHaveCount(0);
  await expect(page.getByRole("navigation", {name:"Pipeline progress"}).getByRole("button", {name:/Results/})).toBeDisabled();
  await page.reload();
  await loadParityFixture(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  await expectParityCounts(page);
});

async function runTeachingDemo(page: Page) {
  await page.goto("/");
  for (const name of ["Try with demo data", "Continue", "Continue to Analyze", "Count peptides"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  await expect(page.getByTestId("count-funnel")).toBeVisible();
}

test("four-round demo shows a numeric table and two exportable charts with counts matching the CSV and QC", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await runTeachingDemo(page);
  const { bytes } = await collectCounts(page);
  const rows = bytes.toString().trimEnd().split("\n").slice(1).map(row => row.split(",").slice(1).map(Number));
  const state = await countCheckpoint(page);
  expect(state.check).toEqual([874, 894, 892, 936]);
  expect(rows).toHaveLength(491);
  const panel = page.getByRole("region", { name: "Visual summary" });
  await expect(panel.getByRole("heading")).toHaveText(["Descriptive statistics", "Quality control flow", "Count distribution"]);
  const overview = page.getByTestId("count-overview");
  await expect(overview.locator("svg")).toHaveCount(0);
  await expect(overview.locator("dd")).toHaveText(["4,066", "200", "3,596", "88.44%"]);
  const flow = page.getByTestId("count-funnel");
  await expect(flow).toContainText("Total reads · 4,066");
  await expect(flow).toContainText("Unassigned · 200");
  await expect(flow).toContainText("Low read quality · 120");
  await expect(flow).toContainText("No forward anchor · 80");
  await expect(flow).not.toContainText("Barcode mismatch");
  const distribution = page.getByTestId("count-distribution");
  for (let i = 0; i < 4; i++) {
    const round = "Round_" + i;
    const col = rows.map(r => r[i]!).filter(n => n > 0);
    const total = col.reduce((sum, n) => sum + n, 0);
    expect(total).toBe(state.check[i]);
    const stats = overview.locator("tbody tr").nth(i);
    const assigned = [946, 963, 958, 999][i]!;
    const singletons = col.filter(n => n === 1).length;
    const share = Number((singletons * 100 / col.length).toFixed(2)) + "%";
    await expect(stats.locator("th,td")).toHaveText([
      round, String(assigned), String(assigned - total), String(total), Number((total * 100 / assigned).toFixed(2)) + "%",
    ]);
    for (const label of [`Passed · ${total}`, `Truncated read · ${30 - i*4}`, `Low coding-region quality · ${24 - i*2}`, `Stop codon · ${18 + i*3}`]) {
      await expect(flow.locator("svg text")).toContainText([round + " · " + label]);
    }
    await distribution.getByLabel("Distribution round").selectOption(String(i));
    await expect(distribution.locator("svg > g").first().locator("text")).toHaveText(["1", String(singletons), share]);
    const bins = await distribution.locator("svg > g").evaluateAll(groups =>
      groups.map(g => Number(g.querySelectorAll("text")[1]!.textContent)));
    expect(bins.reduce((sum, n) => sum + n, 0)).toBe(col.length);
  }
  for (const id of ["count-funnel", "count-distribution"]) {
    const card = page.getByTestId(id);
    const svg = await save(page, card.getByRole("button", { name: "SVG", exact: true }));
    expect(svg.bytes.toString()).toContain("Round_3");
    const png = await save(page, card.getByRole("button", { name: "PNG", exact: true }));
    expect(png.bytes.subarray(1, 4).toString()).toBe("PNG");
    expect(png.bytes.readUInt32BE(16)).toBeGreaterThan(900);
  }
  expect(errors).toEqual([]);
});

test("summary failure leaves flow and download usable and supports retry", async ({ page }) => {
  await page.route(/countSummary\.worker[.-]/, route => route.fulfill({
    contentType: "application/javascript", body: 'self.onmessage = () => self.postMessage({ error: "Summary interrupted" })',
  }), { times: 1 });
  await runTeachingDemo(page);
  await expect(page.getByRole("alert")).toContainText("Summary interrupted");
  await expect(page.getByTestId("count-funnel")).toContainText("Total reads · 4,066");
  const before = await collectCounts(page);
  await page.getByRole("button", { name: "Retry distribution" }).click();
  await expect(page.getByTestId("count-distribution")).toBeVisible();
  expect((await collectCounts(page)).bytes.equals(before.bytes)).toBe(true);
});

test("large CSVs defer the summary, allow cancellation and keep the flow visible", async ({ page }) => {
  // Simulate only the UI's size gate. The real worker still receives and
  // verifies the original demo file via structured clone.
  await page.addInitScript(() => {
    const size = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!.get!;
    Object.defineProperty(File.prototype, "size", {
      get() { return this.name === "counts.csv" ? 17 * 1024 * 1024 : size.call(this); },
    });
  });
  await page.route(/countSummary\.worker[.-]/, route => route.fulfill({
    contentType: "application/javascript", body: "self.onmessage = () => {}",
  }), { times: 1 });
  await runTeachingDemo(page);
  const start = page.getByRole("button", { name: "Generate distribution" });
  await expect(start).toBeVisible();
  await expect(page.getByTestId("count-overview")).toBeVisible();
  await expect(page.getByTestId("count-distribution")).toHaveCount(0);
  const held = page.waitForResponse(/countSummary\.worker[.-]/);
  await start.click();
  await held;
  await page.getByRole("button", { name: "Cancel distribution" }).click();
  await expect(page.getByTestId("count-funnel")).toContainText("Total reads · 4,066");
  await start.click();
  await expect(page.getByTestId("count-distribution")).toBeVisible();
});

test("editable report follows non-default filters, persists across reload and ignores a different draft", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try with demo data" }).click();
  await page.getByLabel("Project name", { exact: true }).fill("paper_trial");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue to Analyze" }).click();
  await page.getByText("Advanced settings", { exact: true }).click();
  await page.getByRole("spinbutton", { name: "Minimum mean read quality (Phred score)", exact: true }).fill("18");
  await page.getByRole("spinbutton", { name: "Minimum mean coding sequence quality (Phred score)", exact: true }).fill("23");
  await page.getByRole("checkbox", { name: "Discard reads with a stop codon" }).uncheck();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  const report = await save(page, page.getByRole("button", { name: "Download report", exact: true }));
  expect(report.name).toBe("paper_trial_Methods.docx");
  const parts = unzipSync(report.bytes);
  expect(Object.keys(parts).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  const document = strFromU8(parts["word/document.xml"]!);
  for (const text of ["Methods draft", "paper_trial", "Synthetic demo data", "GTCAATGCCTAGAGGCTCAGATCG",
    "4,066", "3,686", "below 18", "below 23", "stop codon were retained", "positions 1 to 36", "roundlens-fastq-t6/v2"]) {
    expect(document).toContain(text);
  }
  expect(document).not.toMatch(/synthetic_four_rounds.fastq|driveToken|pseudocount|undefined|NaN/);
  await page.reload();
  await page.getByLabel("Project name", { exact: true }).fill("unrelated_draft");
  await page.getByRole("button", { name: "Resume and verify" }).click();
  const recovered = await save(page, page.getByRole("button", { name: "Download recovered report" }));
  expect(strFromU8(unzipSync(recovered.bytes)["word/document.xml"]!)).toBe(document);
});
