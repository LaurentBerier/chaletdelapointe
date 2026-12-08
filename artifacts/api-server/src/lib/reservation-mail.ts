import { randomUUID } from "node:crypto";
import { pool, type PoolClient } from "../../../../lib/db/src/index.js";
import {
  mailboxes,
  isChaletMailbox,
  type Mailbox,
} from "../../../../lib/shared/mailboxes.js";

export const mailbox = "reservations@chaletdelapointe.com";
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const staffNotice = "Chalet St-Mathieu · Demande à approuver";

export function resendKey() {
  if (process.env.RESEND_API_KEY) return process.env.RESEND_API_KEY;
  try {
    const smtp = new URL(process.env.SMTP_URL || "");
    if (
      smtp.hostname === "smtp.resend.com" &&
      decodeURIComponent(smtp.username) === "resend"
    ) {
      return decodeURIComponent(smtp.password);
    }
  } catch {
    /* SMTP is optional. */
  }
  return undefined;
}

export async function inTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
export const lock = (client: PoolClient, key: string) =>
  client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);

// A stay is a topic even before its first message. An inquiry keeps its own
// email thread and reference when an administrator attaches it to a stay.
export const topicsSql = `
  select r.id, u.email, u.name, r.start_date::text as "startDate",
    r.end_date::text as "endDate", r.notes, r.created_at, null::text as subject,
    'reservations'::text as mailbox
  from reservations r join users u on u.id=r.user_id
  union all
  select t.id,t.guest_email,t.guest_email,null,null,null,t.created_at,t.subject,t.mailbox
  from reservation_mail_threads t where t.reservation_id is null`;

export const messageSource = `
  from reservation_mail_messages m join reservation_mail_threads t on t.id=m.thread_id
  where coalesce(t.reservation_id,t.id)=$1`;

export type GuestMessage = {
  mailbox?: Mailbox;
  source: string;
  email: string;
  name: string;
  subject: string;
  body: string;
  internetId?: string;
  references?: string[];
  at?: Date;
  legacyContact?: boolean;
};

export async function recordGuestMessage(mail: GuestMessage) {
  const box = mail.mailbox || "reservations";
  const source = box === "reservations" ? mail.source : box + "/" + mail.source;
  return inTransaction(async (client) => {
    await lock(client, "incoming:" + source);
    if (mail.internetId)
      await lock(
        client,
        "internet:" + box + ":" + mail.email + ":" + mail.internetId,
      );
    const existing = await client.query(
      `select 1 from reservation_mail_messages m join reservation_mail_threads t on t.id=m.thread_id
       where m.source_key=$1 or (t.mailbox=$7 and m.kind='guest' and lower(t.guest_email)=$3 and
         (m.internet_id=$2 or ($4 and m.internet_id is null and m.source_key like 'contact/%'
           and m.body=$5 and m.created_at between $6::timestamptz - interval '2 minutes'
                                               and $6::timestamptz + interval '2 minutes'))) limit 1`,
      [
        source,
        mail.internetId || null,
        mail.email,
        !!mail.legacyContact,
        mail.body,
        mail.at || null,
        box,
      ],
    );
    if (existing.rowCount) return false;
    const refs = mail.references || [];
    // A reference alone cannot attach another sender's mail to a stay.
    const tag =
      mail.subject.match(/\[CDLP-([0-9a-f]{16})\]/i)?.[1].toLowerCase() || null;
    let thread = (
      await client.query(
        `select t.* from reservation_mail_threads t where lower(t.guest_email)=lower($1) and t.mailbox=$4
       and (t.reference=$2 or exists(select from reservation_mail_messages m
         where m.thread_id=t.id and m.internet_id=any($3::text[])))
       order by (t.reference=$2) desc nulls last limit 1`,
        [mail.email, tag, refs, box],
      )
    ).rows[0];

    if (!thread && refs.length && box === "reservations") {
      const stay = (
        await client.query(
          `select r.id,u.email from booking_emails b join reservations r on r.id=b.reservation_id
         join users u on u.id=r.user_id where lower(u.email)=lower($1) and lower(b.recipient)=lower($1)
         and b.subject<>$2 and ('<'||b.id||'@chalet-booking>')=any($3::text[]) limit 1`,
          [mail.email, staffNotice, refs],
        )
      ).rows[0];
      if (stay) {
        await lock(client, stay.id);
        thread = await ensureStayThread(client, stay.id, stay.email);
      }
    }
    if (!thread) {
      thread = (
        await client.query(
          "insert into reservation_mail_threads(guest_email,subject,created_at,mailbox) values($1,$2,coalesce($3,now()),$4) returning *",
          [mail.email, mail.subject, mail.at || null, box],
        )
      ).rows[0];
    }
    await lock(client, thread.reservation_id || thread.id);
    await client.query(
      `insert into reservation_mail_messages
      (thread_id,kind,author,body,state,internet_id,source_key,created_at)
      values($1,'guest',$2,$3,'received',$4,$5,coalesce($6,now()))`,
      [
        thread.id,
        mail.name || mail.email,
        mail.body,
        mail.internetId || null,
        source,
        mail.at || null,
      ],
    );
    return true;
  });
}

export async function ensureStayThread(
  client: PoolClient,
  id: string,
  email: string,
) {
  await client.query(
    `insert into reservation_mail_threads(id,reservation_id,guest_email,subject)
    values($1,$1,$2,'Votre séjour au Chalet de la Pointe') on conflict(id) do nothing`,
    [id, email],
  );
  return (
    await client.query("select * from reservation_mail_threads where id=$1", [
      id,
    ])
  ).rows[0];
}

