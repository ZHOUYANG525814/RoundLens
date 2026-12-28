import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { resolve } from "node:path";

async function save(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const file = await download.path();
  if (!file) throw new Error("Download did not complete");
  return { name: download.suggestedFilename(), bytes: await readFile(file) };
}
test("plain and gzip inputs give the same compact file and three result views", async ({ page }) => {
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
    await page.getByRole("button", { name: "Run analysis", exact: true }).click();
    const counts = page.getByRole("button", { name: "Download counts", exact:true });
    await expect(counts).toBeVisible();
    const file = await save(page, counts);
    expect(file.name).toMatch(/_Counts\.csv\.gz$/);
    const simple = gunzipSync(file.bytes);
    const master = gunzipSync((await save(page, page.getByRole("button", { name: "Download artifact master" }))).bytes);
    const rows = master.toString("utf8").trimEnd().split("\n");
    const fields = rows[0]!.split(",");
    const wanted = fields.map((_, i) => i).filter(i => fields[i] === "Peptide_Seq" || fields[i]!.startsWith("Count_"));
    expect(wanted).toHaveLength(3);
    const projected = rows.map(row => {
      const fields = row.split(",");
      return wanted.map(i => fields[i]).join(",");
    }).join("\n") + "\n";
    expect(simple.toString("utf8")).toBe(projected);
    if (first) expect(simple.equals(first)).toBe(true);
    else first = simple;
    await expect(page.getByText(/replicate agreement/i)).toHaveCount(0);
    await page.getByLabel("Distribution sample").selectOption({ index: 1 });
    const table = page.getByTestId("count-trajectory");
    await table.locator("tbody button").last().click();
    await expect(table.locator("tbody button").last()).toHaveAttribute("aria-pressed", "true");
    for (const key of ["overview", "distribution", "trajectory"]) {
      const card = page.getByTestId("count-" + key);
      await expect(card.locator("svg[role=img]").first()).toBeVisible();
      if (compressed) continue;
      for (const fmt of ["SVG","PNG"]) {
        const image = await save(page, card.getByRole("button",{name:fmt,exact:true}).first());
        expect(image.name.endsWith("." + fmt.toLowerCase())).toBe(true);
        if (fmt === "SVG") {
          const svg = image.bytes.toString();
          expect(svg).toContain("<svg");
          expect(svg).not.toMatch(/NaN|Infinity/);
        } else {
          expect(image.bytes.readUInt32BE(0)).toBe(0x89504e47);
          expect(image.bytes.readUInt32BE(16)).toBeGreaterThan(200);
        }
      }
    }
  }
  expect(errors).toEqual([]);
});

test("separate files by round retain the full matrix counts", async ({ page }) => {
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
  await page.getByRole("button",{ name: "Run analysis", exact:true }).click();
  const slim = gunzipSync((await save(page,page.getByRole("button",{ name:"Download counts",exact:true }))).bytes);
  const full = gunzipSync((await save(page,page.getByRole("button",{ name:"Download artifact master",exact:true }))).bytes);
  const rows = full.toString("utf8").trimEnd().split("\n");
  const idx = rows[0]!.split(",").map((label,index) => label === "Peptide_Seq" || label.startsWith("Count_") ? index : -1).filter(i => i >= 0);
  expect(idx).toHaveLength(5);
  expect(rows.length).toBeGreaterThan(1);
  const expected = rows.map(row => {
    const values = row.split(",");
    return idx.map(i => values[i]).join(",");
  }).join("\n") + "\n";
  expect(slim.toString("utf8")).toEqual(expected);
});

test("six rapid individual saves followed by the original batch keep the settings file", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", {name:/Try with demo data/}).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await page.getByRole("button", {name:"Continue", exact:true}).click();
  await page.getByRole("button", {name:/Continue to Analyze/}).click();
  await page.getByRole("button", {name:"Run analysis", exact:true}).click();
  await expect(page.getByRole("heading", {name:"Downloads"})).toBeVisible();
  const names: string[] = [];
  page.on("download", d => names.push(d.suggestedFilename()));
  for (const key of ["master", "combination", "runStats", "qcReport", "config", "config"]) {
    await page.getByRole("button", {name:"Download artifact " + key, exact:true}).click();
  }
  await page.getByRole("button", {name:"Download all", exact:true}).click();
  await expect.poll(() => names.length).toBe(11);
  expect(names.slice(6).sort()).toEqual(names.slice(0,5).sort());
  expect(names.slice(6).some(n => n.endsWith("_locked_config.json"))).toBe(true);
});
