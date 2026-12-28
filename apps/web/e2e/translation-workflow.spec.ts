import { expect, test, type Page } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { collectFiveDownloads } from "./downloads";

// Translators may detach a text node and insert translated markup in its place.
// Reproduce that DOM change offline, including a few strings observed in real
// translated sessions. Keep controls, charts and translation opt-outs intact.
async function translateVisiblePage(page: Page) {
  await page.locator("#root").evaluate((root) => {
    const translated = new Map([
      ["Round_1", "第一轮"],
      ["YRLCGQVPQHLKTGAYSRN", "YRLCGQVPQHKTGAYSRN"],
      ["Discard", "丢弃"],
    ]);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.trim() && !node.parentElement?.closest("font, input, textarea, script, style, svg, [translate=no]")) {
        nodes.push(node);
      }
    }
    for (const node of nodes) {
      const font = document.createElement("font");
      font.textContent = translated.get(node.data) ?? node.data;
      node.replaceWith(font);
    }
  });
}

test("NGS retains translated controls and original results when inputs and analysis settings change", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Try with demo data" }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await translateVisiblePage(page);
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "second.fastq", mimeType: "text/plain", buffer: Buffer.from("@r\nACGT\n+\nIIII\n"),
  });
  await expect(page.getByText("second.fastq", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove second.fastq" }).click();
  await expect(page.getByText("second.fastq", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const end = page.getByRole("spinbutton", { name: /Coding sequence end/ }).first();
  const saved = await end.inputValue();
  const next = page.getByRole("button", { name: "Continue to Analyze" });
  await translateVisiblePage(page);
  await end.fill("");
  await expect(next).toBeDisabled();
  await end.fill(saved);
  await next.click();
  await page.getByText("Advanced settings", { exact: true }).click();
  await translateVisiblePage(page);
  await page.getByRole("spinbutton", { name: "Minimum mean read quality (Phred score)", exact: true }).fill("19");
  await page.getByRole("checkbox", { name: "Discard reads with a stop codon" }).uncheck();
  const summary = page.getByRole("heading", { name: "Quality control and enrichment settings" }).locator("..");
  await expect(summary.getByText("19", { exact: true })).toBeVisible();
  await expect(summary.getByText("Keep", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Discard reads with a stop codon" }).check();
  await page.getByRole("spinbutton", { name: "Minimum mean read quality (Phred score)", exact: true }).fill("20");
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible();
  const round = page.getByRole("cell", { name: "Round_1", exact: true }).first();
  // The old summary used enrichment order. Track the same fixture explicitly
  // irrespective of whether it appears among the ten final-count rows.
  await page.getByText("Compare with a reference (optional)", { exact: true }).click();
  await page.getByRole("textbox", { name: "Reference label" }).fill("YRLCGQVPQHLKTGAYSRN");
  await page.getByRole("button", { name: "Show reference", exact: true }).click();
  const peptide = page.getByRole("cell", { name: "YRLCGQVPQHLKTGAYSRN", exact: true }).first();
  await expect(peptide).toBeVisible();
  await translateVisiblePage(page);
  await expect(round).toBeVisible();
  await expect(peptide).toBeVisible();
  await expect(peptide).toContainText("YRLCGQVPQHLKTGAYSRN");
  const files = await collectFiveDownloads(page, browserName === "webkit");
  const master = gunzipSync(files.get("test_ngs_demo_Master_Enrichment_Matrix.csv.gz")!);
  expect(master.equals(gunzipSync(files.get("test_ngs_demo_Combination_Enrichment_Matrix.csv.gz")!))).toBe(true);
  expect(master.toString("utf8").split("\n")[0]).toContain("FDR_q_Round_1_vs_Round_0");
  expect(errors).toEqual([]);
});

test("Nanopore can edit a translated design, run, toggle quality details and export", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Nanopore" }).click();
  await page.getByRole("button", { name: "Load demo" }).click();
  await page.getByRole("button", { name: "Continue to Design" }).click();
  const reference = page.getByPlaceholder(/Amplicon reference/);
  const saved = await reference.inputValue();
  const next = page.getByRole("button", { name: "Continue to Analyze" });
  await translateVisiblePage(page);
  await reference.fill("");
  await expect(next).toBeDisabled();
  await reference.fill(saved);
  await next.click();
  await translateVisiblePage(page);
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  const quality = page.getByRole("button", { name: /Quality checks, sequence changes and audit tables/ });
  await expect(quality).toBeVisible();
  await translateVisiblePage(page);
  await quality.click();
  await expect(quality).toHaveAttribute("aria-expanded", "true");
  await translateVisiblePage(page);
  await quality.click();
  await expect(quality).toHaveAttribute("aria-expanded", "false");
  const methods = page.getByRole("button", { name: /Methods & column reference/ });
  await methods.click();
  await expect(methods).toHaveAttribute("aria-expanded", "true");
  const files = await collectFiveDownloads(page, browserName === "webkit");
  const master = gunzipSync(files.get("Nanopore_targeted_demo_Master_Enrichment_Matrix.csv.gz")!);
  expect(master.toString("utf8").split("\n")[0]).toContain("Score_Eligible");
  const combinations = gunzipSync(files.get("Nanopore_targeted_demo_Combination_Enrichment_Matrix.csv.gz")!);
  expect(combinations.toString("utf8").split("\n")[0]).toContain("FDR_q_Round 2_vs_Round 0");
  expect(errors).toEqual([]);
});
