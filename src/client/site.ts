// Sitenin tarayıcı betiği. Her şey betik olmadan da çalışır; bu dosya yalnız deneyimi iyileştirir:
// videoyu sayfada oynatmak, fotoğrafları göndermeden önce küçültmek, takip bağlantısını açmak gibi.
// Satır içi betik ya da stil kullanılmaz (sıkı İçerik Güvenliği Politikası).

import { TURNSTILE_UNLOADED_TEXT } from "../shared/turnstile.ts";
import { shrinkImage } from "./images.ts";
import { initLive } from "./live.ts";
import { initMascot } from "./mascot.ts";

const YOUTUBE_EMBED = "https://www.youtube-nocookie.com/embed/";
const STORE_KEY = "kb-sorularim";
const COMMENT_STORE_KEY = "kb-yorumlarim";
const ANNOUNCEMENT_KEY = "kb-kapali-duyuru";
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_STORED = 50;

function $all<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

function storage(): Storage | null {
  try {
    const store = window.localStorage;
    const probe = "__kb";
    store.setItem(probe, "1");
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------
// Video oynatıcı: YouTube yalnız oynat düğmesine basılınca yüklenir (çerezsiz alan adından).

function initPlayers(): void {
  for (const button of $all<HTMLAnchorElement>("[data-player-button]")) {
    button.addEventListener("click", (event) => {
      const player = button.closest<HTMLElement>("[data-player]");
      if (!player) return;
      // Canlı yayın oynatıcısının adresini sunucu verir (yayın kaynağı tek yerde: src/lib/live-source.ts).
      const embed = player.dataset.embed ?? "";
      const id = player.dataset.player ?? "";
      let src: string;
      if (embed) {
        if (!embed.startsWith("https://")) return;
        src = embed;
      } else {
        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
        const params = new URLSearchParams({ autoplay: "1", rel: "0", modestbranding: "1", playsinline: "1" });
        const start = Number(player.dataset.start ?? "0");
        if (Number.isInteger(start) && start > 0) params.set("start", String(start));
        src = `${YOUTUBE_EMBED}${id}?${params.toString()}`;
      }
      event.preventDefault();
      const frame = document.createElement("iframe");
      frame.src = src;
      frame.title = player.dataset.title ?? "YouTube videosu";
      frame.allow =
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      frame.allowFullscreen = true;
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      player.replaceChildren(frame);
      frame.focus();
    });
  }
}

// ---------------------------------------------------------------------------------------------------
// Duyuru şeridi: kapatılan duyuru bu tarayıcıda bir daha gösterilmez.

function initAnnouncement(): void {
  const bar = document.querySelector<HTMLElement>("[data-announcement]");
  if (!bar) return;
  const store = storage();
  const id = bar.dataset.announcement ?? "";
  if (store?.getItem(ANNOUNCEMENT_KEY) === id) {
    bar.remove();
    return;
  }
  const close = bar.querySelector<HTMLButtonElement>(".announcement__close");
  if (!close || !store) return;
  close.hidden = false;
  close.addEventListener("click", () => {
    store.setItem(ANNOUNCEMENT_KEY, id);
    bar.remove();
  });
}

// ---------------------------------------------------------------------------------------------------
// Kopyala ve yazdır düğmeleri

function initCopy(): void {
  if (!navigator.clipboard) return;
  for (const button of $all<HTMLButtonElement>("[data-copy]")) {
    const target = document.getElementById(button.dataset.copy ?? "");
    if (!target) continue;
    button.hidden = false;
    const original = button.innerHTML;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText((target.textContent ?? "").trim());
        button.textContent = "Kopyalandı ✓";
      } catch {
        button.textContent = "Kopyalanamadı; bağlantıyı elle seçin";
      }
      window.setTimeout(() => {
        button.innerHTML = original;
      }, 2500);
    });
  }
}

function initPrint(): void {
  for (const button of $all<HTMLButtonElement>("[data-print]")) {
    button.hidden = false;
    button.addEventListener("click", () => window.print());
  }
}

