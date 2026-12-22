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
    await page.clock.setFixedTime(new Date("2026-04-15T12:00:00Z"));
    await page.route("**/api/expenses/*", async (route) => {
      const response = await route.fetch();
      const [gift] = await response.json();
      const dining = { ...gift, _id: "dining", description: "Cafe", category: "Dining" };
      await route.fulfill({ response, json: [
        gift, dining, { ...dining, _id: "march", expenseDate: "2026-03-12" },
      ] });
    }, { times: 1 });
    await page.goto(base);
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    await page.setViewportSize({ width: 375, height: 667 });
    await page.locator(".balancesCard").waitFor();
    const card = await page.locator(".balancesCard").boundingBox();
    assert.ok(card.y + card.height <= 667);
    assert.ok(card.y < (await page.locator(".list").boundingBox()).y);
    await button("Reports").click();
    const april = page.locator(".monthBar[data-current=true]");
    const stack = april.locator(".monthStack");
    await stack.waitFor();
    const colors = (locator) => locator.evaluateAll((nodes) =>
      nodes.map((el) => getComputedStyle(el).backgroundColor).sort());
    const segments = stack.locator("span");
    assert.equal(await segments.count(), 2);
    assert.deepEqual(await colors(segments), await colors(page.locator(".legend i")));
    const bottom = await segments.first().boundingBox();
    const top = await segments.last().boundingBox();
    assert.equal(top.y + top.height, bottom.y);
    assert.equal(top.height, bottom.height);
    const march = await page.locator(".monthBar .monthStack").nth(4).boundingBox();
    assert.ok(march.x < bottom.x && march.height === bottom.height);
    await page.getByLabel("Spending category").selectOption({ label: "Gift" });
    assert.equal(await segments.count(), 1);
    assert.match(await april.getAttribute("aria-label"), /140\.00/);
    assert.equal(await page.locator(".monthBar").count(), 6);
    assert.equal(await page.locator(".payerBar").count(), 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await april.click();
    assert.equal(await page.getByLabel("Month filter").inputValue(), "2026-04");
    assert.equal(await page.getByLabel("Category filter").inputValue(), "Gift");
    const month = page.getByLabel("Month filter");
    await button("Previous month").click();
    assert.equal(await month.inputValue(), "2026-03");
    assert.equal(await page.locator("button.record").count(), 0);
    await button("Clear filters").click();
    assert.equal(await page.locator("button.record").count(), 1);
    await button("Next month").click();
    assert.equal(await page.locator("button.record").count(), 2);
    await page.reload();
    await button("Expenses").click();
    await button("Add expense").click();
    const form = page.getByRole("dialog");
    const category = form.getByLabel("Category", { exact: true });
    const title = form.getByPlaceholder("e.g. Sobeys");
    assert.equal(await category.inputValue(), "");
    await title.fill("Grocer");
    await form.getByLabel("Amount (CAD)").fill("10");
    assert.ok(await form.getByRole("button", { name: "Add expense" }).isDisabled());
    await title.fill(" groceries ");
    assert.equal(await category.inputValue(), "Gift");
    await title.fill("Unknown");
    assert.equal(await category.inputValue(), "");
    await title.fill("Groc");
    await title.press("Enter");
    assert.equal(await category.inputValue(), "Gift");
    await category.selectOption({ label: "+ New category" });
    await form.getByLabel("New category", { exact: true }).fill("Books");
    await button("Close").click();
    await page.setViewportSize({ width: 1280, height: 800 });
    console.log("Mobile balance priority, reports and category selection passed");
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
            (_, i) => (i ? "2026-03-10" : "2026-02-28") + ",Sobeys #" + i + ",-8.45",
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
    assert.equal(await month.inputValue(), "2026-03");
    const transactions = page.locator(".inspectRow");
    assert.equal(await transactions.count(), 9);
    await page.getByLabel("Select Sobeys #1", { exact: true }).check();
    await button("Previous month").click();
    await transactions.filter({hasText:"Sobeys #0"}).waitFor();
    assert.equal(await transactions.count(), 1);
    assert.match(await transactions.innerText(), /Sobeys #0/);
    assert.equal(await button("Exclude 1").count(), 0);
    await month.selectOption("2026-03");
    await transactions.nth(8).waitFor();
    assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 0);
    await button("Next month").click();
    assert.equal(await transactions.count(), 0);
    await button(/Review pending transactions in March/).click();
    await transactions.nth(8).waitFor();
    assert.equal(await transactions.count(), 9);
    console.log("Monthly expenses, inbox paging and selection isolation passed");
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
    assert.equal(await month.inputValue(), "2026-04");
    const purchase = page
      .locator("button.record")
      .filter({ hasText: "Groceries" });
    assert.match(await purchase.locator(".expense-credit").innerText(), /140\.00/);
    assert.match(await purchase.innerText(), /You’re owed.*70\.00/);
    const other = await browser.newPage();
    await other.context().addCookies([
      { name: "authjs.session-token", value: otherToken, url: base },
    ]);
    await other.clock.setFixedTime(new Date("2026-04-15T12:00:00Z"));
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
    const workspace=page.getByLabel("Workspace");
    await workspace.selectOption("finance");
    await button("Accounts").click();
    await button("Add account").click();
    await dialog.getByLabel("Account name").fill("Day to day");
    assert.equal(await dialog.getByLabel("Household visibility").inputValue(),"Private");
    await button("Save account").click();
    await button("Add transaction").click();
    await dialog.getByLabel("Description").fill("Employer");
    await dialog.getByLabel("Amount (CAD)").fill("1234.56");
    await dialog.getByLabel("Transaction type").selectOption("Income");
    await dialog.getByLabel("Category",{exact:true}).fill("Employment");
    await button("Save transaction").click();
    await page.locator(".financeRow").filter({hasText:"Employer"}).waitFor();
    assert.match(await page.locator(".financeTotals").innerText(),/1,234\.56/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await button("Add transaction").click();
    await dialog.getByLabel("Description").fill("Mixed purchase");
    await dialog.getByLabel("Amount (CAD)").fill("200");
    await button("+ Split across categories").click();
    const parts=dialog.locator(".financePart");
    for(const [i,name,value] of [[0,"Groceries","80"],[1,"Shopping","120"]]){
      await parts.nth(i).getByLabel("Category",{exact:true}).fill(name);
      await parts.nth(i).getByLabel("CAD").fill(value);
    }
    await button("Save transaction").click();
    const mixed=page.locator(".financeRow").filter({hasText:"Mixed purchase"});
    await mixed.click();
    await button("Create or link household expense").click();
    await button(/Groceries.*80\.00/).click();
    await button(/Add .*80\.00 expense/).click();
    await dialog.waitFor({state:"hidden"});
    assert.match(await mixed.innerText(),/Linked.*80\.00/);
    assert.match(await page.locator(".financeTotals").innerText(),/200\.00/);
    // Populate a prior year and a negative savings month in the disposable database.
    const api=base+"/api/statements?month=2026-04";
    const data=await (await page.request.get(api)).json();
    const account=data.accounts.find(a=>a.name==="Day to day").id;
    let revision=data.revision;
    for(const [date,kind,cents] of [["2026-03-01","Expense",54000],["2026-02-01","Income",-112000],["2026-02-02","Expense",89000],["2025-04-01","Expense",8000],["2025-03-01","Expense",9000],["2025-02-01","Expense",13000]]){
      const res=await page.request.post(api,{headers:{origin:base},data:{revision,finance:{transaction:{date,account,kind,cents,merchant:kind==="Income"?"Employer":"Store",allocations:[{category:kind==="Income"?"Employment":"Dining",cents:Math.abs(cents)}]}}}});
      assert.equal(res.status(),200);
      revision=(await res.json()).revision;
    }
    await button("Dashboard").click();
    const summary=page.locator(".kpiGrid");
    assert.match(await summary.innerText(),/1,234\.56/);
    assert.match(await summary.innerText(),/1,034\.56/);
    assert.match(await summary.innerText(),/83\.8%/);
    await page.locator(".rankLine").filter({hasText:"Groceries"}).click();
    assert.match(await mixed.innerText(),/80\.00 allocated/);
    await button("Reports").click();
    await button("12 months").click();
    assert.equal(await page.locator(".flowPlot button").count(),12);
    await button("Previous chart month").click();
    assert.match(await page.locator(".flowReadout").innerText(),/-\$540\.00/);
    await button("Next chart month").click();
    for(const width of [320,375,1280]){
      await page.setViewportSize({width,height:720});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(process.env.TEST_REPORT_PREVIEW)await page.screenshot({path:process.env.TEST_REPORT_PREVIEW+width+".png",fullPage:true});
    }
    await button("3 months").click();
    assert.equal(await page.locator(".flowPlot button").count(),3);
    assert.match(await page.locator(".comparisonGrid").innerText(),/300\.00/);
    await page.locator(".flowPlot button").nth(1).click();
    assert.match(await page.locator(".flowReadout").innerText(),/-\$540\.00/);
    await page.locator(".rankLine").filter({hasText:"Dining"}).click();
    await dialog.getByRole("button",{name:/Mar.*540\.00/}).click();
    assert.equal(await month.inputValue(),"2026-03");
    await page.locator(".financeRow").filter({hasText:"Store"}).waitFor();
    await page.reload();
    await button("Reports").click();
    await page.getByLabel("Financial account").selectOption({label:"Day to day"});
    await page.locator(".rankLine").filter({hasText:"Mixed purchase"}).click();
    await mixed.click();
    await button("View shared expense").click();
    await dialog.getByText(/Linked statement/).waitFor();
    assert.equal(await dialog.getByLabel("Amount (CAD)").inputValue(),"80.00");
    await button("View in Finances").click();
    await button("Unlink and keep household expense").click();
    await dialog.waitFor({state:"hidden"});
    await workspace.selectOption("shared");
    await page.locator("button.record").filter({hasText:"Mixed purchase"}).click();
    await button("Delete").click();
    await button("Confirm deletion").click();
    await dialog.waitFor({state:"hidden"});
    await workspace.selectOption("finance");
    await button("Transactions").click();
    await mixed.waitFor();
    console.log("Full purchase, partial link, navigation and independent deletion passed");
    const snapshot=await (await page.request.get(api)).json();
    const mappedAccount=snapshot.accounts.find(a=>a.name==="Renamed Visa");
    const deposits=["02","03","04"].map((m,i)=>({
      date:"2026-"+m+"-03",merchant:"ACME PAY "+(4321+i),cents:-100000-i,
    }));
    const imported=await page.request.post(api,{headers:{origin:base},data:{
      revision:snapshot.revision,account:mappedAccount,lines:[...deposits,
        {date:"2026-04-06",merchant:"Village Cafe",cents:500},
        {date:"2026-04-07",merchant:"Village Cafe",cents:700}],
    }});
    assert.equal(imported.status(),200);
    const cafe=await page.request.post(api,{headers:{origin:base},data:{
      revision:(await imported.json()).revision,finance:{remember:true,transaction:{
        account:mappedAccount.id,date:"2026-04-08",merchant:"Village Cafe",kind:"Expense",
        cents:800,allocations:[{category:"Dining",cents:800}],
      }},
    }});
    assert.equal(cafe.status(),200);
    await page.setViewportSize({width:320,height:640});
    await page.reload();
    await button("Transactions").click();
    await page.locator(".financeRow").filter({hasText:"ACME PAY 4323"}).click();
    await dialog.getByLabel("Transaction type").selectOption("Income");
    await dialog.getByLabel("Category",{exact:true}).fill("Employment");
    await dialog.getByRole("checkbox",{name:/Use this type and category/}).check();
    await button("Save transaction").click();
    await button("Apply to 2 transactions").waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await dialog.getByRole("checkbox",{name:/ACME PAY 4321/}).uncheck();
    await button("Apply to 1 transaction").click();
    await dialog.waitFor({state:"hidden"});
    const pay=async m=>(await (await page.request.get(api.replace("2026-04",m))).json()).rows.find(r=>r.merchant.startsWith("ACME"));
    assert.equal((await pay("2026-03")).kind,"Income");
    assert.equal((await pay("2026-02")).kind,undefined);
    await button("Rules").click();
    await button("Apply all rules").click();
    await button("Apply to 3 transactions").waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await dialog.getByRole("checkbox",{name:/Village Cafe.*04-07.*Dining/}).uncheck();
    await dialog.getByRole("checkbox",{name:/ACME PAY 4321.*Employment/}).waitFor();
    await button("Apply to 2 transactions").click();
    await dialog.waitFor({state:"hidden"});
    const february=await pay("2026-02");
    assert.deepEqual(february.allocations,[{category:"Employment",cents:100000}]);
    assert.equal(february.state,"excluded");
    const cafes=(await (await page.request.get(api)).json()).rows.filter(r=>r.merchant==="Village Cafe");
    assert.deepEqual(cafes.find(r=>r.cents===500).allocations,[{category:"Dining",cents:500}]);
    assert.equal(cafes.find(r=>r.cents===700).allocations?.length??0,0);
    await page.locator(".ruleRow").filter({hasText:/acme/i}).getByRole("button",{name:"Review past imports"}).click();
    await page.getByText(/No uncategorized imports/).waitFor();
    console.log("Three-month payroll preview, selective application and saved rule reuse passed");
    await page.reload();
    await page.locator(".finances").waitFor();
    await workspace.selectOption("shared");
    await button("Expenses").click();
    assert.equal(await page.locator("button.record").filter({hasText:"Employer"}).count(),0);
    console.log("Finance workspace, private account and manual income passed");
    console.log("Confirmed expense deletion synced to the other account without reloading");
    console.log(
      "Desktop and mobile CSV import, pagination, saved settings and duplicates passed",
    );
  } finally {
    await browser.close();
  }
};
