import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { collectCounts, countCheckpoint, expectDemoCounts } from "./downloads";
import { resolve } from "node:path";

async function save(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const file = await download.path();
  if (!file) throw new Error("Download did not complete");
  return { name: download.suggestedFilename(), bytes: await readFile(file) };
}
test("plain and gzip inputs download identical t6 CSVs without analysis or charts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const raw = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"));
  let first: Buffer | undefined;
  for (const compressed of [false, true]) {
    await page.goto("/");
    await page.getByRole("button", { name: /Try with demo data/ }).click();
    await expect(page.getByText(/Demo data loaded/)).toBeVisible();
    await page.getByRole("button", { name: "Clear all" }).click();
    const name = compressed ? "sample.fastq.gz" : "sample.fastq";
    await page.locator('input[type="file"][multiple]').setInputFiles({
      name, mimeType: compressed ? "application/gzip" : "text/plain", buffer: compressed ? gzipSync(raw) : raw,
    });
    await expect(page.getByText(name, {exact:true})).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: /Continue to Analyze/ }).click();
    await page.getByRole("button", { name: "Count peptides", exact: true }).click();
    const bytes = await expectDemoCounts(page);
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
  await page.getByRole("button", {name:/Try with demo data/}).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", {name:"Continue", exact:true}).click();
  await page.getByRole("button", {name:/Continue to Analyze/}).click();
  await expect(page.getByText(/Counts only|enrichment|pseudocount|multiple testing/i)).toHaveCount(0);
  await page.getByRole("button", {name:"Count peptides", exact:true}).click();
  const first = await expectDemoCounts(page);
  expect((await collectCounts(page)).bytes.equals(first)).toBe(true);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name:"Clear saved counts"}).click();
  await expect(page.getByRole("button", {name:"Count peptides", exact:true})).toBeEnabled();
  await page.reload();
  await expect(page.getByText("Saved counts on this device")).toHaveCount(0);
});

test("t6 merges gzip shards and recovers a verified CSV without the original FASTQ", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  const raw = await readFile(resolve(import.meta.dirname, "../../../packages/core/test/fixtures/sample_1k.fastq"));
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "second.fastq.gz", mimeType: "application/gzip", buffer: gzipSync(raw),
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  const actual = await expectDemoCounts(page, 2);
  await page.reload();
  await page.getByRole("button", { name: "Resume and verify" }).click();
  const restored = await save(page, page.getByRole("button", { name: "Download recovered counts" }));
  expect(restored.bytes.equals(actual)).toBe(true);
  await expect(page.getByRole("button", {name:"Download recovered QC"})).toHaveCount(0);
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
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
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
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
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
  await page.getByRole("button", { name: /Try with demo data/ }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /Continue to Analyze/ }).click();
  await page.getByRole("button", { name: "Count peptides", exact: true }).click();
  await expectDemoCounts(page);
});
