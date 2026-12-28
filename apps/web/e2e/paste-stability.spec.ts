import { expect, test, type Locator, type Page } from "@playwright/test";

// Use native paste events. Clipboard APIs require origin permissions on some
// browsers and cannot be assumed on a private HTTP preview.
async function paste(page: Page, target: Locator, text: string) {
  const source = await page.evaluateHandle((text) => {
    const input = document.createElement("textarea");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    return input;
  }, text);
  try {
    await page.keyboard.press("ControlOrMeta+c");
  } finally {
    await source.evaluate((input) => input.remove());
    await source.dispose();
  }
  const pasted = await target.evaluateHandle((el) => {
    const event = { received: false };
    el.addEventListener("paste", (ev) => { event.received = ev.isTrusted; }, { once: true });
    return event;
  });
  await target.press("ControlOrMeta+a");
  await target.press("ControlOrMeta+v");
  expect(await pasted.evaluate((event) => event.received)).toBe(true);
  await pasted.dispose();
}

// Browser translators can detach React's original text nodes. Repeat after
// each state change to catch problems introduced by newly mounted messages.
async function wrapText(page: Page) {
  await page.locator("#root").evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) {
      const item = walker.currentNode as Text;
      if (item.data.trim() &&
          !item.parentElement?.closest("font,textarea,input,script,style,svg,[translate=no]")) {
        texts.push(item);
      }
    }
    for (const text of texts) {
      const font = document.createElement("font");
      font.textContent = text.data;
      text.replaceWith(font);
    }
  });
}

