// /yonetim altındaki genel bölümler: pano, mesajlar, sayfa metinleri, ayarlar, giden posta,
// işlem kaydı, hesap güvenliği ve kullanım kılavuzu.
import { Hono } from "hono";
import {
  findPageForm,
  findSettingForm,
  loadSettingOptions,
  PAGE_FORMS,
  parseSettingsForm,
  SETTING_FORMS,
  type SettingOptions,
  type SettingsForm,
  type SettingValues,
  saveSettingsForm,
  settingToValues,
  settingVersion,
} from "../../admin/settings-forms.ts";
import { GUIDE_MD } from "../../generated/guide.ts";
import { replaceRecoveryCodes, resetSecondFactorStatements } from "../../lib/admin-auth.ts";
import { auditStatement } from "../../lib/audit.ts";
import { addDays, nowIso, pagination } from "../../lib/db.ts";
import { readStoredEmail } from "../../lib/email.ts";
import { HttpError } from "../../lib/http.ts";
import { purgePages } from "../../lib/page-cache.ts";
import { CHAT_ROOM_SETTINGS, loadSettings, type Settings } from "../../lib/settings.ts";
import { loadPanelCalendar } from "../../services/calendar.ts";
import { refreshOpenChatRooms } from "../../services/chat.ts";
import type { AppEnv } from "../../types.ts";
import {
  AccountView,
  AuditLogView,
  type AuditRow,
  type DashboardData,
  DashboardView,
  GuideView,
  MessageListView,
  type MessageRow,
  type MessageStatus,
  MessageView,
  OutboxListView,
  OutboxMessageView,
  type OutboxRow,
  type OutboxStatus,
  outboxKindLabel,
  PageIndexView,
  RecoveryCodesView,
  SettingsFormView,
} from "../../views/admin/system.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin, text } from "./support.tsx";

export const systemRoutes = new Hono<AppEnv>();

function purge(c: AdminCtx, paths: string[]): void {
  if (paths.length === 0) return;
  c.executionCtx.waitUntil(purgePages(c.var.config.origin, [...new Set(paths)]).catch(() => undefined));
}

// ---------------------------------------------------------------------------------------------------
// Pano

/** Panelin ana sayfasındaki "Takvimde sıradakiler" kartında en çok kayıt. */
const DASHBOARD_CALENDAR_ITEMS = 5;