// ---------------------------------------------------------------------------------------------------
// Formlar: karakter sayacı ve çift gönderim engeli

function initCounters(): void {
  for (const field of $all<HTMLTextAreaElement>("textarea[data-counter]")) {
    const max = Math.max(field.maxLength, 0);
    if (!max) continue;
    const counter = document.createElement("span");
    counter.className = "counter";
    counter.setAttribute("aria-live", "polite");
    field.insertAdjacentElement("afterend", counter);
    const update = () => {
      const length = field.value.length;
      counter.textContent = `${length} / ${max}`;
      counter.classList.toggle("counter--over", length > max);
    };
    field.addEventListener("input", update);
    update();
  }
}

function initSubmitLabels(): void {
  for (const form of $all<HTMLFormElement>("form")) {
    const button = form.querySelector<HTMLButtonElement>("button[data-submit-label]");
    if (!button) continue;
    const original = button.innerHTML;
    form.addEventListener("submit", (event) => {
      if (event.defaultPrevented) return;
      if (button.disabled) {
        event.preventDefault();
        return;
      }
      // Düğme bir sonraki karede kapatılır: aksi halde bazı tarayıcılar formu göndermez.
      window.setTimeout(() => {
        button.disabled = true;
        button.textContent = button.dataset.submitLabel ?? "Gönderiliyor…";
      }, 0);
    });
    // Geri tuşuyla dönülen sayfada (önbellekten) düğme yeniden açılır.
    window.addEventListener("pageshow", () => {
      button.disabled = false;
      button.innerHTML = original;
    });
  }
}

// ---------------------------------------------------------------------------------------------------
// Soru formu: fotoğrafları tarayıcıda küçültme ve önizleme

function initAskForm(): void {
  const form = document.querySelector<HTMLFormElement>("[data-ask-form]");
  const input = form?.querySelector<HTMLInputElement>('input[type="file"]');
  const list = form?.querySelector<HTMLUListElement>("[data-previews]");
  if (!form || !input || !list || typeof DataTransfer !== "function") return;
  const maxImages = Number(form.dataset.maxImages ?? "3") || 3;
  const maxEdge = Number(form.dataset.maxEdge ?? "2000") || 2000;
  const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
  let files: File[] = [];
  let busy = false;
  const urls: string[] = [];

  const message = document.createElement("p");
  message.className = "field__error";
  message.setAttribute("role", "status");
  message.hidden = true;
  list.insertAdjacentElement("afterend", message);

  const showMessage = (text: string) => {
    message.textContent = text;
    message.hidden = !text;
  };

  const render = () => {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    list.replaceChildren(
      ...files.map((file, index) => {
        const item = document.createElement("li");
        const image = document.createElement("img");
        const url = URL.createObjectURL(file);
        urls.push(url);
        image.src = url;
        image.alt = `${index + 1}. fotoğraf`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `${index + 1}. fotoğrafı kaldır`);
        remove.addEventListener("click", () => {
          files.splice(index, 1);
          showMessage("");
          render();
          input.focus();
        });
        item.append(image, remove);
        return item;
      }),
    );
    list.hidden = files.length === 0;
  };

  input.addEventListener("change", async () => {
    const picked = Array.from(input.files ?? []);
    // Tarayıcı yeni seçimi öncekinin yerine koyar; önceki seçimler korunur, yenileri eklenir.
    const known = new Set(files.map((file) => `${file.name}:${file.size}`));
    const fresh = picked.filter((file) => !known.has(`${file.name}:${file.size}`));
    const rejected = fresh.filter((file) => !allowed.has(file.type));
    let incoming = fresh.filter((file) => allowed.has(file.type));
    const room = maxImages - files.length;
    let note = rejected.length > 0 ? "Yalnız JPEG, PNG veya WebP fotoğraf ekleyebilirsin. " : "";
    if (incoming.length > room) {
      note += `En çok ${maxImages} fotoğraf ekleyebilirsin; fazlası eklenmedi.`;
      incoming = incoming.slice(0, Math.max(0, room));
    }
    busy = true;
    showMessage(incoming.length > 0 ? "Fotoğraflar hazırlanıyor…" : note);
    const prepared: File[] = [];
    for (const file of incoming) {
      try {
        prepared.push(await shrinkImage(file, maxEdge));
      } catch {
        note += ` “${file.name}” açılamadı; başka bir fotoğraf dene.`;
      }
    }
    files = files.concat(prepared);
    busy = false;
    showMessage(note.trim());
    render();
  });

  form.addEventListener("submit", (event) => {
    if (busy) {
      event.preventDefault();
      showMessage("Fotoğraflar hazırlanıyor, birkaç saniye sonra tekrar dene.");
    }
  });
}