export class MailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function queueReply(
  topicId: string,
  user: { id: string; name: string },
  body: string,
  requestId: string,
  expected: string,
) {
  return inTransaction(async (client) => {
    await lock(client, topicId);
    const previous = (
      await client.query(
        `select m.id, m.body, m.admin_id, coalesce(t.reservation_id,t.id) as topic
      from reservation_mail_messages m join reservation_mail_threads t on t.id=m.thread_id where m.id=$1`,
        [requestId],
      )
    ).rows[0];
    if (previous) {
      if (
        previous.admin_id !== user.id ||
        previous.topic !== topicId ||
        previous.body !== body
      )
        throw new MailError(409, "Cette demande a déjà été utilisée.");
      return;
    }
    const topic = (
      await client.query("select * from (" + topicsSql + ") q where id=$1", [
        topicId,
      ])
    ).rows[0];
    if (!topic) throw new MailError(404, "Conversation introuvable.");
    const latest = (
      await client.query(
        "select m.*,max(m.seq) over () as version,t.guest_email,t.reference,t.subject " +
          messageSource +
          " order by m.created_at desc,m.seq desc limit 1",
        [topicId],
      )
    ).rows[0];
    if ((latest?.version || "0") !== expected)
      throw new MailError(
        409,
        "La conversation a changé. Relisez les derniers messages avant de répondre.",
      );
    if (
      latest?.state === "pending" &&
      Date.now() - new Date(latest.created_at).getTime() < 23 * 3600000
    )
      throw new MailError(409, "Un envoi est déjà en cours de vérification.");
    const thread = latest
      ? {
          id: latest.thread_id,
          guest_email: latest.guest_email,
          reference: latest.reference,
          subject: latest.subject,
        }
      : await ensureStayThread(client, topicId, topic.email);
    if (isChaletMailbox(thread.guest_email))
      throw new MailError(400, "Ce courriel provient d’une boîte du chalet.");
    const parent = (
      await client.query(
        `select internet_id from reservation_mail_messages
      where thread_id=$1 and internet_id is not null and kind='guest' order by created_at desc,seq desc limit 1`,
        [thread.id],
      )
    ).rows[0]?.internet_id;
    const subject = thread.subject
      .replace(/^(re\s*:\s*)+/i, "")
      .replace(/\s*\[CDLP-[a-f0-9]{16}\]/gi, "")
      .trim();
    const internetId = "<" + randomUUID() + "@chaletdelapointe.com>";
    const sender = mailboxes[topic.mailbox as Mailbox].address;
    const payload = {
      from: "Chalet de la Pointe <" + sender + ">",
      to: [thread.guest_email],
      reply_to: sender,
      subject:
        (latest ? "Re: " : "") + subject + " [CDLP-" + thread.reference + "]",
      text: body,
      headers: {
        "Message-ID": internetId,
        ...(parent ? { "In-Reply-To": parent, References: parent } : {}),
      },
    };
    await client.query(
      `insert into reservation_mail_messages(id,thread_id,kind,author,admin_id,body,state,internet_id,payload)
      values($1,$2,'admin',$3,$4,$5,'pending',$6,$7)`,
      [
        requestId,
        thread.id,
        user.name,
        user.id,
        body,
        internetId,
        JSON.stringify(payload),
      ],
    );
  });
}

// The saved payload and idempotency key survive an interrupted HTTP request.
export async function deliverReply(id: string, topicId: string) {
  const key = resendKey();
  if (!key) throw new MailError(503, "Le service d’envoi est indisponible.");
  const state = await inTransaction(async (client) => {
    await lock(client, topicId);
    const row = (
      await client.query(
        "select m.* " +
          messageSource +
          " and m.id=$2 and m.kind='admin' for update of m",
        [topicId, id],
      )
    ).rows[0];
    if (!row) throw new MailError(404, "Réponse introuvable.");
    if (row.state === "sent") return "sent";
    if (Date.now() - new Date(row.created_at).getTime() >= 23 * 3600000) {
      throw new MailError(
        409,
        "Le délai de vérification est dépassé. Vérifiez cet envoi dans Resend avant tout nouvel essai.",
      );
    }
    const latest = (
      await client.query(
        "select m.id " +
          messageSource +
          " order by m.created_at desc,m.seq desc limit 1",
        [topicId],
      )
    ).rows[0];
    if (latest?.id !== id)
      throw new MailError(
        409,
        "Une nouvelle réponse est arrivée. Relisez la conversation avant d’écrire.",
      );
    let result: Response;
    try {
      result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
          "Idempotency-Key": "chalet-reply/" + id,
        },
        body: JSON.stringify(row.payload),
        signal: AbortSignal.timeout(9000),
      });
    } catch {
      await client.query(
        "update reservation_mail_messages set state='pending' where id=$1",
        [id],
      );
      return "pending";
    }
    const receipt = (await result.json().catch(() => null)) as {
      id?: string;
    } | null;
    const next =
      result.ok && typeof receipt?.id === "string"
        ? "sent"
        : [400, 401, 403, 422].includes(result.status)
          ? "failed"
          : "pending";
    await client.query(
      "update reservation_mail_messages set state=$2 where id=$1",
      [id, next],
    );
    return next;
  });
  if (state !== "sent")
    throw new MailError(
      502,
      state === "failed"
        ? "Resend a refusé cet envoi."
        : "La réception par Resend reste à confirmer. Utilisez « Vérifier l’envoi » pour réessayer sans doublon.",
    );
}