test("translated forms stay editable after repeated paste, stale file completion and navigation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("crash", () => errors.push("page crashed"));
  await page.goto("./");
  const project = page.getByLabel("Project name", { exact: true });
  await expect(project).toBeVisible();
  await wrapText(page);
  await paste(page, project, "Review_01!#");
  await expect(project).toHaveValue("Review_01");

  // Single placeholder for the existing form gate. Never start analysis.
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "empty-design.fastq", mimeType: "text/plain", buffer: Buffer.from("@ui\nN\n+\n!\n"),
  });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  const reference = page.getByPlaceholder(/Paste sequence here/);
  const analyze = page.getByRole("button", { name: "Continue to Analyze" });
  const hint = page.getByText(/^0 nucleotides.*Reference sequence is required/);
  await expect(hint).toBeVisible();
  for (const draft of [">first\n>second", ">one\n>two\n>three"]) {
    await wrapText(page);
    await paste(page, reference, draft);
    await expect(reference).toHaveValue(draft);
    await expect(page.getByText(/FASTA input must contain a single record/).first()).toBeVisible();
    await expect(analyze).toBeDisabled();
    await wrapText(page);
    await reference.fill("");
    await expect(hint).toBeVisible();
    await expect(reference).toBeEditable();
  }

  // Delay the actual completion of this one file, without timers, network
  // dependencies or globally overriding File.prototype.
  const finish = await page.locator('input[accept=".fasta,.fa,.txt"]').evaluateHandle((el: HTMLInputElement) => {
    const transfer = new DataTransfer();
    const file = new File(["N"], "pending.txt", { type: "text/plain" });
    let complete!: (s: string) => void;
    const pending = new Promise<string>((resolve) => { complete = resolve; });
    transfer.items.add(file);
    el.files = transfer.files;
    el.files[0]!.text = () => pending;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return () => complete("N");
  });
  await expect(page.getByText("Reading reference file…")).toBeVisible();
  await wrapText(page);
  const draft = "N".repeat(64);
  await paste(page, reference, draft);
  await expect(reference).toHaveValue(draft);
  await finish.evaluate((complete) => complete());
  await finish.dispose();
  await expect(page.getByText("64 nucleotides", { exact: true })).toBeVisible();
  await expect(analyze).toBeDisabled();
  await wrapText(page);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(project).toHaveValue("Review_01");
  await next.click();
  await expect(reference).toHaveValue(draft);
  await expect(reference).toBeEditable();
  await wrapText(page);
  await page.getByRole("button", { name: "Nanopore", exact: true }).click();
  await expect(page.getByRole("button", { name: "Load demo" })).toBeVisible();
  await page.getByRole("button", { name: /Next-generation sequencing/ }).click();
  await expect(page.getByRole("heading", { name: "RoundLens", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Pipeline progress" })).toBeVisible();
  await expect(reference).toHaveValue(draft);
  expect(errors).toEqual([]);
});

test("translated NGS form preserves invalid DNA drafts, blocks silent primer truncation and recovers", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Try with demo data" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const reference = page.getByPlaceholder(/Paste sequence here/);
  const next = page.getByRole("button", { name: "Continue to Analyze" });
  const original = await reference.inputValue();
  await wrapText(page);
  const invalid = original.slice(0, 36) + "R-" + original.slice(36);
  await paste(page, reference, invalid);
  await expect(reference).toHaveValue(invalid);
  await expect(page.getByText(/unsupported characters/).first()).toBeVisible();
  await expect(next).toBeDisabled();
  await wrapText(page);
  await paste(page, reference, ">reference\n" + original.toLowerCase());
  await expect(reference).toHaveValue(original);
  await expect(next).toBeEnabled();
  const primer = page.getByPlaceholder("e.g. AAACTTTAAGAAGGAGATATACAT").first();
  const saved = await primer.inputValue();
  for (const bad of [saved + "?", "G".repeat(101)]) {
    await paste(page, primer, bad);
    await expect(primer).toHaveValue(bad);
    await expect(next).toBeDisabled();
    await wrapText(page);
  }
  await paste(page, primer, saved.slice(0, 4) + " " + saved.slice(4).toLowerCase());
  await expect(primer).toHaveValue(saved);
  await expect(next).toBeEnabled();
  const file = page.locator('input[accept=".fasta,.fa,.txt"]');
  await file.setInputFiles({ name: "invalid.fa", mimeType: "text/plain", buffer: Buffer.from(invalid) });
  await expect(reference).toHaveValue(invalid);
  await expect(next).toBeDisabled();
  await file.setInputFiles({ name: "large.fa", mimeType: "text/plain", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
  await expect(page.getByText(/exceeds 2 MiB/)).toBeVisible();
  await expect(next).toBeDisabled();
  await paste(page, reference, original);
  await expect(next).toBeEnabled();
  expect(errors).toEqual([]);
});

test("translated Nanopore reference refuses malformed FASTA and recovers on a valid paste", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Nanopore" }).click();
  await page.getByRole("button", { name: "Load demo" }).click();
  await page.getByRole("button", { name: "Continue to Design" }).click();
  const ref = page.getByPlaceholder(/Amplicon reference/);
  const original = await ref.inputValue();
  const next = page.getByRole("button", { name: "Continue to Analyze" });
  for (const bad of [original + "!", ">first\n" + original + "\n>second\nACGT"]) {
    await wrapText(page);
    await paste(page, ref, bad);
    await expect(ref).toHaveValue(bad);
    await expect(next).toBeDisabled();
  }
  await wrapText(page);
  await paste(page, ref, ">one\n" + original.toLowerCase());
  await expect(next).toBeEnabled();
  expect(errors).toEqual([]);
});

test("bad files never enter pooled counts and demo replacement clears stale errors after translation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("Project name", { exact: true }).fill("invalid_files");
  await wrapText(page);
  const files = page.locator('input[type="file"][multiple]');
  await files.setInputFiles([
    ["empty.fastq", ""], ["wrong.txt", "abc"], ["truncated.fq", "@r\nACGT\n+\nIII\n"],
    ["fake.fastq.gz", "not gzip"], ["wrong.fastq", ">fasta\nACGT\n"],
  ].map(([name, content]) => ({ name: name!, mimeType: "application/octet-stream", buffer: Buffer.from(content!) })));
  await expect(page.getByText("5 files had issues:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await wrapText(page);
  await page.locator('input[type="file"][accept*="application/json"]').setInputFiles({
    name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{"),
  });
  await expect(page.getByText(/not valid JSON/)).toBeVisible();
  await wrapText(page);
  await page.getByRole("button", { name: "Try with demo data" }).click();
  await expect(page.getByText(/Demo data loaded/)).toBeVisible();
  await expect(page.getByText(/files had issues|not valid JSON/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});