systemRoutes.get("/", async (c) => {
  const db = c.env.DB;
  const calendar = await loadPanelCalendar(db, Date.now(), DASHBOARD_CALENDAR_ITEMS);
  const [counts, pending, messages] = await db.batch([
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM questions WHERE status = 'pending') AS pending,
                (SELECT COUNT(*) FROM question_comments WHERE status = 'pending') AS pendingComments,
                (SELECT COUNT(*) FROM questions WHERE status = 'published') AS published,
                (SELECT COUNT(*) FROM questions WHERE answered_at >= ?) AS answeredWeek,
                (SELECT COUNT(*) FROM contact_messages WHERE status = 'new') AS newMessages,
                (SELECT COUNT(*) FROM books) AS books,
                (SELECT COUNT(*) FROM videos) AS videos,
                (SELECT COUNT(*) FROM email_outbox WHERE status = 'failed') AS failedEmails,
                (SELECT COUNT(*) FROM email_outbox WHERE status = 'stored') AS storedEmails`,
      )
      .bind(addDays(Date.now(), -7)),
    db.prepare(
      `SELECT q.id, q.body, q.created_at, e.name AS exam_name
         FROM questions q LEFT JOIN exams e ON e.id = q.exam_id
        WHERE q.status = 'pending' ORDER BY q.created_at LIMIT 5`,
    ),
    db.prepare(
      "SELECT id, name, message, created_at FROM contact_messages WHERE status = 'new' ORDER BY created_at DESC LIMIT 5",
    ),
  ]);
  const data: DashboardData = {
    counts: (counts?.results[0] as DashboardData["counts"] | undefined) ?? {
      pending: 0,
      pendingComments: 0,
      published: 0,
      answeredWeek: 0,
      newMessages: 0,
      books: 0,
      videos: 0,
      failedEmails: 0,
      storedEmails: 0,
    },
    pending: (pending?.results ?? []) as DashboardData["pending"],
    messages: (messages?.results ?? []) as DashboardData["messages"],
    calendar,
  };
  const admin = requireAdmin(c);
  return renderAdmin(
    c,
    { title: "Panel", lead: `Hoş geldiniz, ${admin.email}.` },
    <DashboardView config={c.var.config} data={data} />,
  );
});

// ---------------------------------------------------------------------------------------------------
// Mesajlar

const MESSAGE_STATUSES: readonly MessageStatus[] = ["new", "read", "archived"];

systemRoutes.get("/mesajlar", async (c) => {
  const requested = c.req.query("durum") ?? "new";
  const tab =
    requested === "hepsi" || MESSAGE_STATUSES.includes(requested as MessageStatus)
      ? (requested as MessageStatus | "hepsi")
      : "new";
  const { page, limit, offset } = pagination(c.req.query("sayfa"), 30);
  const db = c.env.DB;
  const where = tab === "hepsi" ? "" : "WHERE status = ?";
  const params = tab === "hepsi" ? [] : [tab];
  const [countsResult, totalResult, itemsResult] = await db.batch([
    db.prepare("SELECT status, COUNT(*) AS n FROM contact_messages GROUP BY status"),
    db.prepare(`SELECT COUNT(*) AS n FROM contact_messages ${where}`).bind(...params),
    db
      .prepare(
        `SELECT id, name, email, phone, message, status, consent_version, created_at FROM contact_messages ${where}
          ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, limit, offset),
  ]);
  const counts: Record<string, number> = {};
  for (const row of (countsResult?.results ?? []) as { status: string; n: number }[]) counts[row.status] = row.n;
  const total = Number((totalResult?.results[0] as { n?: number } | undefined)?.n ?? 0);
  return renderAdmin(
    c,
    { title: "Mesajlar", lead: "İletişim formundan gelen mesajlar." },
    <MessageListView
      tab={tab}
      counts={counts}
      items={(itemsResult?.results ?? []) as MessageRow[]}
      page={page}
      totalPages={Math.max(1, Math.ceil(total / limit))}
    />,
  );
});

systemRoutes.get("/mesajlar/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const db = c.env.DB;
  const message = await db
    .prepare(
      "SELECT id, name, email, phone, message, status, consent_version, created_at FROM contact_messages WHERE id = ?",
    )
    .bind(id)
    .first<MessageRow>();
  if (!message) throw new HttpError(404, "Mesaj bulunamadı; silinmiş olabilir.");
  // Açılan mesaj okundu sayılır (tarayıcının ön yüklemesi hariç).
  if (message.status === "new" && !c.req.header("Sec-Purpose")) {
    await db
      .prepare("UPDATE contact_messages SET status = 'read', updated_at = ? WHERE id = ? AND status = 'new'")
      .bind(nowIso(), id)
      .run();
    message.status = "read";
  }
  const settings = await loadSettings(db);
  return renderAdmin(
    c,
    { title: message.name, lead: <a href="/yonetim/mesajlar">← Mesajlar</a> },
    <MessageView
      csrf={requireAdmin(c).csrf}
      message={message}
      replySubject={`${settings.site.name}: mesajınız hakkında`}
    />,
  );
});

