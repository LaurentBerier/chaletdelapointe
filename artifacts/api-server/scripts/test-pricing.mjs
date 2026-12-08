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

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
  }).format(new Date());
  async function seedStay(
    person,
    {
      startDate = date(0),
      endDate = date(2),
      status = "confirmed",
      total = 0,
      property = propertyId,
    } = {},
  ) {
    return (
      await pool.query(
        `insert into reservations(property_id,user_id,start_date,end_date,guests,nights,subtotal,discount_amount,total,season_breakdown,status)
      values($1,$2,$3,$4,2,2,$5,0,$5,'[]',$6) returning *`,
        [property, person.id, startDate, endDate, total, status],
      )
    ).rows[0];
  }
  const repricingPath = "/admin/reservations/repricing";
  for (const person of [
    undefined,
    people.owner,
    people.admin,
    people.pending,
    people.disabled,
  ]) {
    for (const body of [undefined, { token: "0".repeat(64) }])
      assert.equal(
        (await api(repricingPath, person, body)).status,
        person ? 403 : 401,
      );
  }
  assert.equal((await api(repricingPath, people.super, {})).status, 400);
  const eligible = [
    await seedStay(people.owner, {
      startDate: today,
      endDate: date(0),
      total: 400,
    }),
    await seedStay(people.family, { status: "pending_approval" }),
    await seedStay(people.former, { endDate: date(3) }),
    await seedStay(people.friend, { endDate: date(4), status: "draft" }),
    await seedStay(people.guest, {
      endDate: date(1),
      status: "pending_payment",
    }),
  ];
  const correct = await seedStay(people.family, { total: 130 });
  const excluded = [];
  for (const status of ["cancelled", "rejected", "expired"])
    excluded.push(await seedStay(people.owner, { status }));
  excluded.push(
    await seedStay(people.owner, {
      startDate: "2020-01-01",
      endDate: "2020-01-03",
    }),
  );
  excluded.push(
    await seedStay(people.owner, { startDate: date(-5), endDate: date(2) }),
  );
  const otherProperty = randomUUID();
  await pool.query(
    "insert into properties(id,slug,name) values($1,'other-chalet','Other')",
    [otherProperty],
  );
  excluded.push(await seedStay(people.owner, { property: otherProperty }));
  const initial = (await pool.query("select * from reservations order by id"))
    .rows;
  const preview = await api(repricingPath, people.super);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.items.length, 5);
  assert.deepEqual(
    new Set(preview.data.items.map((s) => s.id)),
    new Set(eligible.map((s) => s.id)),
  );
  assert.equal(preview.data.totalBefore, 400);
  const expectedById = new Map(
    eligible.map((s, i) => [
      s.id,
      Math.round((new Date(s.end_date) - new Date(s.start_date)) / 86400000) *
        [60, 65, 65, 100, 100][i],
    ]),
  );
  for (const item of preview.data.items)
    assert.equal(item.after, expectedById.get(item.id));
  assert.deepEqual(
    (await pool.query("select * from reservations order by id")).rows,
    initial,
    "preview is read-only",
  );
  await pool.query("update users set \"group\"='famille' where id=$1", [
    people.guest.id,
  ]);
  assert.equal(
    (await api(repricingPath, people.super, { token: preview.data.token }))
      .status,
    409,
    "stale user group rejected",
  );
  assert.deepEqual(
    (await pool.query("select * from reservations order by id")).rows,
    initial,
  );
  await pool.query("update users set \"group\"='public' where id=$1", [
    people.guest.id,
  ]);
  const ready = (await api(repricingPath, people.super)).data;
  await pool.query(`create function fail_audit() returns trigger language plpgsql as $$ begin raise exception 'expected audit failure'; end; $$;
    create trigger fail_audit before insert on admin_actions for each row execute function fail_audit();`);
  const expectedError = console.error;
  console.error = (e) => {
    if (!String(e).includes('Failed query: insert into "admin_actions"'))
      expectedError(e);
  };
  try {
    assert.equal(
      (await api(repricingPath, people.super, { token: ready.token })).status,
      500,
    );
  } finally {
    console.error = expectedError;
  }
  assert.deepEqual(
    (await pool.query("select * from reservations order by id")).rows,
    initial,
    "audit failure rolls back price edits",
  );
  await pool.query(
    "drop trigger fail_audit on admin_actions; drop function fail_audit();",
  );
  const applied = await api(repricingPath, people.super, {
    token: ready.token,
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.updated, 5);
  for (const row of (await pool.query("select * from reservations")).rows) {
    const before = initial.find((s) => s.id === row.id);
    assert.equal(row.status, before.status, "status is unchanged");
    if (expectedById.has(row.id))
      assert.equal(row.total, expectedById.get(row.id));
    else
      assert.deepEqual(
        row,
        before,
        "past, ongoing, inactive, other chalet and correct stays are untouched",
      );
  }
  const audit = (await pool.query("select * from admin_actions")).rows;
  assert.equal(audit.length, 5);
  for (const entry of audit) {
    assert.equal(entry.admin_user_id, people.super.id);
    assert.equal(entry.details.operation, "reprice_upcoming");
    assert.equal(
      entry.details.before.total,
      initial.find((s) => s.id === entry.reservation_id).total,
    );
    assert.equal(
      entry.details.after.total,
      expectedById.get(entry.reservation_id),
    );
  }
  assert.equal(
    (await pool.query("select count(*)::int as n from booking_emails")).rows[0]
      .n,
    0,
    "no mail is queued",
  );
  const repeated = (await api(repricingPath, people.super)).data;
  assert.equal(repeated.items.length, 0);
  assert.equal(
    (await api(repricingPath, people.super, { token: repeated.token })).data
      .updated,
    0,
  );
  assert.equal(
    (await pool.query("select count(*)::int as n from admin_actions")).rows[0]
      .n,
    5,
  );
  await pool.query("delete from admin_actions; delete from reservations;");
  console.log(
    "PASS: repricing authorization, current roles, future-only scope, stale preview, atomic audit rollback, stored totals, idempotency, no email",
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
        await panel.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () =>
            getComputedStyle(document.getElementById("tarifs").parentElement)
              .opacity === "1",
        );
        if (["admin", "owner"].includes(name))
          await panel.screenshot({
            path: join(screenshots, `chalet-${name}-${width}.png`),
          });
        await page.goto(site + "/calendrier");
        await page.locator(".rdp-root").waitFor();
        assert.equal(
          await page.getByRole("region", { name: "Tarifs du chalet" }).count(),
          0,
          "the rate grid belongs on Chalet",
        );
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
        await page
          .locator(`td[data-day='${date(0)}']:not([data-outside]) button`)
          .click();
        await page
          .locator(`td[data-day='${date(3)}']:not([data-outside]) button`)
          .click();
        await page.waitForFunction(
          (expected) =>
            document.body.textContent.includes(`Total du séjour : ${expected}`),
          person.amount * 3,
        );
        await page
          .locator(`td[data-day='${date(0)}']:not([data-outside]) button`)
          .click();
        await page
          .locator(`td[data-day='${date(2)}']:not([data-outside]) button`)
          .click();
        await page.waitForFunction(
          (expected) =>
            document.body.textContent.includes(`Total du séjour : ${expected}`),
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
        if (name === "owner") {
          await page
            .getByRole("link", { name: "Consulter les tarifs du chalet" })
            .click();
          await page
            .getByRole("region", { name: "Tarifs du chalet" })
            .waitFor();
          await page.waitForFunction(() => {
            const rect = document
              .getElementById("tarifs")
              ?.getBoundingClientRect();
            return rect && rect.top >= 0 && rect.top < innerHeight / 2;
          });
        }
        if (name === "super") {
          const legacy = await seedStay(people.former);
          await page.goto(site + "/tableau-de-bord?onglet=sejours");
          await page
            .getByText("Mettre à jour les tarifs des réservations à venir", {
              exact: true,
            })
            .click();
          await page
            .getByRole("button", { name: "Vérifier les montants", exact: true })
            .click();
          await page.getByText("Ancien montant :", { exact: false }).waitFor();
          await page
            .getByRole("button", {
              name: "Appliquer ces montants",
              exact: true,
            })
            .click();
          await page
            .getByRole("status")
            .filter({ hasText: "1 réservation mise à jour" })
            .waitFor();
          assert.equal(
            (
              await pool.query("select total from reservations where id=$1", [
                legacy.id,
              ])
            ).rows[0].total,
            130,
          );
          await page
            .getByRole("button", { name: "Vérifier les montants", exact: true })
            .click();
          await page
            .getByText(
              "Toutes les réservations à venir sont déjà aux tarifs actuels.",
            )
            .waitFor();
          await pool.query(
            "delete from admin_actions; delete from reservations;",
          );
        }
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
