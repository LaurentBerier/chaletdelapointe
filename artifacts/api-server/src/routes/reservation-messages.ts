import { Router, type IRouter, type RequestHandler } from "express";
import { pool } from "../../../../lib/db/src/index.js";
import importMail from "./import-reservation-mail.js";
import { requireStaff } from "../middlewares/auth.js";
import {
  deliverReply,
  inTransaction,
  lock,
  MailError,
  messageSource,
  queueReply,
  resendKey,
  staffNotice,
  topicsSql,
  uuid,
} from "../lib/reservation-mail.js";

const router: IRouter = Router();
router.use("/admin/messages", requireStaff);
router.use(importMail);
router.param("topic", (_req, res, next, id) => {
  if (uuid.test(id)) next();
  else res.status(400).json({ error: "Conversation invalide." });
});
const handle =
  (handler: RequestHandler): RequestHandler =>
  async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (e) {
      if (e instanceof MailError)
        res.status(e.status).json({ error: e.message });
      else next(e);
    }
  };
router.get(
  "/admin/messages",
  handle(async (_req, res) => {
    const { rows } = await pool.query(
      `with topics as (${topicsSql}), recent as (
    select distinct on (coalesce(t.reservation_id,t.id)) coalesce(t.reservation_id,t.id) as topic, m.*
    from reservation_mail_messages m join reservation_mail_threads t on t.id=m.thread_id
    order by coalesce(t.reservation_id,t.id), m.created_at desc, m.seq desc),
    notices as (
      select b.reservation_id, max(b.sent_at) as at from booking_emails b
      join topics q on q.id=b.reservation_id and lower(b.recipient)=lower(q.email)
      where b.sent_at is not null and b.subject<>$1 group by b.reservation_id
    )
    select q.id,q.email,coalesce(nullif(q.name,q.email), first_guest.author,q.name) as name,
      q.subject,q."startDate",q."endDate",q.created_at as "createdAt",
      greatest(m.created_at,n.at,case when nullif(q.notes,'') is not null then q.created_at end) as "lastActivityAt",
      m.kind as "lastKind",m.author as "lastAuthor",m.state as "lastState"
    from topics q left join recent m on m.topic=q.id
    left join notices n on n.reservation_id=q.id
    left join lateral (select g.author from reservation_mail_messages g
      where q."startDate" is null and g.thread_id=q.id and g.kind='guest'
      order by g.created_at,g.seq limit 1) first_guest on true
    order by "lastActivityAt" desc nulls last, q.created_at desc, q.id`,
      [staffNotice],
    );
    res.json(rows);
  }),
);
router.get(
  "/admin/messages/:topic",
  handle(async (req, res) => {
    const id = req.params.topic;
    const topic = (
      await pool.query("select * from (" + topicsSql + ") q where id=$1", [id])
    ).rows[0];
    if (!topic) throw new MailError(404, "Conversation introuvable.");
    const { rows: messages } = await pool.query(
      "select m.id,m.seq,max(m.seq) over () as version,m.kind,m.author,m.body,m.state,m.created_at as at,t.guest_email as email " +
        messageSource +
        " order by m.created_at,m.seq",
      [id],
    );
    const notices = topic.startDate
      ? (
          await pool.query(
            `select id,'system' as kind,'Chalet de la Pointe' as author,
    subject||E'\\n'||body as body, sent_at as at from booking_emails where reservation_id=$1 and sent_at is not null
    and lower(recipient)=lower($2) and subject<>$3 order by sent_at`,
            [id, topic.email, staffNotice],
          )
        ).rows
      : [];
    if (topic.notes)
      notices.push({
        id: "notes-" + id,
        kind: "note",
        author: topic.name,
        body: topic.notes,
        at: topic.created_at,
      });
    res.json({
      topic,
      recipient: messages.at(-1)?.email || topic.email,
      version: messages[0]?.version || "0",
      messages: [...notices, ...messages].sort(
        (a, b) => +new Date(a.at) - +new Date(b.at),
      ),
    });
  }),
);
router.post(
  "/admin/messages/:topic/replies",
  handle(async (req, res) => {
    const { requestId, version, body } = req.body ?? {};
    const id = String(req.params.topic);
    if (
      typeof requestId !== "string" ||
      !uuid.test(requestId) ||
      typeof version !== "string" ||
      !/^\d{1,20}$/.test(version) ||
      typeof body !== "string" ||
      !body.trim() ||
      body.length > 16000 ||
      body.includes("\0")
    )
      throw new MailError(400, "Réponse invalide (16 000 caractères maximum).");
    if (!resendKey())
      throw new MailError(503, "Le service d’envoi est indisponible.");
    await queueReply(id, req.user!, body.trim(), requestId, version);
    await deliverReply(requestId, id);
    res.json({ sent: true });
  }),
);
router.post(
  "/admin/messages/:topic/replies/:id/retry",
  handle(async (req, res) => {
    if (!uuid.test(String(req.params.id)))
      throw new MailError(400, "Réponse invalide.");
    await deliverReply(String(req.params.id), String(req.params.topic));
    res.json({ sent: true });
  }),
);
router.post(
  "/admin/messages/:topic/link",
  handle(async (req, res) => {
    const inquiry = String(req.params.topic),
      stay = req.body?.reservationId;
    if (typeof stay !== "string" || !uuid.test(stay) || stay === inquiry)
      throw new MailError(400, "Séjour invalide.");
    await inTransaction(async (client) => {
      for (const id of [inquiry, stay].sort()) await lock(client, id);
      const match = await client.query(
        `update reservation_mail_threads t set reservation_id=r.id
      from reservations r join users u on u.id=r.user_id
      where t.id=$1 and r.id=$2 and (t.reservation_id is null or t.reservation_id=r.id)
        and lower(t.guest_email)=lower(u.email) returning t.id`,
        [inquiry, stay],
      );
      if (!match.rowCount)
        throw new MailError(
          409,
          "Sélectionnez une réservation de cette personne. La demande a peut-être déjà été associée.",
        );
    });
    res.json({ id: stay });
  }),
);
export default router;
