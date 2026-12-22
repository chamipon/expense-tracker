// Optional integration test. Requires mongodb-memory-server-core and a production build.
const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const cwd = resolve(__dirname, "../frontend");
const base = "http://127.0.0.1:3313";
const secret = randomUUID();
async function run() {
  const { encode } = await import("../frontend/node_modules/next-auth/jwt.js");
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: "7.0.14" },
  });
  const server = spawn(
    process.execPath,
    [
      require.resolve("next/dist/bin/next", { paths: [cwd] }),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3313",
    ],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: "production",
        AUTH_URL: base,
        AUTH_SECRET: secret,
        AUTH_GOOGLE_ID: "test",
        AUTH_GOOGLE_SECRET: "test",
        HEARTH_GOOGLE_IDS: "111,222",
        HEARTH_DB: "hearth_test",
        MONGODB_URI: mongo.getUri(),
        CRON_SECRET: randomUUID(),
      },
    },
  );
  try {
    for (let i = 0; i < 60; i++) {
      if (server.exitCode !== null) throw Error("Next exited early");
      try {
        await fetch(base + "/signin");
        break;
      } catch {
        await wait(500);
      }
    }
    async function client(sub, name) {
      const salt = "authjs.session-token";
      const token = await encode({
        secret,
        salt,
        token: {
          sub,
          name,
          picture: "https://lh3.googleusercontent.com/avatar",
        },
      });
      return (path, body, method = body ? "PUT" : "GET") =>
        fetch(base + path, {
          redirect: "manual",
          method,
          headers: {
            cookie: salt + "=" + token,
            origin: base,
            ...(body !== undefined && { "content-type": "application/json" }),
          },
          body: JSON.stringify(body),
        });
    }
    const a = await client("111", "Alex Smith"),
      b = await client("222", "Sam Smith"),
      c = await client("333", "Guest");
    assert.equal((await c("/api/users")).status, 403);
    assert.equal((await c("/")).status, 307);
    assert.equal((await a("/signin")).status, 307);
    assert.match(
      (await a("/api/auth/session")).headers.get("set-cookie"),
      /Expires=/i,
    );
    async function visit(person) {
      const page = await person("/");
      const html = await page.text();
      assert.equal(page.status, 200);
      assert.ok(html.includes("Loading household"));
    }
    await visit(a);
    const home = async () => (await (await a("/api/households")).json())[0];
    assert.equal((await home()).members[0].percent, 100);
    await Promise.all([visit(b), visit(a), visit(b)]);
    const users = await (await a("/api/users")).json();
    assert.equal(users.length, 2);
    assert.ok(users.every((u) => u.image && !u.googleId));
    const h = await home();
    assert.deepEqual(
      h.members.map((m) => m.percent),
      [50, 50],
    );
    const path = "/api/households/" + h._id;
    h.members[0].percent = 65;
    h.members[1].percent = 35;
    assert.equal((await a(path, h)).status, 200);
    assert.equal(
      (await a(path, { ...h, members: [{ ...h.members[0], percent: 100 }] }))
        .status,
      409,
    );
    assert.equal((await a("/api/users", { name: "Fake" }, "POST")).status, 404);
    await visit(await client("111", "Alex Renamed"));
    assert.deepEqual(
      (await home()).members.map((m) => m.percent),
      [65, 35],
    );
    assert.ok(
      (await (await a("/api/users")).json()).some(
        (u) => u.name === "Alex Renamed" && u._id === h.members[0].userId,
      ),
    );
    const url = "/api/statements?month=2026-04";
    const {execFileSync}=require("node:child_process");
    execFileSync(process.execPath,["--experimental-strip-types",require.resolve("./verify-finance-migration.cjs")],{
      stdio:"inherit",env:{...process.env,TEST_MONGO_URI:mongo.getUri()}
    });
    assert.equal((await c(url)).status, 403);
    let box = await (await a(url)).json();
    const change = async (cmd) => {
      const r = await a(url, { revision: box.revision, ...cmd }, "POST");
      const body = await r.json();
      assert.equal(r.status, 200, body.message);
      box = body;
    };
    const mapping = {
      date: 0,
      description: 1,
      amount: 2,
      credit: -1,
      mode: "negative",
      format: "ymd",
      decimal: ".",
      header: true,
      labels: ["Date", "Merchant", "Amount"],
      delimiter: ",",
    };
    const lines = [
      { date: "2026-04-01", merchant: "Store", cents: 20000 },
      { date: "2026-04-02", merchant: "Private", cents: 1000 },
      { date: "2026-04-04", merchant: "Return", cents: -4000 },
    ];
    await change({ account: { id: "", name: "Card", mapping }, lines });
    const archived={date:"2026-03-31",merchant:"Archive",cents:-20000};
    await change({account:{id:"",name:"Second card",mapping},lines:[archived]});
    assert.equal(box.month,"2026-03");
    box=await (await a(url)).json();
    assert.equal(box.rows.length,3);
    const past=await (await a("/api/statements?month=2026-03")).json();
    assert.equal(past.rows.length,1);
    const related=await (await a("/api/statements?related="+box.rows[0].id)).json();
    assert.ok(related.some(r=>r.id===past.rows[0].id));
    const preview=await a(url+"&preview=1",{account:box.accounts[0],revision:box.revision,lines:[archived,archived]},"POST");
    assert.deepEqual(await preview.json(),[1]);
    assert.equal((await (await a(url)).json()).revision,box.revision);
    await change({removeAccount:box.accounts[0].id});
    assert.equal((await (await b(url)).json()).rows.length, 0);
    assert.equal(
      (
        await b(
          url,
          {
            revision: 0,
            decisions: [{ id: box.rows[0].id, action: "exclude" }],
          },
          "POST",
        )
      ).status,
      400,
    );
    await change({ account: box.accounts[0], lines });
    assert.equal(box.rows.length, 3);
    const ledger = async () => await (await b("/api/expenses/" + h._id)).json();
    assert.equal((await ledger()).length, 0);
    const [purchase, personal, credit] = box.rows;
    const share = {
      id: purchase.id,
      action: "share",
      shared: 14000,
      percent: 50,
      title: "Groceries",
      category: "Gift",
    };
    assert.equal(
      (
        await a(
          url,
          { revision: box.revision, decisions: [share, share] },
          "POST",
        )
      ).status,
      400,
    );
    assert.equal((await ledger()).length, 0);
    await change({
      decisions: [share, { id: personal.id, action: "exclude" }],
      rule: {
        match: "private",
        action: "exclude",
        title: "Private",
        category: "Other",
        percent: 50,
      },
    });
    await change({
      account: box.accounts[0],
      lines: [{ ...lines[1], date: "2026-04-05" }],
    });
    assert.equal(box.rows.at(-1).state, "excluded");
    assert.equal((await (await b(url)).json()).rules.length, 0);
    const [expense] = await ledger();
    assert.equal(expense.amountCents, 14000);
    assert.equal(expense.shares[1].owedCents, 7000);
    assert.equal(expense.payments[0].userId, h.members[0].userId);
    await change({ decisions: [{ id: purchase.id, action: "undo" }] });
    await change({
      decisions: [
        {
          id: purchase.id,
          action: "link",
          shared: 14000,
          expense: expense._id,
          version: expense.version,
        },
      ],
    });
    assert.equal((await ledger()).length, 1);
    await change({
      decisions: [
        {
          id: credit.id,
          action: "refund",
          expense: expense._id,
          version: expense.version,
        },
      ],
    });
    assert.equal((await ledger())[0].amountCents, 10000);
    await change({ decisions: [{ id: credit.id, action: "undo" }] });
    assert.equal((await ledger())[0].amountCents, 14000);
    await change({
      account: box.accounts[0],
      lines: [{ ...lines[2], cents: -14000 }],
    });
    const full = box.rows.at(-1);
    await change({
      decisions: [
        {
          id: full.id,
          action: "refund",
          expense: expense._id,
          version: (await ledger())[0].version,
        },
      ],
    });
    assert.equal((await ledger()).length, 0);
    await change({ decisions: [{ id: full.id, action: "undo" }] });
    assert.equal((await ledger())[0].amountCents, 14000);
    const originalAccount = box.accounts[0].id;
    assert.equal((await ledger()).length, 1);
    const deleteUrl = "/api/expenses/" + expense._id;
    assert.equal((await c(deleteUrl, {}, "DELETE")).status, 403);
    if (process.env.TEST_IMPORT_DIALOG) {
      const token = await encode({
        secret,
        salt: "authjs.session-token",
        token: { sub: "111", name: "Alex Renamed" },
      });
      const otherToken = await encode({
        secret,
        salt: "authjs.session-token",
        token: { sub: "222", name: "Sam Smith" },
      });
      await require("./verify-import-dialog.cjs")(base, token, otherToken);
      box = await (await a(url)).json();
    } else {
      assert.equal((await a(deleteUrl, undefined, "DELETE")).status, 204);
    }
    assert.equal((await ledger()).length, 0);
    await change({ removeAccount: originalAccount });
    assert.ok(box.rows.every((row) => row.account !== originalAccount));
    assert.equal((await a(deleteUrl, {}, "DELETE")).status, 404);
    const finance = (cmd) => change({finance:cmd});
    const shared = async () => (await b(url+"&shared=1")).json();
    const settings = {id:"",name:"Personal",type:"Credit card",visibility:"Private"};
    await finance({settings});
    settings.id=box.accounts[0].id;
    const report=async (client,scope=settings.id)=>{
      const res=await client(url+"&report=1&scope="+scope);
      assert.equal(res.status,200);
      const result=await res.json();
      // MongoDB groups have no guaranteed order.
      result.groups.sort((a,b)=>a.month.localeCompare(b.month)||a.type.localeCompare(b.type)||a.name.localeCompare(b.name)||a.value-b.value);
      return result;
    };
    await change({account:{...settings,mapping},lines:[lines[0]]});
    const mixed=box.rows.at(-1);
    const transaction = {id:mixed.id,account:settings.id,...lines[0],kind:"Expense",allocations:[
      {category:"Food",cents:8000},{category:"Games",cents:12000}
    ]};
    const invalid = async (cmd) => assert.equal((await a(url,{revision:box.revision,finance:cmd},"POST")).status,400);
    await invalid({transaction:{...transaction,allocations:transaction.allocations.slice(0,1)}});
    await finance({transaction});
    await change({decisions:[{...share,id:mixed.id,shared:8000}]});
    assert.equal((await ledger())[0].amountCents,8000);
    assert.equal(box.rows.at(-1).cents,20000);
    const mineReport=await report(a);
    assert.equal(mineReport.months["2026-04"].spending,20000);
    assert.deepEqual(mineReport.groups.filter(g=>g.type==="Category").map(g=>g.value).sort((x,y)=>x-y),[8000,12000]);
    assert.equal(mineReport.groups.find(g=>g.type==="Merchant").value,20000);
    assert.deepEqual(await report(b),{groups:[],months:{},limited:false});
    assert.deepEqual(await shared(),[]);
    settings.visibility="Shared totals";
    await finance({settings});
    const totals=await shared();
    assert.deepEqual(await report(b),{groups:[],months:mineReport.months,limited:true});
    assert.deepEqual(totals,[{id:settings.id,owner:h.members[0].userId,name:"Personal",type:"Credit card",months:{"2026-04":{income:0,spending:20000,credits:0}}}]);
    settings.visibility="Shared";
    await finance({settings});
    assert.deepEqual(await report(b),mineReport);
    assert.deepEqual((await shared())[0].rows,[{...lines[0],kind:"Expense",allocations:transaction.allocations}]);
    assert.equal((await b(url,{revision:0,finance:{settings}},"POST")).status,400);
    await change({account:{id:settings.id,name:"Personal",mapping},lines:[{...lines[2],cents:-20000}]});
    assert.equal((await shared())[0].rows.length,2);
    const creditRow=box.rows.at(-1);
    await finance({settings:{id:"",name:"Savings",type:"Savings",visibility:"Private"}});
    const savings=box.accounts[0].id;
    const salary={account:savings,date:"2026-04-02",merchant:"Payroll",kind:"Income",cents:-50000,allocations:[{category:"Employment",cents:50000}]};
    await finance({transaction:salary,remember:true});
    await change({account:{id:savings,name:"Savings",mapping},lines:[{...salary,date:"2026-04-10"},lines[0]]});
    assert.equal(box.rows.at(-2).kind,"Income");
    assert.equal(box.rows.at(-2).allocations[0].category,"Employment");
    const outgoing=box.rows.at(-1);
    await invalid({pair:mixed.id,other:creditRow.id});
    await finance({pair:outgoing.id,other:creditRow.id});
    assert.equal(box.rows.at(-1).counterpart,creditRow.id);
    assert.equal((await shared())[0].months["2026-04"].credits,0);
    assert.equal((await report(a,savings)).months["2026-04"].income,100000);
    assert.equal((await report(a,savings)).months["2026-04"].spending,0);
    assert.equal((await report(a,savings)).groups.find(g=>g.type==="Income source").value,100000);
    assert.deepEqual(await report(b,"others"),mineReport);
    await finance({transaction:{...salary,merchant:"Reward",cents:-3000,kind:"Refund",allocations:[{category:"Food",cents:3000}]}});
    const refundReport=await report(a,savings);
    assert.equal(refundReport.months["2026-04"].spending,-3000);
    assert.equal(refundReport.groups.find(g=>g.name==="Food").value,-3000);
    assert.deepEqual(await report(b,savings),{months:{},groups:[],limited:false});
    console.log("Reports, net spending, income sources, allocations and scope privacy passed");
    assert.ok(!JSON.stringify(await shared()).includes(outgoing.id));
    await finance({unpair:outgoing.id});
    assert.equal(box.rows.at(-1).counterpart,undefined);
    await finance({settings:{...settings,visibility:"Private"}});
    assert.deepEqual(await shared(),[]);
    const oldPay={date:"2025-11-04",merchant:"Payroll 8888",cents:-10001};
    await change({account:{id:savings,name:"Savings",mapping},lines:[oldPay]});
    // Existing categorized imports, manual rows and transfers must be protected.
    const requestRule={applyRule:"payroll",incoming:true};
    const rulePreview=await a(url,{revision:box.revision,finance:requestRule},"POST");
    assert.deepEqual(await rulePreview.json(),{matches:[],more:false});
    await invalid({...requestRule,ids:[box.rows.at(-1).id]});
    await invalid({...requestRule,ids:[outgoing.id]});
    assert.equal((await b(url,{revision:0,finance:requestRule},"POST")).status,400);
    const merchant="Corner Market";
    const history=Array.from({length:251},(_,i)=>({merchant,date:"2026-04-11",cents:100+i}));
    await change({account:{id:savings,name:"Savings",mapping},lines:[
      ...history,{merchant,date:"2026-04-12",cents:-125},
    ]});
    await finance({remember:true,transaction:{...salary,merchant,kind:"Expense",cents:50000,allocations:[{category:"Food",cents:50000}]}});
    const allRules=async before=>(await a(url,{revision:box.revision,finance:{applyRule:null,before}},"POST")).json();
    const firstPage=await allRules();
    assert.equal(firstPage.matches.length,250);
    assert.ok(Number.isInteger(firstPage.before));
    const lastPage=await allRules(firstPage.before);
    assert.equal(lastPage.more,false);
    const ids=[...firstPage.matches,...lastPage.matches].filter(r=>r.merchant===merchant).map(r=>r.id);
    assert.equal(new Set(ids).size,251);
    const opposite=box.rows.find(r=>r.merchant===merchant && r.cents<0);
    await invalid({applyRule:null,ids:[...ids,opposite.id]});
    await finance({applyRule:null,ids});
    assert.equal(box.rows.filter(r=>r.merchant===merchant && !r.manual && r.allocations?.[0]?.category==="Food").length,251);
    console.log("All-rules pagination, direction checks and atomic confirmation passed");
    console.log("Finance allocations, partial splits, privacy, rules and transfers passed");
    console.log(
      "Statement privacy, overlap detection, atomic approvals, exclusions, links and refunds passed",
    );
    console.log(
      "Account access, profile sync, membership and split preservation passed",
    );
  } finally {
    server.kill();
    await mongo.stop();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