// ---------------------------------------------------------------------------------------------------
// Sorularım: soruların ve yorumların takip bağlantıları yalnız bu tarayıcıda (localStorage) tutulur.

interface StoredItem {
  token: string;
  excerpt: string;
  createdAt: string;
  status?: string;
}

/** Listenin türü: kayıt anahtarı ve sayfadaki işaretlerin (data-save-…, data-remember-…, data-forget-…) adı. */
interface StoreKind {
  key: string;
  name: "question" | "comment";
}

const QUESTIONS: StoreKind = { key: STORE_KEY, name: "question" };
const COMMENTS: StoreKind = { key: COMMENT_STORE_KEY, name: "comment" };

function readItems(store: Storage, kind: StoreKind): StoredItem[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(kind.key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredItem =>
        typeof item === "object" && item !== null && TOKEN_RE.test(String((item as StoredItem).token)),
    );
  } catch {
    return [];
  }
}

function writeItems(store: Storage, kind: StoreKind, items: StoredItem[]): void {
  try {
    store.setItem(kind.key, JSON.stringify(items.slice(0, MAX_STORED)));
  } catch {
    // Depolama dolu ya da kapalı: liste yalnız bu sefer güncellenmez.
  }
}

/** Gönderildi sayfası bağlantıyı kaydeder, takip sayfası durumunu günceller, silindi sayfası listeden çıkarır. */
function initStore(kind: StoreKind): void {
  const store = storage();
  if (!store) return;
  const save = document.querySelector<HTMLElement>(`[data-save-${kind.name}]`);
  if (save && TOKEN_RE.test(save.dataset.token ?? "")) {
    const token = save.dataset.token as string;
    const items = readItems(store, kind).filter((item) => item.token !== token);
    items.unshift({
      token,
      excerpt: save.dataset.excerpt ?? "",
      createdAt: save.dataset.created ?? new Date().toISOString(),
      status: "pending",
    });
    writeItems(store, kind, items);
  }
  const remember = document.querySelector<HTMLElement>(`[data-remember-${kind.name}]`);
  if (remember && TOKEN_RE.test(remember.dataset.token ?? "")) {
    const token = remember.dataset.token as string;
    const items = readItems(store, kind);
    const existing = items.find((item) => item.token === token);
    if (existing) existing.status = remember.dataset.status ?? existing.status;
    else
      items.unshift({ token, excerpt: "", createdAt: new Date().toISOString(), status: remember.dataset.status ?? "" });
    writeItems(store, kind, items);
  }
  const forget = document.querySelector<HTMLElement>(`[data-forget-${kind.name}]`);
  if (forget) {
    writeItems(
      store,
      kind,
      readItems(store, kind).filter((item) => item.token !== forget.dataset.token),
    );
  }
}

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Istanbul",
});

/** Durum sorgusunun bir öğesi: soruda cevap günü, yorumda hocanın cevap verip vermediği. */
interface ItemStatus {
  status: string;
  label: string;
  replied?: boolean;
}