systemRoutes.post("/mesajlar/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const action = text(form, "islem");
  const db = c.env.DB;
  const now = nowIso();
  const location = `/yonetim/mesajlar/${id}`;
  const statusFor: Record<string, MessageStatus> = { okundu: "read", okunmadi: "new", arsivle: "archived" };
  if (action === "sil") {
    const [deleted] = await db.batch([
      db.prepare("DELETE FROM contact_messages WHERE id = ?").bind(id),
      db
        .prepare(
          "INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) SELECT ?, ?, 'message.delete', 'contact_messages', ?, '{}' WHERE changes() > 0",
        )
        .bind(now, admin.email, String(id)),
    ]);
    if ((deleted?.meta.changes ?? 0) === 0)
      return redirectWith(c, "/yonetim/mesajlar", { kind: "warning", message: "Mesaj zaten silinmiş." });
    return redirectWith(c, "/yonetim/mesajlar", { kind: "success", message: "Mesaj silindi." });
  }
  const status = statusFor[action];
  if (!status) throw new HttpError(400, "Bilinmeyen işlem.");
  const [updated] = await db.batch([
    db.prepare("UPDATE contact_messages SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, id),
    auditStatement(db, admin.email, "message.update", "contact_messages", id, { status }),
  ]);
  if ((updated?.meta.changes ?? 0) === 0) throw new HttpError(404, "Mesaj bulunamadı; silinmiş olabilir.");
  const messages: Record<MessageStatus, string> = {
    read: "Mesaj arşivden çıkarıldı.",
    new: "Mesaj okunmadı olarak işaretlendi.",
    archived: "Mesaj arşivlendi.",
  };
  return redirectWith(c, status === "archived" ? "/yonetim/mesajlar" : location, {
    kind: "success",
    message: messages[status],
  });
});

// ---------------------------------------------------------------------------------------------------
// Sayfa metinleri ve ayarlar

interface FormState {
  values: SettingValues;
  errors: Record<string, string>;
  version: string;
  updatedAt: string;
  updatedBy: string;
  /** Seçim alanlarının seçenekleri (ör. geçmiş yayınların serisi). */
  options: SettingOptions;
}

async function formState(db: D1Database, form: SettingsForm, settings: Settings): Promise<FormState> {
  const [version, options] = await Promise.all([settingVersion(db, form.key), loadSettingOptions(db, form)]);
  return {
    values: settingToValues(form, settings),
    errors: {},
    version: version.updatedAt,
    updatedAt: version.updatedAt,
    updatedBy: version.updatedBy,
    options,
  };
}

systemRoutes.get("/sayfalar", (c) =>
  renderAdmin(
    c,
    { title: "Sayfa metinleri", lead: "Sitedeki sayfaların yazıları ve görselleri." },
    <PageIndexView forms={PAGE_FORMS} />,
  ),
);

function renderPageForm(c: AdminCtx, form: SettingsForm, state: FormState, status: 200 | 409 | 422 = 200) {
  return renderAdmin(
    c,
    {
      title: form.title,
      lead: (
        <>
          <a href="/yonetim/sayfalar">← Sayfa metinleri</a> · {form.lead}
        </>
      ),
      status,
      ...(Object.keys(state.errors).length > 0 ? { flash: null } : {}),
    },
    <SettingsFormView
      config={c.var.config}
      csrf={requireAdmin(c).csrf}
      form={form}
      action={`/yonetim/sayfalar/${form.slug}`}
      values={state.values}
      errors={state.errors}
      version={state.version}
      updatedAt={state.updatedAt}
      updatedBy={state.updatedBy}
      options={state.options}
    />,
  );
}

systemRoutes.get("/sayfalar/:slug", async (c) => {
  const form = findPageForm(c.req.param("slug"));
  if (!form) throw new HttpError(404);
  const settings = await loadSettings(c.env.DB);
  return renderPageForm(c, form, await formState(c.env.DB, form, settings));
});

async function renderSettingsPage(c: AdminCtx, override?: { form: SettingsForm; state: FormState; status: 409 | 422 }) {
  const db = c.env.DB;
  const settings = await loadSettings(db);
  const states = await Promise.all(SETTING_FORMS.map((form) => formState(db, form, settings)));
  const admin = requireAdmin(c);
  return renderAdmin(
    c,
    {
      title: "Ayarlar",
      lead: "Sitenin renk teması, soru, yorum ve iletişim formlarının çalışması, canlı sohbetin bağlantı sınırı, yasaklı kelimeler ve kişisel verilerin saklama süreleri.",
      ...(override ? { status: override.status, flash: null } : {}),
    },
    SETTING_FORMS.map((form, index) => {
      const state = override && override.form === form ? override.state : (states[index] as FormState);
      return (
        <SettingsFormView
          config={c.var.config}
          csrf={admin.csrf}
          form={form}
          action={`/yonetim/ayarlar/${form.slug}`}
          values={state.values}
          errors={state.errors}
          version={state.version}
          updatedAt={state.updatedAt}
          updatedBy={state.updatedBy}
          options={state.options}
          showTitle
        />
      );
    }),
  );
}

