// Use a new disposable loopback database. Auth and mail are isolated fixtures.
// Optionally set CHALET_TEST_BROWSER_MODULE to Playwright's module path after
// building the API and website to exercise the actual approval form too.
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
process.env.NODE_ENV = "production";
process.env.DATABASE_CA_CERT = "";
process.env.SUPABASE_URL = "http://auth.registration.test";
process.env.SUPABASE_PUBLISHABLE_KEY = "local-fixture";
const temp = await mkdtemp(join(tmpdir(), "chalet-registration-"));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const bundle = join(temp, "routes.mjs");
await build({
  stdin: {
    contents: `
      export {default as management} from './src/routes/management.ts';
      export {default as reviews} from './src/routes/reviews.ts';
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
        b.onResolve({ filter: /\/access-email\.js$/ }, () => ({
          path: "mail",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: "export const deliverAccessEmails=async()=>{};",
        }));
      },
    },
  ],
});
const { pool, loadUser, management, reviews } = await import(
  pathToFileURL(bundle)
);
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
let server, browser, site;
async function person(
  name,
  { staff, relation = "location", pending = false, committee = false } = {},
) {
  const id = randomUUID(),
    auth = randomUUID(),
    requestId = randomUUID();
  const token =
    Buffer.from('{"alg":"HS256"}').toString("base64url") +
    "." +
    Buffer.from(
      JSON.stringify({ sub: auth, exp: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString("base64url") +
    ".fixture";
  const email = id + "@example.test";
  await pool.query(
    `insert into users(id,auth_user_id,email,name,"group",is_admin,is_reservation_admin,account_status,declared_relation,registration_request_id,can_approve)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      auth,
      email,
      name,
      committee ? "proprietaire" : "public",
      staff === "super",
      staff === "admin",
      pending ? "pending" : "approved",
      relation,
      requestId,
      committee,
    ],
  );
  identities.set(token, auth);
  return { id, auth, token, requestId, email };
}
async function api(who, path, method = "GET", body, status = 200) {
  const response = await fetch(site + "/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(who ? { Authorization: "Bearer " + who.token } : {}),
    },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, method + " " + path);
  return response.json();
}
const review = (who, target, options = {}, status = 200) =>
  api(
    who,
    "/admin/accounts/" + target.id + "/registration",
    "POST",
    {
      decision: "approve",
      requestId: target.requestId,
      group: "public",
      canBook: false,
      canApprove: false,
      ...options,
    },
    status,
  );
