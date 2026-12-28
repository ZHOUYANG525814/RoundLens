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