/** Listedeki bağlantıların durumu (en çok 30); ağ yoksa boş dizi (liste durum bilgisi olmadan gösterilir). */
async function fetchStatuses(api: string, items: StoredItem[]): Promise<(ItemStatus | null)[]> {
  try {
    const response = await fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tokens: items.slice(0, 30).map((item) => item.token) }),
      credentials: "same-origin",
    });
    if (response.ok) return ((await response.json()) as { items: (ItemStatus | null)[] }).items;
  } catch {
    // Ağ yok.
  }
  return [];
}

interface ListOptions {
  kind: StoreKind;
  list: HTMLUListElement;
  api: string;
  trackPath: string;
  /** Alıntı kaydedilmemişse görünen yazı. */
  fallback: string;
  openLabel: (status: ItemStatus | undefined) => string;
  removeQuestion: string;
  /** Liste boşaldığında ya da doldurulduğunda (boş durum kutusu, bölüm başlığı). */
  onChange: (hasItems: boolean) => void;
}

/** Sorularım sayfasındaki bir liste: alıntı, gün ve durum; takip sayfasını açma ve listeden çıkarma. */
async function initList(options: ListOptions): Promise<void> {
  const { kind, list } = options;
  const store = storage();
  const items = store ? readItems(store, kind) : [];
  if (items.length === 0) {
    options.onChange(false);
    return;
  }
  const statuses = await fetchStatuses(options.api, items);

  const render = () => {
    const current = store ? readItems(store, kind) : items;
    if (current.length === 0) {
      list.hidden = true;
      options.onChange(false);
      return;
    }
    list.replaceChildren(
      ...current.map((item) => {
        const index = items.findIndex((entry) => entry.token === item.token);
        const status = index >= 0 ? statuses[index] : undefined;
        const li = document.createElement("li");
        const body = document.createElement("div");
        const text = document.createElement("p");
        text.className = "my-questions__text";
        text.textContent = item.excerpt || options.fallback;
        const meta = document.createElement("p");
        meta.className = "my-questions__meta";
        const created = new Date(item.createdAt);
        const parts = [Number.isNaN(created.getTime()) ? "" : dateFormat.format(created)];
        if (status) {
          parts.push(status.label);
          if (status.replied) parts.push("Hocanın cevabı var");
        } else if (status === null) parts.push("Bulunamadı (silinmiş olabilir)");
        meta.textContent = parts.filter(Boolean).join(" · ");
        body.append(text, meta);
        const actions = document.createElement("div");
        actions.className = "button-row";
        if (status !== null) {
          const open = document.createElement("a");
          open.className = "button button--small";
          open.href = `${options.trackPath}#${item.token}`;
          open.textContent = options.openLabel(status);
          actions.append(open);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "button button--outline button--small";
        remove.textContent = "Listeden çıkar";
        remove.addEventListener("click", () => {
          if (!store) return;
          if (!window.confirm(options.removeQuestion)) return;
          writeItems(
            store,
            kind,
            readItems(store, kind).filter((entry) => entry.token !== item.token),
          );
          render();
        });
        actions.append(remove);
        li.append(body, actions);
        return li;
      }),
    );
    list.hidden = false;
    options.onChange(true);
  };
  render();
}

function initMyQuestions(): void {
  const list = document.querySelector<HTMLUListElement>("[data-my-questions]");
  const empty = document.querySelector<HTMLElement>("[data-my-questions-empty]");
  if (list && empty) {
    void initList({
      kind: QUESTIONS,
      list,
      api: "/api/sorular/durum",
      trackPath: "/soru-takip",
      fallback: "Sorun",
      openLabel: (status) => (status?.status === "pending" ? "Durumu gör" : "Cevabı gör"),
      removeQuestion:
        "Bu soru listeden çıkarılsın mı? Takip bağlantın başka bir yerde kayıtlı değilse soruya bir daha ulaşamazsın.",
      onChange: (hasItems) => {
        empty.hidden = hasItems;
      },
    });
  }
  const comments = document.querySelector<HTMLUListElement>("[data-my-comments]");
  const section = document.querySelector<HTMLElement>("[data-my-comments-section]");
  if (comments && section) {
    // Yorum yoksa bölüm hiç görünmez.
    void initList({
      kind: COMMENTS,
      list: comments,
      api: "/api/yorumlar/durum",
      trackPath: "/yorum-takip",
      fallback: "Yorumun",
      openLabel: (status) => (status?.replied ? "Cevabı gör" : "Durumu gör"),
      removeQuestion:
        "Bu yorum listeden çıkarılsın mı? Takip bağlantın başka bir yerde kayıtlı değilse yorumuna bir daha ulaşamazsın.",
      onChange: (hasItems) => {
        section.hidden = !hasItems;
      },
    });
  }
}

// ---------------------------------------------------------------------------------------------------
// Soru ve yorum takibi: bağlantının # kısmındaki kod sunucuya hiç gitmez; formla (POST) gönderilir.

const TRACK_PATHS = new Set(["/soru-takip", "/yorum-takip"]);

function openTrackingFromHash(): void {
  let token = "";
  try {
    token = decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return; // Bozuk bağlantı (ör. "#%FF"): form boş kalır, ziyaretçi bağlantıyı kendisi yapıştırır.
  }
  if (!TOKEN_RE.test(token)) return;
  let form = document.querySelector<HTMLFormElement>("[data-track-form]");
  let input = form?.querySelector<HTMLInputElement>('input[name="takip"]') ?? null;
  if (!form || !input) {
    // Sonuç sayfasında form yoktur: kod, aynı adrese gizli bir formla gönderilir.
    form = document.createElement("form");
    form.method = "post";
    form.action = window.location.pathname;
    form.hidden = true;
    input = document.createElement("input");
    input.type = "hidden";
    input.name = "takip";
    form.append(input);
    document.body.append(form);
  }
  input.value = token;
  // Kod adres çubuğunda ve tarayıcı geçmişinde kalmasın.
  history.replaceState(null, "", window.location.pathname + window.location.search);
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.submit();
}

function initTrackForm(): void {
  if (!TRACK_PATHS.has(window.location.pathname)) return;
  openTrackingFromHash();
  // Takip sayfasındayken başka bir takip bağlantısı açılırsa (adres çubuğuna yapıştırma) tarayıcı sayfayı yeniden
  // yüklemez, yalnız adresin # kısmı değişir: kod yine gönderilir.
  window.addEventListener("hashchange", openTrackingFromHash);
}

// ---------------------------------------------------------------------------------------------------
// Satın alma penceresi: birden fazla mağazada satılan kitabın kartındaki "Satın al", mağaza seçtiren bir
// pencere açar. Betik çalışmazsa (ya da tarayıcı <dialog> bilmiyorsa) bağlantı, kitap sayfasındaki satın
// alma bölümüne gider; aynı seçenekler orada da vardır.

function initBuyDialogs(): void {
  for (const opener of $all<HTMLAnchorElement>("a[data-buy-open]")) {
    const dialog = document.getElementById(opener.dataset.buyOpen ?? "");
    if (!(dialog instanceof HTMLDialogElement) || typeof dialog.showModal !== "function") continue;
    const outside = (event: MouseEvent) => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return (
        event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
      );
    };
    let pressedOutside = false;

    opener.addEventListener("click", (event) => {
      // Ctrl/⌘ ya da Shift ile tıklama (yeni sekme, yeni pencere) bağlantının kendi işine bırakılır.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (!dialog.open) dialog.showModal();
    });
    // Karartılmış arka plana tıklayınca kapanır. Pencerede başlayıp dışarıda biten bir sürükleme
    // (örneğin yazı seçme) pencereyi kapatmaz.
    dialog.addEventListener("pointerdown", (event) => {
      pressedOutside = outside(event);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        if (pressedOutside && outside(event)) dialog.close();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[data-buy-close]")) dialog.close();
      // Mağaza yeni sekmede açılır; ziyaretçi geri döndüğünde pencere kapanmış olur. Kapatma, bağlantı
      // açıldıktan sonraya bırakılır.
      else if (target?.closest("a[href]")) window.setTimeout(() => dialog.close(), 0);
    });
    dialog.addEventListener("close", () => {
      pressedOutside = false;
      opener.focus({ preventScroll: true });
    });
  }
}

