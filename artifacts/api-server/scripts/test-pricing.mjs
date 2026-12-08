// Run only against a new, disposable loopback PostgreSQL database.
// Optionally set CHALET_TEST_BROWSER_MODULE to Playwright's module path to test
// the built UI too (pnpm --filter @workspace/api-server build first).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import { build } from "esbuild";

if (
  !process.env.DATABASE_URL ||
  !["localhost", "127.0.0.1"].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw Error(
    "Use a new, disposable local database; remote databases are refused.",
  );
process.env.DATABASE_CA_CERT = "";
process.env.SUPABASE_URL = "http://auth.pricing.test";
process.env.SUPABASE_PUBLISHABLE_KEY = "local-fixture";
process.env.SMTP_URL = "smtp://local-fixture";
process.env.BOOKING_EMAIL_FROM = "chalet@example.test";
const temp = await mkdtemp(join(tmpdir(), "chalet-pricing-"));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const bundle = join(temp, "routes.mjs");
await build({
  stdin: {
    contents: `
    export {default as properties} from './src/routes/properties.ts';
    export {default as reservations} from './src/routes/reservations.ts';
    export {default as admin} from './src/routes/admin.ts';
    export {default as reviews} from './src/routes/reviews.ts';
    export {default as calendar} from './src/routes/calendar.ts';
    export {loadUser} from './src/middlewares/auth.ts';
    export {pool} from '../../lib/db/src/index.ts';`,
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundle,
  banner: {
    js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);',
  },
  plugins: [
    {
      name: "no-mail-fixture",
      setup(b) {
        b.onResolve({ filter: /\/(booking-email|access-email)\.js$/ }, () => ({
          path: "mail",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents:
            "export const deliverBookingEmails=async()=>{}; export const deliverAccessEmails=async()=>{}; export const cancellationSubject='Annulation'; export const reviewUrl=()=> 'http://example.test/reviews';",
        }));
      },
    },
  ],
});
const routes = await import(pathToFileURL(bundle));
const { pool } = routes;
let server, browser;
const realFetch = globalThis.fetch;
const identities = new Map();
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith(process.env.SUPABASE_URL)) {
    const identity = identities.get(
      new Headers(init.headers).get("Authorization")?.replace("Bearer ", ""),
    );
    return identity
      ? Response.json({
          id: identity,
          email_confirmed_at: new Date().toISOString(),
        })
      : Response.json({ error: "Invalid fixture token" }, { status: 401 });
  }
  assert.equal(
    new URL(url).hostname,
    "127.0.0.1",
    "tests never contact external services",
  );
  return realFetch(url, init);
};
try {
  await pool.query(`
    create table properties(id uuid primary key,slug text,name text,description text default '',city text default '',province text default '',country text default 'Canada',bedrooms int default 2,bathrooms int default 1,max_guests int default 8,is_active boolean default true,created_at timestamptz default now(),updated_at timestamptz default now());
    create table users(id uuid primary key,auth_user_id uuid,email text,name text,"group" text,can_approve boolean default false,can_cancel_others boolean default false,calendar_color_slot int,is_vip boolean default false,has_password boolean default true,account_status text default 'approved',declared_relation text,registration_request_id uuid,booking_access text default 'granted',booking_access_request_id uuid,booking_access_requested_at timestamptz,is_disabled boolean default false,is_reservation_admin boolean default false,is_admin boolean default false,created_at timestamptz default now(),updated_at timestamptz default now());
    create table reservations(id uuid primary key default gen_random_uuid(),property_id uuid,user_id uuid,start_date date,end_date date,guests int,nights int,subtotal int,discount_amount int default 0,total int,season_breakdown jsonb,status text,notes text,created_at timestamptz default now(),updated_at timestamptz default now());
    create table booking_emails(id uuid primary key default gen_random_uuid(),reservation_id uuid,recipient text,subject text,body text,sent_at timestamptz);
    create table admin_actions(id uuid primary key default gen_random_uuid(),admin_user_id uuid,action_type text,reservation_id uuid,reason text,details jsonb,created_at timestamptz default now());
  `);
  const propertyId = randomUUID();
  await pool.query(
    "insert into properties(id,slug,name) values($1,'chalet-saint-mathieu','Chalet de la Pointe')",
    [propertyId],
  );
  const people = {};
  for (const [name, group, amount, staff, status, disabled] of [
    ["owner", "proprietaire", 60],
    ["family", "famille", 65],
    ["former", "ancien_proprietaire", 65],
    ["friend", "ami", 100],
    ["guest", "public", 100],
    ["committee", "proprietaire", 60],
    ["admin", "public", 100, "admin"],
    ["super", "proprietaire", 60, "super"],
    ["pending", "proprietaire", null, "super", "pending"],
    ["denied", "famille", null, null, "denied"],
    ["disabled", "proprietaire", null, "super", "approved", true],
  ]) {
    const id = randomUUID(),
      auth = randomUUID();
    const token =
      Buffer.from('{"alg":"HS256"}').toString("base64url") +
      "." +
      Buffer.from(
        JSON.stringify({
          sub: auth,
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ).toString("base64url") +
      ".fixture";
    await pool.query(
      `insert into users(id,auth_user_id,email,name,"group",is_admin,is_reservation_admin,account_status,is_disabled,can_approve,is_vip,declared_relation)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,'proprietaire')`,
      [
        id,
        auth,
        name + "@example.test",
        name,
        group,
        staff === "super",
        staff === "admin",
        status || "approved",
        !!disabled,
        name === "committee",
      ],
    );
    identities.set(token, auth);
    people[name] = { id, auth, token, amount, staff, group };
  }
  const app = express();
  app.use(express.json());
  app.get("/api/auth/config", (_q, s) =>
    s.json({ url: site, key: "local-fixture" }),
  );
  app.post("/auth/v1/logout", (_q, s) => s.sendStatus(204));
  app.use("/api", routes.loadUser);
  app.get("/api/admin/messages/unread", (_q, s) => s.json({ total: 0 }));
  app.use(
    "/api",
    routes.properties,
    routes.reservations,
    routes.admin,
    routes.reviews,
    routes.calendar,
  );
  app.use(express.static(join(root, "artifacts/api-server/public")));
  app.get("/{*path}", (_q, s) =>
    s.sendFile(join(root, "artifacts/api-server/public/index.html")),
  );
  app.use((e, _q, s, _next) => {
    console.error(e);
    s.status(500).json({ error: "Fixture error" });
  });
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const site = "http://127.0.0.1:" + server.address().port;
  async function api(path, person, body, method = body ? "POST" : "GET") {
    const response = await fetch(site + "/api" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(person ? { Authorization: "Bearer " + person.token } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: response.status,
      data: await response.json(),
      headers: response.headers,
    };
  }
  const ratesPath = `/properties/${propertyId}/rates`;
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 3);
  const date = (offset) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const stay = { propertyId, startDate: date(0), endDate: date(2), guests: 2 };
  assert.equal((await api(ratesPath)).status, 401);
  assert.equal((await api("/reservations/quote", null, stay)).status, 401);
  assert.equal((await api(ratesPath, { token: "forged" })).status, 401);
  for (const name of ["pending", "denied", "disabled"]) {
    assert.equal((await api(ratesPath, people[name])).status, 403);
    assert.equal(
      (await api("/reservations/quote", people[name], stay)).status,
      403,
    );
  }
  for (const [name, person] of Object.entries(people).filter(
    ([, p]) => p.amount,
  )) {
    const rates = await api(
      ratesPath + "?group=proprietaire&isAdmin=true",
      person,
    );
    assert.equal(rates.status, 200, name);
    assert.equal(rates.data.ownRate.amount, person.amount);
    assert.deepEqual(
      rates.data.rates.map((r) => r.amount),
      person.staff ? [60, 65, 100] : [person.amount],
    );
    assert.match(rates.headers.get("cache-control"), /private.*no-store/);
    assert.match(rates.headers.get("vary"), /Authorization/);
    const quote = await api("/reservations/quote", person, {
      ...stay,
      group: "proprietaire",
      total: 1,
      isAdmin: true,
    });
    assert.equal(quote.status, 200, name);
    assert.equal(quote.data.total, person.amount * 2);
    assert.equal(
      quote.data.subtotal,
      person.amount * 2,
      "no other group's price leaks via subtotal",
    );
    assert.equal(quote.data.discountAmount, 0);
    assert.deepEqual(quote.data.seasonBreakdown, []);
    const created = await api("/reservations", person, {
      ...stay,
      total: 1,
      group: "proprietaire",
    });
    assert.equal(created.status, 201, name);
    assert.equal(created.data.total, person.amount * 2);
    assert.equal(created.data.status, "pending_approval");
    const stored = (
      await pool.query("select total from reservations where id=$1", [
        created.data.id,
      ])
    ).rows[0];
    assert.equal(stored.total, person.amount * 2);
    const edited = await api(
      "/admin/reservations/" + created.data.id,
      people.admin,
      { endDate: date(3) },
      "PATCH",
    );
    assert.equal(edited.status, 200);
    assert.equal(
      edited.data.total,
      person.amount * 3,
      "admin edits use the booker's rate",
    );
  }
  const mine = await api("/reservations", people.family);
  assert.ok(
    mine.data.every((s) => s.userId === people.family.id && s.total === 195),
  );
  await pool.query("update users set is_reservation_admin=false where id=$1", [
    people.admin.id,
  ]);
  assert.deepEqual(
    (await api(ratesPath, people.admin)).data.rates.map((r) => r.amount),
    [100],
  );
  await pool.query("update users set is_reservation_admin=true where id=$1", [
    people.admin.id,
  ]);
  await pool.query("update users set \"group\"='famille' where id=$1", [
    people.guest.id,
  ]);
  assert.equal(
    (await api("/reservations/quote", people.guest, stay)).data.total,
    130,
  );
  await pool.query("update users set \"group\"='public' where id=$1", [
    people.guest.id,
  ]);
  await pool.query(
    "delete from booking_emails; delete from admin_actions; delete from reservations;",
  );
  console.log(
    "PASS: server roles, price privacy, quotes, saved totals, admin edits, role changes, rejected accounts",
  );

  if (process.env.CHALET_TEST_BROWSER_MODULE) {
    const { chromium } = await import(
      pathToFileURL(process.env.CHALET_TEST_BROWSER_MODULE)
    );
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHALET_TEST_CHROMIUM
        ? { executablePath: process.env.CHALET_TEST_CHROMIUM }
        : {}),
    });
    const screenshots = process.env.CHALET_TEST_OUTPUT || temp;
    await mkdir(screenshots, { recursive: true });
    for (const [name, width] of [
      [null, 1280],
      ["owner", 1280],
      ["family", 375],
      ["former", 1280],
      ["guest", 375],
      ["admin", 375],
      ["super", 1280],
      ["pending", 375],
    ]) {
      const person = people[name];
      const context = await browser.newContext({
        viewport: { width, height: 900 },
      });
      if (person)
        await context.addInitScript(
          (p) =>
            localStorage.setItem(
              "sb-127-auth-token",
              JSON.stringify({
                access_token: p.token,
                refresh_token: "fixture-refresh",
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                expires_in: 3600,
                token_type: "bearer",
                user: {
                  id: p.auth,
                  email: "fixture@example.test",
                  aud: "authenticated",
                  role: "authenticated",
                },
              }),
            ),
          person,
        );
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(site + "/chalet");
      const panel = page.getByRole("region", { name: "Tarifs du chalet" });
      if (!person)
        await panel
          .getByText("pour consulter votre tarif.", { exact: false })
          .waitFor();
      else if (name === "pending")
        await panel
          .getByText("Votre tarif sera disponible", { exact: false })
          .waitFor();
      else {
        await panel.locator("dd").first().waitFor();
        assert.deepEqual(
          (await panel.locator("dd").allTextContents()).map((t) =>
            Number(t.replace(/\D/g, "")),
          ),
          person.staff ? [60, 65, 100] : [person.amount],
        );
        await page.goto(site + "/calendrier");
        await page.locator(".rdp-root").waitFor();
        for (
          let n = 0;
          n < 2 &&
          !(await page
            .locator(`td[data-day='${date(0)}']:not([data-outside]) button`)
            .count());
          n++
        )
          await page.locator(".rdp-button_next").click();
        await page
          .locator(`td[data-day='${date(0)}']:not([data-outside]) button`)
          .click();
        await page
          .locator(`td[data-day='${date(2)}']:not([data-outside]) button`)
          .click();
        const total = page.getByText("Total du séjour :", { exact: false });
        await total.waitFor();
        assert.equal(
          Number((await total.textContent()).replace(/\D/g, "")),
          person.amount * 2,
        );
        if (name === "family") {
          await page
            .getByRole("button", {
              name: "Demander la réservation",
              exact: true,
            })
            .click();
          await page.getByText("Demande envoyée.", { exact: false }).waitFor();
          assert.equal(
            (
              await pool.query(
                "select total from reservations where user_id=$1",
                [person.id],
              )
            ).rows[0].total,
            130,
          );
          await pool.query(
            "delete from booking_emails; delete from reservations;",
          );
        }
        if (["admin", "owner"].includes(name))
          await page.screenshot({
            path: join(screenshots, `${name}-${width}.png`),
            fullPage: true,
          });
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "no horizontal overflow: " + name,
      );
      assert.deepEqual(errors, [], name + " browser errors");
      await context.close();
    }
    console.log(
      "PASS: real UI session, all role displays, mobile layouts, quote and reservation through browser",
    );
  }
} finally {
  globalThis.fetch = realFetch;
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  await rm(temp, { recursive: true, force: true });
}