systemRoutes.get("/ayarlar", (c) => renderSettingsPage(c));

async function saveForm(c: AdminCtx, form: SettingsForm, kind: "page" | "setting"): Promise<Response> {
  const admin = requireAdmin(c);
  const db = c.env.DB;
  const data = await adminForm(c);
  const [settings, options] = await Promise.all([loadSettings(db), loadSettingOptions(db, form)]);
  const version = text(data, "surum");
  const { value, values, errors, images } = parseSettingsForm(form, data, settings, options);
  const fail = async (failErrors: Record<string, string>, status: 409 | 422) => {
    for (const image of images) {
      if (image.file && !failErrors[image.field]) {
        failErrors[image.field] =
          "Güvenlik gereği seçtiğiniz görsel formla birlikte saklanmadı; kaydetmeden önce görseli yeniden seçin.";
      }
    }
    const current = await settingVersion(db, form.key);
    const state: FormState = {
      values,
      errors: failErrors,
      version,
      updatedAt: current.updatedAt,
      updatedBy: current.updatedBy,
      options,
    };
    return kind === "page" ? renderPageForm(c, form, state, status) : renderSettingsPage(c, { form, state, status });
  };
  if (Object.keys(errors).length > 0) return fail(errors, 422);
  const result = await saveSettingsForm(c.env, form, { value, images, version }, admin.email);
  if (!result.ok) return fail(result.errors, result.errors._ ? 409 : 422);
  const dynamic = form.purgeSql ? (await db.prepare(form.purgeSql).all<{ path: string }>()).results : [];
  purge(c, [...form.purge, ...dynamic.map((row) => row.path)]);
  // Sohbet odalarının da kullandığı ayarlar (yasaklı kelimeler, canlı soru, ağ sınırı): açık odalar yenisini hemen okur.
  if (CHAT_ROOM_SETTINGS.includes(form.key)) await refreshOpenChatRooms(c.env);
  const location = kind === "page" ? `/yonetim/sayfalar/${form.slug}` : `/yonetim/ayarlar#form-${form.slug}`;
  return redirectWith(c, location, { kind: "success", message: `“${form.title}” kaydedildi.` });
}

systemRoutes.post("/sayfalar/:slug", (c) => {
  const form = findPageForm(c.req.param("slug"));
  if (!form) throw new HttpError(404);
  return saveForm(c, form, "page");
});

systemRoutes.post("/ayarlar/:slug", (c) => {
  const form = findSettingForm(c.req.param("slug"));
  if (!form) throw new HttpError(404);
  return saveForm(c, form, "setting");
});

// ---------------------------------------------------------------------------------------------------
// Giden posta

const OUTBOX_STATUSES: readonly OutboxStatus[] = ["pending", "sent", "failed", "stored"];
const OUTBOX_COLUMNS =
  "id, kind, recipient_hint, subject, status, attempts, last_error, created_at, sent_at, question_id, payload_enc IS NOT NULL AS has_payload";

