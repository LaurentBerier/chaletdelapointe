import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const temp = await mkdtemp(join(tmpdir(), "chalet-mail-test-"));
const bundle = join(temp, "routes.mjs");
await build({
  stdin: {
    contents: `
    export {default as router} from "../src/routes/reservation-messages.ts";
    export {receiveReservationMail} from "../src/routes/incoming-reservation-mail.ts";
    export {normalizeReceivedMail,isReservationRecipient,recipientMailboxes} from "../src/lib/received-mail.ts";
    export {recordGuestMessage} from "../src/lib/reservation-mail.ts";
    export {pool} from "../../../lib/db/src/index.ts";
  `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "esm",
  banner: {
    js: 'import {createRequire} from "node:module"; const require=createRequire(import.meta.url);',
  },
});
const {
  router,
  receiveReservationMail,
  normalizeReceivedMail,
  isReservationRecipient,
  recipientMailboxes,
  recordGuestMessage,
  pool,
} = await import(pathToFileURL(bundle).href);
await rm(temp, { recursive: true, force: true });

const staff = { id: randomUUID(), name: "Camille", isReservationAdmin: true };
const stay = randomUUID(),
  otherStay = randomUUID(),
  guest = randomUUID();
const email = "guest@example.test";
const secret = randomBytes(32);
process.env.RESERVATION_MAIL_WEBHOOK_SECRET =
  "whsec_" + secret.toString("base64");
process.env.RESERVATION_MAIL_READ_KEY = "test-only";
process.env.RESERVATION_MAIL_INBOUND_ADDRESS =
  "reservations@chalet.example.test";
process.env.ADMIN_MAIL_INBOUND_ADDRESS = "admin@chalet.example.test";
process.env.RESEND_API_KEY = "test-only";
let incoming = {},
  sent = [];
let failOnce = false;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://api.resend.com/emails/receiving/"))
    return Response.json(incoming);
  assert.equal(url, "https://api.resend.com/emails");
  sent.push({ headers: init.headers, payload: JSON.parse(String(init.body)) });
  if (failOnce) {
    failOnce = false;
    throw new Error("simulated lost receipt");
  }
  return Response.json({ id: randomUUID() });
};

function call(handler, request) {
  return new Promise((resolve, reject) => {
    let code = 200;
    const response = {
      status(n) {
        code = n;
        return this;
      },
      json(data) {
        resolve({ code, data });
      },
      sendStatus(n) {
        resolve({ code: n, data: null });
      },
    };
    const next = (error) => reject(error || new Error("No matching route"));
    Promise.resolve(handler(request, response, next)).catch(reject);
  });
}
const route = (method, path, body = {}, user = staff) =>
  call(router, { method, url: "/admin/messages" + path, body, user });
const webhook = (
  valid,
  id = randomUUID(),
  to = "reservations@chalet.example.test",
) => {
  const raw = Buffer.from(
    JSON.stringify({
      type: "email.received",
      data: { email_id: id, to: [to] },
    }),
  );
  const timestamp = String(Math.floor(Date.now() / 1000)),
    event = randomUUID();
  const h = {
    "svix-timestamp": timestamp,
    "svix-id": event,
    "svix-signature":
      "v1," +
      createHmac("sha256", secret)
        .update(event + "." + timestamp + ".")
        .update(valid ? raw : "wrong")
        .digest("base64"),
  };
  return call(receiveReservationMail, { body: raw, get: (k) => h[k] });
};
assert.equal((await route("GET", "", {}, null)).code, 401);
assert.equal(
  (
    await route(
      "GET",
      "",
      {},
      { isAdmin: false, isReservationAdmin: false, canApprove: true },
    )
  ).code,
  403,
);
assert.equal((await route("GET", "/bad-id", {}, staff)).code, 400);
assert.equal(
  (await route("POST", "/" + stay + "/replies", { body: "  " }, staff)).code,
  400,
);
assert.equal((await webhook(false)).code, 401);
for (const [method, path, body] of [
  ["GET", "/unread", {}],
  ["GET", "/" + stay, {}],
  ["POST", "/" + stay + "/read", { version: "1" }],
  ["POST", "/" + stay + "/replies", { body: "Bonjour" }],
  ["POST", "/" + stay + "/link", { reservationId: otherStay }],
]) {
  assert.equal((await route(method, path, body, null)).code, 401);
  assert.equal(
    (
      await route(method, path, body, {
        isAdmin: false,
        isReservationAdmin: false,
      })
    ).code,
    403,
  );
}
assert.deepEqual(recipientMailboxes(["Admin <ADMIN@chaletdelapointe.com>"]), [
  "admin",
]);
assert.deepEqual(
  recipientMailboxes(["admin@chaletdelapointe.com.attacker.test"]),
  [],
);
assert.deepEqual(
  recipientMailboxes(["admin@chalet.example.test"], {
    admin: process.env.ADMIN_MAIL_INBOUND_ADDRESS,
  }),
  ["admin"],
);
assert.deepEqual(
  recipientMailboxes([
    "admin@chaletdelapointe.com",
    "reservations@chaletdelapointe.com",
  ]),
  ["reservations", "admin"],
);
assert.equal(
  (await webhook(true, randomUUID(), "other@example.test")).code,
  204,
);
console.log(
  "Passed admin role, request validation, webhook signature and recipient checks.",
);