// ---------------------------------------------------------------------------------------------------
// Soru oyları: beğen / beğenme düğmeleri sayfa yenilenmeden çalışır. Sayfalar önbellekten herkese aynı gelir;
// ziyaretçinin kendi oyu bu yüzden tarayıcıda saklanır ve düğmenin basılı hâli buradan kurulur. Sunucu her
// oyda kesin durumu (bu cihazın oyu), güncel sayıları ve sunucu saatini döner. Basılı düğmeye yeniden basmak
// oyu geri alır.
//
// Sayfadaki sayıların ne zaman okunduğu formda yazar (data-votes-at, sunucu saati). Tarayıcıdaki kayıt sayfadan
// yeniyse (ör. "geri" ile önceki sayfaya dönüldüğünde ya da önbellekteki kopya oydan önce çizildiyse) sayılar
// kayıttan gösterilir; böylece basılı düğme ile sayı hiçbir zaman çelişmez. Başka sekmede verilen oy da
// bu sekmeye yansır.

const VOTES_KEY = "kb-oylarim";
const MAX_VOTES = 500;
const VOTE_ID_RE = /^[0-9]{1,12}$/;
const numberFormat = new Intl.NumberFormat("tr-TR");

type VoteValue = -1 | 0 | 1;

/** Sunucunun oy yanıtı. at: oyun işlendiği an (sunucu saati, ms). */
interface VoteState {
  mine: VoteValue;
  likes: number;
  dislikes: number;
  at: number;
}