systemRoutes.get("/giden-posta", async (c) => {
  const requested = c.req.query("durum") ?? "hepsi";
  const tab = OUTBOX_STATUSES.includes(requested as OutboxStatus) ? (requested as OutboxStatus) : "hepsi";
  const { page, limit, offset } = pagination(c.req.query("sayfa"), 30);
  const db = c.env.DB;
  const where = tab === "hepsi" ? "" : "WHERE status = ?";
  const params = tab === "hepsi" ? [] : [tab];
  const [totalResult, itemsResult] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM email_outbox ${where}`).bind(...params),
    db
      .prepare(`SELECT ${OUTBOX_COLUMNS} FROM email_outbox ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .bind(...params, limit, offset),
  ]);
  const total = Number((totalResult?.results[0] as { n?: number } | undefined)?.n ?? 0);
  return renderAdmin(
    c,
    {
      title: "Giden posta",
      lead: "Sitenin gönderdiği e-postalar: öğrencilere cevap bildirimleri ve size gelen bildirimler.",
    },
    <OutboxListView
      config={c.var.config}
      tab={tab}
      items={(itemsResult?.results ?? []) as OutboxRow[]}
      page={page}
      totalPages={Math.max(1, Math.ceil(total / limit))}
    />,
  );
});

systemRoutes.get("/giden-posta/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  const row = await c.env.DB.prepare(`SELECT ${OUTBOX_COLUMNS}, payload_enc FROM email_outbox WHERE id = ?`)
    .bind(id)
    .first<OutboxRow & { payload_enc: string | null }>();
  if (!row) throw new HttpError(404, "E-posta kaydı bulunamadı.");
  const payload = row.payload_enc ? await readStoredEmail(c.var.config, row.kind, row.payload_enc) : null;
  const { payload_enc: _omit, ...item } = row;
  return renderAdmin(
    c,
    { title: row.subject, lead: <a href="/yonetim/giden-posta">← Giden posta · {outboxKindLabel(row.kind)}</a> },
    <OutboxMessageView csrf={requireAdmin(c).csrf} item={item} payload={payload} />,
  );
});

systemRoutes.post("/giden-posta/:id{[0-9]+}", async (c) => {
  const id = idParam(c);
  requireAdmin(c);
  const form = await adminForm(c);
  const action = text(form, "islem");
  const db = c.env.DB;
  if (action === "sil") {
    await db.prepare("DELETE FROM email_outbox WHERE id = ?").bind(id).run();
    return redirectWith(c, "/yonetim/giden-posta", { kind: "success", message: "E-posta kaydı silindi." });
  }
  if (action === "yeniden") {
    const result = await db
      .prepare(
        "UPDATE email_outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = '' WHERE id = ? AND status = 'failed' AND payload_enc IS NOT NULL",
      )
      .bind(nowIso(), id)
      .run();
    if (result.meta.changes === 0) {
      return redirectWith(c, `/yonetim/giden-posta/${id}`, {
        kind: "warning",
        message: "Bu e-posta yeniden denenemez.",
      });
    }
    return redirectWith(c, `/yonetim/giden-posta/${id}`, {
      kind: "success",
      message: "E-posta yeniden gönderim sırasına alındı; birkaç dakika içinde gönderilir.",
    });
  }
  throw new HttpError(400, "Bilinmeyen işlem.");
});

// ---------------------------------------------------------------------------------------------------
// İşlem kaydı

systemRoutes.get("/kayitlar", async (c) => {
  const { page, limit, offset } = pagination(c.req.query("sayfa"), 50);
  const db = c.env.DB;
  const [totalResult, itemsResult] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM audit_log"),
    db
      .prepare(
        "SELECT id, at, actor, action, entity, entity_id, detail FROM audit_log ORDER BY at DESC, id DESC LIMIT ? OFFSET ?",
      )
      .bind(limit, offset),
  ]);
  const total = Number((totalResult?.results[0] as { n?: number } | undefined)?.n ?? 0);
  return renderAdmin(
    c,
    { title: "İşlem kaydı", lead: "Panelde kimin, ne zaman, ne yaptığı." },
    <AuditLogView
      items={(itemsResult?.results ?? []) as AuditRow[]}
      page={page}
      totalPages={Math.max(1, Math.ceil(total / limit))}
    />,
  );
});

// ---------------------------------------------------------------------------------------------------
// Hesap ve güvenlik