const alias = "reservations@chaletdelapointe.com";
const formDate = "2025-03-03T14:30:00Z";
const formMail = normalizeReceivedMail(
  {
    from: "Chalet <" + alias + ">",
    headers: { "Reply-To": email },
    created_at: formDate,
    subject: "Chalet de la Pointe · Message de Camille",
    text:
      "Nom : Camille\r\nCourriel : " +
      email +
      "\r\nDates souhaitées : juin\r\n\r\nDeux nuits ?",
    message_id: "<form@example.test>",
  },
  "archive/example",
);
assert.equal(formMail.name, "Camille");
assert.equal(formMail.email, email);
assert.equal(formMail.body, "Dates souhaitées : juin\n\nDeux nuits ?");
assert.equal(formMail.at.toISOString(), new Date(formDate).toISOString());
assert.ok(
  isReservationRecipient([
    "Other <other@example.test>, Chalet <" + alias + ">",
  ]),
);
assert.equal(
  normalizeReceivedMail({ from: alias, subject: "Notification" }, "example")
    .email,
  alias,
);
assert.equal((await route("POST", "/import", {}, staff)).code, 403);
console.log(
  "Passed archived contact date, reply address, recipient and import permission checks.",
);

if (!process.env.CHALET_MAIL_TEST_DATABASE) {
  console.log(
    "PostgreSQL integration cases require a disposable chalet_mail_test database.",
  );
} else {
  const connection = new URL(process.env.DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname));
  assert.equal(connection.pathname, "/chalet_mail_test");
  assert.equal(
    (await pool.query("select to_regclass('public.reservations') as existing"))
      .rows[0].existing,
    null,
    "Use a fresh, empty test database.",
  );
  await pool.query(`
    do $$ begin
      if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select from pg_roles where rolname='chalet_web') then create role chalet_web; end if;
    end $$;
    create table users(id uuid primary key,email text,name text);
    create table reservations(id uuid primary key,user_id uuid,start_date date,end_date date,notes text,created_at timestamptz default now());
    create table booking_emails(id uuid primary key,reservation_id uuid,recipient text,subject text,body text,sent_at timestamptz);
  `);
  const migration = new URL(
    "../../../supabase/migrations/20261207172934_reservation_messages.sql",
    import.meta.url,
  );
  await pool.query(readFileSync(migration, "utf8"));
  await pool.query(
    readFileSync(
      new URL(
        "../../../supabase/migrations/20261208043258_admin_mail_and_read_receipts.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await pool.query(
    "insert into users values ($1,$2,'Guest'),($3,'staff@example.test','Camille')",
    [guest, email, staff.id],
  );
  await pool.query(
    "insert into reservations(id,user_id,start_date,end_date) values ($1,$2,'2027-02-01','2027-02-04'),($3,$2,'2027-06-10','2027-06-14')",
    [stay, guest, otherStay],
  );
  assert.equal((await route("GET", "")).data.length, 2);
  const contactId = randomUUID();
  incoming = {
    from: "Guest <" + email + ">",
    subject: "Which dates?",
    text: "Bonjour",
    message_id: "<initial@example.test>",
  };
  await Promise.all([webhook(true, contactId), webhook(true, contactId)]);
  const inquiry = (await route("GET", "")).data.find((t) => !t.startDate).id;
  assert.equal((await route("GET", "/" + inquiry)).data.messages.length, 1);
  assert.equal(
    (await route("POST", "/" + inquiry + "/link", { reservationId: stay }))
      .code,
    200,
  );
  const detail = await route("GET", "/" + stay);
  const reply = {
    requestId: randomUUID(),
    version: detail.data.version,
    body: "Oui, le chalet est disponible.",
  };
  const outcomes = await Promise.all([
    route("POST", "/" + stay + "/replies", reply),
    route("POST", "/" + stay + "/replies", {
      ...reply,
      requestId: randomUUID(),
    }),
  ]);
  assert.deepEqual(outcomes.map((r) => r.code).sort(), [200, 409]);
  const winning = sent[0];
  assert.deepEqual(winning.payload.to, [email]);
  assert.equal(
    winning.payload.from,
    "Chalet de la Pointe <reservations@chaletdelapointe.com>",
  );
  assert.equal(winning.payload.reply_to, "reservations@chaletdelapointe.com");
  assert.equal(
    winning.payload.headers["In-Reply-To"],
    "<initial@example.test>",
  );
  const history = await route("GET", "/" + stay);
  assert.equal(history.data.messages.at(-1).author, "Camille");
  assert.equal(history.data.messages.at(-1).state, "sent");
  const same = await route("POST", "/" + stay + "/replies", {
    ...reply,
    requestId: history.data.messages.at(-1).id,
  });
  assert.equal(same.code, 200);
  assert.equal(sent.length, 1);
  incoming = {
    ...incoming,
    subject: winning.payload.subject,
    text: "Merci!",
    message_id: "<next@example.test>",
  };
  await webhook(true);
  assert.equal((await route("GET", "/" + stay)).data.messages.length, 3);
  assert.equal((await route("GET", "/" + otherStay)).data.messages.length, 0);
  incoming = { ...incoming, from: "stranger@example.test" };
  await webhook(true);
  assert.equal((await route("GET", "/" + stay)).data.messages.length, 3);
  const stranger = (await route("GET", "")).data.find(
    (t) => t.email === "stranger@example.test",
  );
  assert.equal(
    (await route("POST", "/" + stranger.id + "/link", { reservationId: stay }))
      .code,
    409,
  );
  failOnce = true;
  const retryId = randomUUID();
  assert.equal(
    (
      await route("POST", "/" + otherStay + "/replies", {
        requestId: retryId,
        version: "0",
        body: "Bonjour.",
      })
    ).code,
    502,
  );
  assert.equal(
    (await route("POST", "/" + otherStay + "/replies/" + retryId + "/retry"))
      .code,
    200,
  );
  assert.deepEqual(sent.at(-1), sent.at(-2));
  assert.equal(await recordGuestMessage(formMail), true);
  assert.equal(
    await recordGuestMessage({ ...formMail, source: "resend/other-copy" }),
    false,
  );
  const inbox = (await route("GET", "")).data;
  const formRow = inbox.find(
    (row) => row.subject === "Chalet de la Pointe · Message de Camille",
  );
  assert.equal(formRow.name, "Camille");
  assert.equal(+new Date(formRow.lastActivityAt), +formMail.at);
  const dated = inbox.map((row) =>
    row.lastActivityAt ? +new Date(row.lastActivityAt) : -Infinity,
  );
  assert.deepEqual(
    dated,
    dated.toSorted((a, b) => b - a),
  );
  const perms = await pool.query(
    "select has_table_privilege('authenticated','reservation_mail_messages','select') as member,has_table_privilege('chalet_web','reservation_mail_messages','insert') as server",
  );
  assert.deepEqual(perms.rows[0], { member: false, server: true });
  const superAdmin = { id: randomUUID(), name: "Autre admin", isAdmin: true };
  await pool.query(
    "insert into users values ($1,'admin@example.test','Autre admin')",
    [superAdmin.id],
  );
  incoming = {
    from: "Guest <" + email + ">",
    subject: winning.payload.subject,
    text: "Facture pour le chalet",
    message_id: "<initial@example.test>",
    headers: { "In-Reply-To": winning.payload.headers["Message-ID"] },
  };
  const adminEvent = randomUUID();
  await Promise.all([
    webhook(true, adminEvent, process.env.ADMIN_MAIL_INBOUND_ADDRESS),
    webhook(true, adminEvent, process.env.ADMIN_MAIL_INBOUND_ADDRESS),
  ]);
  let adminTopic = (await route("GET", "")).data.find(
    (t) => t.mailbox === "admin",
  );
  assert.ok(adminTopic);
  assert.equal(
    adminTopic.startDate,
    null,
    "Admin mail must not join a reservation through a forged reference",
  );
  assert.equal(adminTopic.unreadCount, 1);
  const adminDetail = (await route("GET", "/" + adminTopic.id)).data;
  assert.equal(
    adminDetail.messages.length,
    1,
    "Concurrent webhook retries must not duplicate mail",
  );
  assert.equal(adminDetail.sender, "admin@chaletdelapointe.com");
  assert.equal(
    (
      await route("POST", "/" + adminTopic.id + "/link", {
        reservationId: stay,
      })
    ).code,
    409,
  );
  assert.equal(
    (await route("GET", "/" + adminTopic.id, {}, superAdmin)).code,
    200,
  );
  const beforeRead = (await route("GET", "/unread")).data.total;
  assert.ok(beforeRead > 0);
  assert.equal(
    (
      await route("POST", "/" + adminTopic.id + "/read", {
        version: adminDetail.version,
        userId: superAdmin.id,
      })
    ).code,
    200,
  );
  assert.equal((await route("GET", "/unread")).data.total, beforeRead - 1);
  assert.equal(
    (await route("GET", "")).data.find((t) => t.id === adminTopic.id)
      .unreadCount,
    0,
  );
  assert.equal(
    (await route("GET", "", {}, superAdmin)).data.find(
      (t) => t.id === adminTopic.id,
    ).unreadCount,
    1,
    "Reading must only affect the signed-in administrator",
  );
  incoming = {
    ...incoming,
    message_id: "<admin-next@example.test>",
    text: "Une précision",
    subject: adminDetail.topic.subject.replace(/\[CDLP-[a-f0-9]+\]/i, ""),
  };
  const adminThread = (
    await pool.query(
      "select reference from reservation_mail_threads where id=$1",
      [adminTopic.id],
    )
  ).rows[0];
  incoming.subject += " [CDLP-" + adminThread.reference + "]";
  await webhook(true, randomUUID(), process.env.ADMIN_MAIL_INBOUND_ADDRESS);
  await route("POST", "/" + adminTopic.id + "/read", {
    version: adminDetail.version,
  });
  assert.equal(
    (await route("GET", "")).data.find((t) => t.id === adminTopic.id)
      .unreadCount,
    1,
    "A message arriving after the displayed version must remain unread",
  );
  const updatedAdmin = (await route("GET", "/" + adminTopic.id)).data;
  await route("POST", "/" + adminTopic.id + "/read", {
    version: updatedAdmin.version,
  });
  await route("POST", "/" + adminTopic.id + "/read", { version: "0" });
  assert.equal(
    (await route("GET", "")).data.find((t) => t.id === adminTopic.id)
      .unreadCount,
    0,
    "Late acknowledgments must not move read state backwards",
  );
  assert.equal(
    (
      await route("POST", "/" + adminTopic.id + "/replies", {
        requestId: randomUUID(),
        version: updatedAdmin.version,
        body: "Bien reçu.",
      })
    ).code,
    200,
  );
  assert.equal(
    sent.at(-1).payload.from,
    "Chalet de la Pointe <admin@chaletdelapointe.com>",
  );
  assert.equal(sent.at(-1).payload.reply_to, "admin@chaletdelapointe.com");
  assert.equal(
    (await route("GET", "")).data.find((t) => t.id === adminTopic.id)
      .unreadCount,
    0,
    "Outgoing replies are not incoming unread mail",
  );
  assert.equal(
    (
      await route("POST", "/" + adminTopic.id + "/read", {
        version: "9223372036854775808",
      })
    ).code,
    400,
  );
  const readPerms = await pool.query(
    "select has_table_privilege('anon','reservation_mail_reads','select') as anonymous,has_table_privilege('authenticated','reservation_mail_reads','select') as member,has_table_privilege('chalet_web','reservation_mail_reads','insert') as server",
  );
  assert.deepEqual(readPerms.rows[0], {
    anonymous: false,
    member: false,
    server: true,
  });
  // The application database role can read/write acknowledgments with RLS on.
  const roleClient = await pool.connect();
  try {
    await roleClient.query("set role chalet_web");
    assert.ok(
      (await roleClient.query("select * from reservation_mail_reads")).rows
        .length,
    );
    await roleClient.query(
      "update reservation_mail_reads set last_read_seq=last_read_seq",
    );
  } finally {
    await roleClient.query("reset role");
    roleClient.release();
  }
  console.log(
    "Passed admin mailbox isolation, both admin roles, correct sender, per-user unread counts, concurrent arrivals and read-receipt RLS checks.",
  );
  console.log(
    "Passed PostgreSQL history, threading, attachment, concurrency, attribution, retry and permissions checks.",
  );
}
await pool.end();
