// Optional UI regression test for the disposable database in verify-profiles.cjs.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
module.exports = async function verifyDialog(base, token, otherToken) {
  const browser = await chromium.launch({
    channel: process.env.TEST_BROWSER || undefined,
  });
  try {
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width: 1280, height: 800 },
    });
    page.setDefaultTimeout(7000);
    await page
      .context()
      .addCookies([{ name: "authjs.session-token", value: token, url: base }]);
    await page.goto(base);
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    await button("Household").click();
    await button("Choose icon for Gift").click();
    const savedIcon = page.waitForResponse((response) =>
      response.url().endsWith("/category-icon"),
    );
    await button("Gift").click();
    assert.equal((await savedIcon).status(), 200);
    await page.locator("dialog").waitFor({state:"hidden"});
    await button("Expenses").click();
    await page.locator(".record .lucide-gift").waitFor();
    await button(/Import CSV & inbox/).click();
    await button("Import CSV").click();
    const dialog = page.getByRole("dialog");
    async function fit() {
      for (const [width, height] of [
        [1280, 800],
        [375, 667],
        [320, 580],
      ]) {
        await page.setViewportSize({ width, height });
        const rect = await dialog.boundingBox();
        assert.ok(rect.width <= width && rect.height <= height);
        if (width > 900) assert.ok(rect.width >= 820);
        assert.ok(
          await dialog
            .locator(".csvBody")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        );
        const footer = await dialog.locator("footer").boundingBox();
        assert.ok(footer.y + footer.height <= height);
      }
    }
    await fit();
    await dialog.getByRole("combobox", { name: "Account", exact: true })
      .selectOption({ label: "+ New account" });
    await page.getByPlaceholder("Everyday Visa").fill("Test Visa");
    const file = {
      name: "test.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Date,Description,Amount\n" +
          Array.from(
            { length: 10 },
            (_, i) => "2026-03-10,Sobeys #" + i + ",-8.45",
          ).join("\n"),
      ),
    };
    const upload = () => dialog.locator("input[type=file]").setInputFiles(file);
    await upload();
    await button("Match columns").click();
    await fit();
    await button("Preview transactions").click();
    await fit();
    await button("Next").click();
    await dialog.getByText("Sobeys #9").waitFor();
    await button("Import 10 transactions").click();
    await dialog.waitFor({ state: "hidden" });
    await button("Rename account").click();
    await dialog.getByLabel("Account name").fill("Renamed Visa");
    await button("Save name").click();
    await dialog.waitFor({ state: "hidden" });
    await button("Import CSV").click();
    const selector = dialog.getByRole("combobox", {
      name: "Account",
      exact: true,
    });
    assert.equal(
      await selector.locator("option:checked").innerText(),
      "Renamed Visa",
    );
    assert.equal(await dialog.getByRole("textbox").count(), 0);
    await selector.selectOption({ label: "+ New account" });
    await dialog.getByLabel("Account name").waitFor();
    assert.equal(await selector.count(), 0);
    await button("Use a saved account").click();
    await upload();
    await button("Preview transactions").click();
    await button("Save settings").waitFor();
    await button("Edit columns").click();
    await button("Back").click();
    await button("Cancel").click();
    await button("Household expenses").click();
    const purchase = page
      .locator("button.record")
      .filter({ hasText: "Groceries" });
    assert.match(await purchase.locator(".expense-credit").innerText(), /140\.00/);
    assert.match(await purchase.innerText(), /You’re owed.*70\.00/);
    const other = await browser.newPage();
    await other.context().addCookies([
      { name: "authjs.session-token", value: otherToken, url: base },
    ]);
    await other.goto(base);
    await other.getByRole("button", { name: "Expenses", exact: true }).click();
    await other.locator(".record .lucide-gift").waitFor();
    const otherPurchase = other.locator("button.record").filter({ hasText: "Groceries" });
    assert.match(await otherPurchase.locator(".expense-debit").innerText(), /140\.00/);
    assert.match(await otherPurchase.innerText(), /You owe.*70\.00/);
    await otherPurchase.click();
    await other.getByRole("dialog").waitFor();
    assert.equal(await other.getByText(/Linked statement/).count(), 0);
    await other.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(await page.locator(".row .copy, .row [aria-label='Matched to a statement transaction']").count(), 0);
    await purchase.click();
    await dialog.getByText(/Linked statement/).waitFor();
    assert.match(await dialog.innerText(), /Store.*200\.00/);
    assert.equal(await dialog.locator("input:focus").count(), 0);
    const privacy = button("Statement privacy");
    const tip = dialog.getByText("Only visible to you", { exact: true });
    assert.equal(await tip.isVisible(), false);
    await privacy.hover();
    await tip.waitFor();
    await page.mouse.move(0, 0);
    await tip.waitFor({ state: "hidden" });
    await privacy.tap();
    await tip.waitFor();
    await privacy.press("Escape");
    await tip.waitFor({ state: "hidden" });
    await button("Duplicate").click();
    await page.getByRole("dialog", {name:"Duplicate expense"}).waitFor();
    assert.equal(await dialog.getByText(/Linked statement/).count(), 0);
    await button("Close").click();
    await purchase.click();
    await button("Delete").click();
    const deleted = page.waitForResponse(
      (r) =>
        r.request().method() === "DELETE" && r.url().includes("/api/expenses/"),
    );
    await button("Confirm deletion").click();
    assert.equal((await deleted).status(), 204);
    await dialog.waitFor({ state: "hidden" });
    await purchase.waitFor({ state: "detached" });
    await otherPurchase.waitFor({ state: "detached", timeout: 9000 });
    await other.close();
    console.log("Confirmed expense deletion synced to the other account without reloading");
    console.log(
      "Desktop and mobile CSV import, pagination, saved settings and duplicates passed",
    );
  } finally {
    await browser.close();
  }
};