/** Tarayıcıda saklanan kayıt (kısa adlarla): v oyum, l/d o andaki sayılar, at sunucu saati. */
interface SavedVote {
  v: VoteValue;
  l: number;
  d: number;
  at: number;
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isVoteValue = (value: unknown): value is VoteValue => value === -1 || value === 0 || value === 1;

function readVotes(store: Storage | null): Record<string, SavedVote> {
  if (!store) return {};
  try {
    const parsed: unknown = JSON.parse(store.getItem(VOTES_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const votes: Record<string, SavedVote> = {};
    for (const [id, value] of Object.entries(parsed)) {
      const entry = value as Partial<SavedVote> | null;
      if (!VOTE_ID_RE.test(id) || !entry || typeof entry !== "object") continue;
      if (isVoteValue(entry.v) && isCount(entry.l) && isCount(entry.d) && isCount(entry.at)) {
        votes[id] = { v: entry.v, l: entry.l, d: entry.d, at: entry.at };
      }
    }
    return votes;
  } catch {
    return {};
  }
}

function writeVote(store: Storage | null, id: string, entry: SavedVote): void {
  if (!store) return;
  const votes = readVotes(store);
  const existing = votes[id];
  if (existing && existing.at > entry.at) return; // başka sekmeden daha yeni bir oy yazılmış
  votes[id] = entry;
  // En yeni MAX_VOTES kayıt kalır.
  const kept = Object.entries(votes)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_VOTES);
  try {
    store.setItem(VOTES_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Depo doluysa oy yine de kaydedilmiş olur; yalnız düğmenin basılı hâli bir sonraki ziyarette görünmez.
  }
}

function isVoteState(value: unknown): value is VoteState {
  const data = value as Partial<VoteState> | null;
  return !!data && isVoteValue(data.mine) && isCount(data.likes) && isCount(data.dislikes) && isCount(data.at);
}

/** Sunucudaki voteSummary ile aynı biçim (src/views/public/components.tsx). */
function voteSummaryText(likes: number, dislikes: number): string {
  const total = likes + dislikes;
  if (total <= 0) return "";
  return `Beğenme oranı %${Math.round((likes / total) * 100)} · ${numberFormat.format(total)} oy`;
}

function initVotes(): void {
  const forms = $all<HTMLFormElement>("form[data-votes]").filter((form) => VOTE_ID_RE.test(form.dataset.votes ?? ""));
  if (forms.length === 0) return;
  const store = storage();

  // Sayfadaki sayıların okunduğu an (sunucu saati), soru başına.
  const pageAt = new Map<string, number>();
  for (const form of forms) {
    const id = form.dataset.votes ?? "";
    const at = Number(form.dataset.votesAt);
    const value = Number.isFinite(at) ? at : 0;
    pageAt.set(id, Math.min(pageAt.get(id) ?? value, value));
  }
  // Bu sekmede bilinen en yeni durum (oy yanıtı ya da tarayıcı kaydı). Tarayıcı deposu kapalıysa da
  // "geri" ile dönülen sayfa doğru görünsün diye bellekte de tutulur.
  const latest = new Map<string, SavedVote>();

  // Aynı soru sayfada birden çok yerde olabilir: hepsi birlikte güncellenir.
  const show = (id: string, mine: VoteValue, counts?: { likes: number; dislikes: number }) => {
    for (const form of forms) {
      if (form.dataset.votes !== id) continue;
      for (const button of $all<HTMLButtonElement>('button[name="oy"]', form)) {
        const value = Number(button.value);
        button.setAttribute("aria-pressed", String(value === mine));
        if (!counts) continue;
        // Sunucudaki voteLabel ve voteCount ile aynı biçim: "Beğendim (17 oy)", sayı sıfırsa boş.
        const n = value === 1 ? counts.likes : counts.dislikes;
        const label = button.title || (value === 1 ? "Beğendim" : "Beğenmedim");
        button.setAttribute("aria-label", n > 0 ? `${label} (${numberFormat.format(n)} oy)` : label);
        const count = button.querySelector("[data-vote-count]");
        if (count) count.textContent = n > 0 ? numberFormat.format(n) : "";
      }
      const summary = form.querySelector("[data-vote-summary]");
      if (counts && summary) summary.textContent = voteSummaryText(counts.likes, counts.dislikes);
    }
  };

  // Basılı düğme en yeni durumdaki oydur; o durum sayfadan yeniyse sayılar da ondan gelir.
  const sync = () => {
    const saved = readVotes(store);
    for (const [id, at] of pageAt) {
      const stored = saved[id];
      const memory = latest.get(id);
      const entry = stored && (!memory || stored.at > memory.at) ? stored : memory;
      if (!entry) {
        show(id, 0);
        continue;
      }
      latest.set(id, entry);
      if (entry.at > at) show(id, entry.v, { likes: entry.l, dislikes: entry.d });
      else show(id, entry.v);
    }
  };
  sync();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) sync();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === VOTES_KEY || event.key === null) sync();
  });

  for (const form of forms) {
    const id = form.dataset.votes ?? "";
    const status = form.querySelector<HTMLElement>("[data-vote-status]");
    for (const button of $all<HTMLButtonElement>('button[name="oy"]', form)) {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        if (form.getAttribute("aria-busy") === "true") return;
        const wanted: VoteValue =
          button.getAttribute("aria-pressed") === "true" ? 0 : Number(button.value) === 1 ? 1 : -1;
        form.setAttribute("aria-busy", "true");
        if (status) status.textContent = "";
        try {
          const response = await fetch(form.action, {
            method: "POST",
            headers: { Accept: "application/json" },
            body: new URLSearchParams({ oy: String(wanted) }),
            credentials: "same-origin",
          });
          const data: unknown = await response.json().catch(() => null);
          if (!response.ok || !isVoteState(data)) {
            const detail = (data as { detail?: unknown } | null)?.detail;
            if (status) {
              status.textContent =
                typeof detail === "string" && detail ? detail : "Oyun kaydedilemedi. Lütfen biraz sonra tekrar dene.";
            }
            return;
          }
          const entry: SavedVote = { v: data.mine, l: data.likes, d: data.dislikes, at: data.at };
          const memory = latest.get(id);
          if (!memory || entry.at >= memory.at) latest.set(id, entry);
          writeVote(store, id, entry);
          sync();
        } catch {
          if (status) status.textContent = "Bağlantı kurulamadı. Lütfen tekrar dene.";
        } finally {
          form.removeAttribute("aria-busy");
        }
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Tema önizlemesi: yönetim panelinden "Önizle" ile açılan sayfada (?tema=...) site içi bağlantılar ve
// arama formları da aynı temayla açılır; böylece önizlenen renklerle sitede gezilebilir. Sunucu yalnız
// tanıdığı temada <html data-theme-preview> yazar.

function initThemePreview(): void {
  const theme = document.documentElement.dataset.themePreview ?? "";
  if (!/^[a-z]+$/.test(theme)) return;
  const here = window.location;
  const sitePage = (url: URL) =>
    url.origin === here.origin && !url.pathname.startsWith("/yonetim") && !/\.[a-z0-9]+$/i.test(url.pathname);
  for (const link of $all<HTMLAnchorElement>("a[href]")) {
    if (link.hasAttribute("data-theme-preview-exit") || (link.getAttribute("href") ?? "").startsWith("#")) continue;
    const url = new URL(link.href, here.href);
    if (!sitePage(url)) continue;
    url.searchParams.set("tema", theme);
    link.href = url.pathname + url.search + url.hash;
  }
  for (const form of $all<HTMLFormElement>("form")) {
    if (form.method.toLowerCase() !== "get" || !sitePage(new URL(form.action, here.href))) continue;
    if (form.querySelector('input[name="tema"]')) continue;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "tema";
    input.value = theme;
    form.append(input);
  }
}

// ---------------------------------------------------------------------------------------------------
// Bot doğrulaması (Turnstile): Cloudflare'in betiği yüklenemezse (ör. bir eklenti engelledi) kutunun yerinde boşluk
// kalır. Sayfa yüklendiğinde betik çalışmamışsa nedeni kutunun yerine yazılır; sunucu da aynı yazıyla cevap verir
// (src/lib/forms.ts).

function initTurnstileNotice(): void {
  const boxes = $all<HTMLElement>(".cf-turnstile");
  if (boxes.length === 0) return;
  const check = () => {
    if ((window as { turnstile?: unknown }).turnstile) return;
    for (const box of boxes) {
      const field = box.parentElement;
      if (!field) continue;
      // Sunucunun yazdığı uyarı varsa yerine yazılır (ör. "onaylanmasını bekleyin"; kutu bu kez hiç gelmedi).
      let note = field.querySelector<HTMLElement>(".field__error");
      if (!note) {
        note = document.createElement("p");
        note.className = "field__error";
        field.append(note);
      }
      note.setAttribute("role", "alert");
      note.textContent = TURNSTILE_UNLOADED_TEXT;
    }
  };
  if (document.readyState === "complete") check();
  else window.addEventListener("load", check, { once: true });
}

// ---------------------------------------------------------------------------------------------------
// Ana ekrana ekleme (src/lib/web-manifest.ts): Android'de Chrome'un kendiliğinden açtığı "Uygulamayı yükle"
// çubuğu gösterilmez. Siteyi ana ekrana eklemek isteyen, tarayıcının menüsünü kullanır.

function initInstallPrompt(): void {
  window.addEventListener("beforeinstallprompt", (event) => event.preventDefault());
}

// ---------------------------------------------------------------------------------------------------

initInstallPrompt();
initThemePreview();
initMascot();
initAnnouncement();
initPlayers();
initCopy();
initPrint();
initCounters();
initSubmitLabels();
initTurnstileNotice();
initAskForm();
initStore(QUESTIONS);
initStore(COMMENTS);
initTrackForm();
initBuyDialogs();
initVotes();
initLive(storage());
initMyQuestions();