systemRoutes.get("/hesap", async (c) => {
  const admin = requireAdmin(c);
  const db = c.env.DB;
  const [me, codes, sessions, admins] = await db.batch([
    db.prepare("SELECT totp_enabled_at FROM admins WHERE id = ?").bind(admin.id),
    db.prepare("SELECT COUNT(*) AS n FROM admin_recovery_codes WHERE admin_id = ? AND used_at IS NULL").bind(admin.id),
    db
      .prepare(
        "SELECT id, created_at, last_seen_at, user_agent FROM admin_sessions WHERE admin_id = ? AND expires_at > ? ORDER BY last_seen_at DESC",
      )
      .bind(admin.id, nowIso()),
    db.prepare("SELECT id, email, totp_enabled_at, last_login_at FROM admins ORDER BY id"),
  ]);
  const adminRows = (admins?.results ?? []) as {
    id: number;
    email: string;
    totp_enabled_at: string | null;
    last_login_at: string | null;
  }[];
  const configured = [...c.var.config.adminEmails];
  const listed = configured.map((email) => {
    const row = adminRows.find((item) => item.email === email);
    return {
      id: row?.id ?? null,
      email,
      totp_enabled_at: row?.totp_enabled_at ?? null,
      last_login_at: row?.last_login_at ?? null,
      self: email === admin.email,
    };
  });
  return renderAdmin(
    c,
    { title: "Hesap ve güvenlik" },
    <AccountView
      csrf={admin.csrf}
      data={{
        email: admin.email,
        enabledAt: (me?.results[0] as { totp_enabled_at?: string | null } | undefined)?.totp_enabled_at ?? null,
        recoveryLeft: Number((codes?.results[0] as { n?: number } | undefined)?.n ?? 0),
        sessions: (
          (sessions?.results ?? []) as { id: string; created_at: string; last_seen_at: string; user_agent: string }[]
        ).map((session) => ({
          ...session,
          current: session.id === admin.sessionId,
        })),
        admins: listed,
        authMode: c.var.config.adminAuthMode,
      }}
    />,
  );
});

systemRoutes.post("/hesap/kurtarma-kodlari", async (c) => {
  const admin = requireAdmin(c);
  const codes = await replaceRecoveryCodes(c.env.DB, c.var.config, admin.id);
  await auditStatement(c.env.DB, admin.email, "auth.recovery_regenerated", "admins", admin.id).run();
  return renderAdmin(c, { title: "Kurtarma kodları", flash: null }, <RecoveryCodesView codes={codes} />);
});

systemRoutes.post("/hesap/oturumlar", async (c) => {
  const admin = requireAdmin(c);
  const result = await c.env.DB.prepare("DELETE FROM admin_sessions WHERE admin_id = ? AND id <> ?")
    .bind(admin.id, admin.sessionId)
    .run();
  return redirectWith(c, "/yonetim/hesap", { kind: "success", message: `${result.meta.changes} oturum kapatıldı.` });
});

systemRoutes.post("/hesap/sifirla/:id{[0-9]+}", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  if (id === admin.id)
    throw new HttpError(400, "Kendi doğrulamanızı buradan sıfırlayamazsınız; kurtarma kodlarınızı kullanın.");
  const db = c.env.DB;
  const target = await db
    .prepare("SELECT id, email FROM admins WHERE id = ?")
    .bind(id)
    .first<{ id: number; email: string }>();
  if (!target) throw new HttpError(404, "Yönetici bulunamadı.");
  await db.batch([
    ...resetSecondFactorStatements(db, target.id),
    auditStatement(db, admin.email, "auth.reset_2fa", "admins", target.id, { label: target.email }),
  ]);
  return redirectWith(c, "/yonetim/hesap", {
    kind: "success",
    message: `${target.email} için iki adımlı doğrulama sıfırlandı. Bir sonraki girişinde doğrulama uygulamasını yeniden kuracak.`,
  });
});

// ---------------------------------------------------------------------------------------------------
// Kullanım kılavuzu

systemRoutes.get("/kilavuz", (c) =>
  renderAdmin(
    c,
    { title: "Kullanım kılavuzu", lead: "Panelde yapabileceğiniz her şey, adım adım." },
    <GuideView markdown={GUIDE_MD} />,
  ),
);