try {
  await pool.query(`create table users(
    id uuid primary key,auth_user_id uuid,email text,name text,"group" text,
    can_approve boolean default false,can_cancel_others boolean default false,
    calendar_color_slot int,is_vip boolean default false,has_password boolean default true,
    account_status text default 'approved',declared_relation text,registration_request_id uuid,
    booking_access text default 'none',booking_access_request_id uuid,booking_access_requested_at timestamptz,
    is_disabled boolean default false,is_reservation_admin boolean default false,is_admin boolean default false,
    created_at timestamptz default now(),updated_at timestamptz default now());`);
  const app = express();
  app.use(express.json());
  app.get("/api/auth/config", (_q, s) =>
    s.json({ url: site, key: "local-fixture" }),
  );
  app.use("/api", loadUser);
  app.get("/api/admin/messages/unread", (_q, s) => s.json({ total: 0 }));
  app.use("/api", management, reviews);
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
  site = "http://127.0.0.1:" + server.address().port;
  const superUser = await person("Super administrateur", { staff: "super" });
  const admin = await person("Administrateur", { staff: "admin" });
  const member = await person("Membre");
  const committee = await person("Comité", { committee: true });
  const pending = await person("Demande protégée", {
    pending: true,
    relation: "proprietaire",
  });
  for (const [actor, status] of [
    [null, 401],
    [member, 403],
    [committee, 403],
    [pending, 403],
  ])
    await review(actor, pending, { group: "proprietaire" }, status);
  for (const permission of [
    "canApprove",
    "isAdmin",
    "isReservationAdmin",
    "canCancelOthers",
  ])
    await review(
      admin,
      pending,
      { group: "proprietaire", [permission]: true },
      403,
    );
  await review(admin, pending, { group: "invalid" }, 400);
  assert.equal((await api(pending, "/me")).accountStatus, "pending");
  await api(admin, "/admin/accounts", "GET", undefined, 403);
  await api(
    admin,
    "/admin/accounts/" + member.id,
    "PATCH",
    { group: "proprietaire", canApprove: false, isDisabled: false },
    403,
  );
  for (const group of [
    "proprietaire",
    "ancien_proprietaire",
    "famille",
    "ami",
    "public",
  ]) {
    const applicant = await person("API " + group, { pending: true });
    const result = await review(admin, applicant, { group });
    assert.equal(result.group, group);
    assert.equal(result.canApprove, false);
    assert.equal(result.bookingAccess, "none");
    await review(admin, applicant, {}, 409);
  }
  await review(superUser, pending, {
    group: "proprietaire",
    canApprove: true,
    canBook: true,
  });
  assert.equal((await api(pending, "/me")).canApprove, true);
  const denied = await person("Refus", {
    pending: true,
    relation: "ancien_proprietaire",
  });
  const refused = await review(admin, denied, {
    decision: "deny",
    group: "ancien_proprietaire",
  });
  assert.equal(refused.accountStatus, "denied");
  assert.equal(refused.group, "public");
  console.log(
    "PASS: registration role assignment, invalid role rejection, protected permissions, unauthorized actors, manual role override, duplicate decisions and refusal.",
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
    for (const [actor, width] of [
      [superUser, 1280],
      [admin, 375],
    ]) {
      const applicants = [];
      for (const [relation, expected] of [
        ["proprietaire", "proprietaire"],
        ["ancien_proprietaire", "ancien_proprietaire"],
        ["ami_famille", "ami"],
        ["location", "public"],
        [null, "public"],
        ["unknown", "public"],
      ])
        applicants.push({
          ...(await person("Inscription " + (relation ?? "sans lien"), {
            pending: true,
            relation,
          })),
          relation,
          expected,
        });
      const context = await browser.newContext({
        viewport: { width, height: 900 },
      });
      context.setDefaultTimeout(10000);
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
                email: p.email,
                aud: "authenticated",
                role: "authenticated",
              },
            }),
          ),
        actor,
      );
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(site + "/tableau-de-bord?onglet=comptes");
      for (const applicant of applicants) {
        const card = page
          .locator("article.access-queue-item")
          .filter({ hasText: applicant.email });
        const select = card.getByLabel("Rôle à attribuer");
        await select.waitFor();
        assert.equal(await select.inputValue(), applicant.expected);
        assert.equal(
          await card
            .getByLabel("Autoriser à faire des réservations")
            .isChecked(),
          false,
        );
        assert.equal(
          await card
            .getByLabel("Recevoir et traiter les demandes de séjour")
            .count(),
          actor === superUser && applicant.relation === "proprietaire" ? 1 : 0,
        );
        if (applicant.relation === "ancien_proprietaire")
          await card.screenshot({
            path: join(screenshots, "registration-" + width + ".png"),
          });
        if (applicant.relation === "ami_famille") {
          await select.selectOption("famille");
          applicant.expected = "famille";
          const refreshed = page.waitForResponse(
            (r) =>
              r.request().method() === "GET" &&
              /\/api\/admin\/(accounts|requests)$/.test(r.url()),
          );
          await page.evaluate(() =>
            window.dispatchEvent(new Event("visibilitychange")),
          );
          await refreshed;
          assert.equal(
            await select.inputValue(),
            "famille",
            "refetch preserves the approver’s choice",
          );
        }
        const decision = page.waitForResponse(
          (r) =>
            r.url().endsWith("/" + applicant.id + "/registration") &&
            r.request().method() === "POST",
        );
        await card
          .getByRole("button", { name: "Approuver le compte", exact: true })
          .click();
        assert.equal((await decision).status(), 200);
        await card.waitFor({ state: "detached" });
        const {
          rows: [saved],
        } = await pool.query(
          'select "group",account_status,can_approve,booking_access,is_admin,is_reservation_admin from users where id=$1',
          [applicant.id],
        );
        assert.deepEqual(saved, {
          group: applicant.expected,
          account_status: "approved",
          can_approve: false,
          booking_access: "none",
          is_admin: false,
          is_reservation_admin: false,
        });
      }
      // The emailed single-request view uses the same defaults and can refuse.
      const direct = await person("Demande par courriel", {
        pending: true,
        relation: "ancien_proprietaire",
      });
      await page.goto(
        site + "/tableau-de-bord?onglet=comptes&demande=" + direct.requestId,
      );
      const card = page.locator("article.access-queue-item");
      await card.getByLabel("Rôle à attribuer").waitFor();
      assert.equal(
        await card.getByLabel("Rôle à attribuer").inputValue(),
        "ancien_proprietaire",
      );
      await card.getByRole("button", { name: "Refuser l’inscription" }).click();
      await card.getByText("Inscription refusée.", { exact: true }).waitFor();
      assert.equal((await api(direct, "/me")).accountStatus, "denied");
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log(
      "PASS: desktop Super Admin and mobile Admin; all relationship defaults, missing/unknown fallback, overrides survive refetch, stored approval roles, separate permissions, direct review links and refusal; no browser errors.",
    );
  }
} finally {
  await browser?.close();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  await pool.end();
  globalThis.fetch = realFetch;
  await rm(temp, { recursive: true, force: true });
}
