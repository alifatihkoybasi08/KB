// Sitenin tarayıcı betiği. Her şey betik olmadan da çalışır; bu dosya yalnız deneyimi iyileştirir:
// videoyu sayfada oynatmak, fotoğrafları göndermeden önce küçültmek, takip bağlantısını açmak gibi.
// Satır içi betik ya da stil kullanılmaz (sıkı İçerik Güvenliği Politikası).

const YOUTUBE_EMBED = "https://www.youtube-nocookie.com/embed/";
const STORE_KEY = "kb-sorularim";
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
      const id = player?.dataset.player ?? "";
      if (!player || !/^[A-Za-z0-9_-]{11}$/.test(id)) return;
      event.preventDefault();
      const params = new URLSearchParams({ autoplay: "1", rel: "0", modestbranding: "1", playsinline: "1" });
      const start = Number(player.dataset.start ?? "0");
      if (Number.isInteger(start) && start > 0) params.set("start", String(start));
      const frame = document.createElement("iframe");
      frame.src = `${YOUTUBE_EMBED}${id}?${params.toString()}`;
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

async function shrinkImage(file: File, maxEdge: number): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    // Zaten küçük bir JPEG ise yeniden kodlanmaz (kalite kaybı olmasın).
    if (scale === 1 && file.type === "image/jpeg" && file.size < 1.5 * 1024 * 1024) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = `${file.name.replace(/\.[^.]+$/, "") || "fotograf"}.jpg`;
    return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}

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
// Sorularım: takip bağlantıları yalnız bu tarayıcıda (localStorage) tutulur.

interface StoredQuestion {
  token: string;
  excerpt: string;
  createdAt: string;
  status?: string;
}

function readQuestions(store: Storage): StoredQuestion[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(STORE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredQuestion =>
        typeof item === "object" && item !== null && TOKEN_RE.test(String((item as StoredQuestion).token)),
    );
  } catch {
    return [];
  }
}

function writeQuestions(store: Storage, items: StoredQuestion[]): void {
  try {
    store.setItem(STORE_KEY, JSON.stringify(items.slice(0, MAX_STORED)));
  } catch {
    // Depolama dolu ya da kapalı: liste yalnız bu sefer güncellenmez.
  }
}

function initQuestionStore(): void {
  const store = storage();
  if (!store) return;
  const save = document.querySelector<HTMLElement>("[data-save-question]");
  if (save && TOKEN_RE.test(save.dataset.token ?? "")) {
    const token = save.dataset.token as string;
    const items = readQuestions(store).filter((item) => item.token !== token);
    items.unshift({
      token,
      excerpt: save.dataset.excerpt ?? "",
      createdAt: save.dataset.created ?? new Date().toISOString(),
      status: "pending",
    });
    writeQuestions(store, items);
  }
  const remember = document.querySelector<HTMLElement>("[data-remember-question]");
  if (remember && TOKEN_RE.test(remember.dataset.token ?? "")) {
    const token = remember.dataset.token as string;
    const items = readQuestions(store);
    const existing = items.find((item) => item.token === token);
    if (existing) existing.status = remember.dataset.status ?? existing.status;
    else
      items.unshift({ token, excerpt: "", createdAt: new Date().toISOString(), status: remember.dataset.status ?? "" });
    writeQuestions(store, items);
  }
  const forget = document.querySelector<HTMLElement>("[data-forget-question]");
  if (forget) {
    writeQuestions(
      store,
      readQuestions(store).filter((item) => item.token !== forget.dataset.token),
    );
  }
}

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Istanbul",
});

async function initMyQuestions(): Promise<void> {
  const list = document.querySelector<HTMLUListElement>("[data-my-questions]");
  const empty = document.querySelector<HTMLElement>("[data-my-questions-empty]");
  if (!list || !empty) return;
  const store = storage();
  const items = store ? readQuestions(store) : [];
  if (items.length === 0) {
    empty.hidden = false;
    return;
  }
  let statuses: ({ status: string; label: string } | null)[] = [];
  try {
    const response = await fetch("/api/sorular/durum", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tokens: items.slice(0, 30).map((item) => item.token) }),
      credentials: "same-origin",
    });
    if (response.ok) statuses = ((await response.json()) as { items: typeof statuses }).items;
  } catch {
    // Ağ yoksa liste durum bilgisi olmadan gösterilir.
  }

  const render = () => {
    const current = store ? readQuestions(store) : items;
    if (current.length === 0) {
      list.hidden = true;
      empty.hidden = false;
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
        text.textContent = item.excerpt || "Sorun";
        const meta = document.createElement("p");
        meta.className = "my-questions__meta";
        const created = new Date(item.createdAt);
        const parts = [Number.isNaN(created.getTime()) ? "" : dateFormat.format(created)];
        if (status) parts.push(status.label);
        else if (status === null) parts.push("Bulunamadı (silinmiş olabilir)");
        meta.textContent = parts.filter(Boolean).join(" · ");
        body.append(text, meta);
        const actions = document.createElement("div");
        actions.className = "button-row";
        if (status !== null) {
          const open = document.createElement("a");
          open.className = "button button--small";
          open.href = `/soru-takip#${item.token}`;
          open.textContent = status?.status === "pending" ? "Durumu gör" : "Cevabı gör";
          actions.append(open);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "button button--outline button--small";
        remove.textContent = "Listeden çıkar";
        remove.addEventListener("click", () => {
          if (!store) return;
          if (
            !window.confirm(
              "Bu soru listeden çıkarılsın mı? Takip bağlantın başka bir yerde kayıtlı değilse soruya bir daha ulaşamazsın.",
            )
          )
            return;
          writeQuestions(
            store,
            readQuestions(store).filter((entry) => entry.token !== item.token),
          );
          render();
        });
        actions.append(remove);
        li.append(body, actions);
        return li;
      }),
    );
    list.hidden = false;
    empty.hidden = true;
  };
  render();
}

// ---------------------------------------------------------------------------------------------------
// Soru takibi: bağlantının # kısmındaki kod sunucuya hiç gitmez; formla (POST) gönderilir.

function initTrackForm(): void {
  const form = document.querySelector<HTMLFormElement>("[data-track-form]");
  if (!form) return;
  const token = decodeURIComponent(window.location.hash.slice(1));
  if (!TOKEN_RE.test(token)) return;
  const input = form.querySelector<HTMLInputElement>('input[name="takip"]');
  if (!input) return;
  input.value = token;
  // Kod adres çubuğunda ve tarayıcı geçmişinde kalmasın.
  history.replaceState(null, "", window.location.pathname + window.location.search);
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.submit();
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

initThemePreview();
initAnnouncement();
initPlayers();
initCopy();
initPrint();
initCounters();
initSubmitLabels();
initAskForm();
initQuestionStore();
initTrackForm();
initBuyDialogs();
void initMyQuestions();
