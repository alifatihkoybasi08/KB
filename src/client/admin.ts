// Yönetim panelinin tarayıcı betiği: dar ekranda menü, onay soruları, kısa ad üretimi, kaydedilmemiş
// değişiklik uyarısı, görsel önizleme ve küçültme, biçim düğmeleri ve toplu seçim (form-tools.ts), yazdırma ve canlı
// sohbet ekranı (moderation.ts). Panel betik olmadan da kullanılabilir.
import { slugify } from "../shared/text.ts";
import { initBulkSelect, initLinkedOptions, initMarkTools } from "./form-tools.ts";
import { shrinkImage } from "./images.ts";
import { initModeration } from "./moderation.ts";

function $all<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

function initSidebar(): void {
  const toggle = document.querySelector<HTMLButtonElement>("[data-sidebar-toggle]");
  const sidebar = document.getElementById(toggle?.getAttribute("aria-controls") ?? "");
  if (!toggle || !sidebar) return;
  const set = (open: boolean) => {
    sidebar.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => set(!sidebar.classList.contains("is-open")));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sidebar.classList.contains("is-open")) {
      set(false);
      toggle.focus();
    }
  });
}

/** Geri alınamayan işlemler (silme, yayından kaldırma) için onay sorusu. */
function initConfirm(): void {
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = (event as SubmitEvent).submitter;
    const message = submitter?.dataset.confirm ?? form.dataset.confirm;
    if (message && !window.confirm(message)) event.preventDefault();
  });
}

/**
 * Kısa ad (slug) alanı, sayfa açıldığında boşsa (yeni kayıt) ve elle yazılmadıkça başlıktan üretilir. Kayıtlı bir
 * kaydın kısa adı başlık düzeltilince değişmez: adres değişirse eski bağlantılar çalışmaz.
 */
function initSlugs(): void {
  for (const slug of $all<HTMLInputElement>("input[data-slug-from]")) {
    const source = document.getElementById(slug.dataset.slugFrom ?? "");
    if (!(source instanceof HTMLInputElement)) continue;
    const max = slug.maxLength > 0 ? slug.maxLength : 80;
    let manual = slug.value !== "";
    slug.addEventListener("input", () => {
      manual = slug.value !== "";
    });
    source.addEventListener("input", () => {
      if (!manual) slug.value = slugify(source.value, max);
    });
  }
}

/** Kaydedilmemiş değişiklik varken sayfadan çıkılırsa tarayıcı uyarır. */
function initUnsavedWarning(): void {
  for (const form of $all<HTMLFormElement>("form[data-unsaved-warning]")) {
    let dirty = false;
    let submitting = false;
    form.addEventListener("input", () => {
      dirty = true;
    });
    form.addEventListener("change", () => {
      dirty = true;
    });
    form.addEventListener("submit", () => {
      submitting = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty && !submitting) event.preventDefault();
    });
    window.addEventListener("pageshow", () => {
      submitting = false;
    });
  }
}

/** Seçilen görselin önizlemesi (yüklemeden önce). */
function initImagePreview(): void {
  for (const input of $all<HTMLInputElement>("input[data-image-input]")) {
    const container = input.closest(".image-field");
    if (!container) continue;
    let url = "";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      const current = container.querySelector(".image-field__preview");
      if (!file || !current) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(file);
      const image = document.createElement("img");
      image.className = "image-field__preview";
      image.alt = "Seçilen görselin önizlemesi";
      image.src = url;
      current.replaceWith(image);
    });
  }
}

/**
 * Görsel alanında data-max-edge varsa seçilen görsel yüklenmeden önce tarayıcıda küçültülür (Kendini Dene, kapaklar,
 * sayfa fotoğrafları); data-keep-alpha varsa saydam arka plan korunur. Küçültme bitmeden form gönderilirse gönderim
 * küçültmenin sonunu bekler. Betik yoksa görsel olduğu gibi yüklenir.
 */
function initImageShrink(): void {
  if (typeof DataTransfer !== "function") return;
  for (const input of $all<HTMLInputElement>("input[data-image-input][data-max-edge]")) {
    const maxEdge = Number(input.dataset.maxEdge ?? "0");
    const form = input.form;
    if (!maxEdge || !form) continue;
    let pending: Promise<void> | null = null;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;
      const job = shrinkImage(file, maxEdge, { keepAlpha: input.dataset.keepAlpha !== undefined })
        .then((smaller) => {
          // Bu arada başka bir dosya seçildiyse onunki geçerlidir.
          if (smaller === file || input.files?.[0] !== file) return;
          const transfer = new DataTransfer();
          transfer.items.add(smaller);
          input.files = transfer.files;
        })
        .catch(() => undefined)
        .finally(() => {
          if (pending === job) pending = null;
        });
      pending = job;
    });
    form.addEventListener("submit", (event) => {
      if (!pending) return;
      event.preventDefault();
      const submitter = (event as SubmitEvent).submitter;
      void pending.then(() => form.requestSubmit(submitter instanceof HTMLButtonElement ? submitter : undefined));
    });
  }
}

function initCounters(): void {
  for (const field of $all<HTMLTextAreaElement>("textarea[data-counter]")) {
    const max = Math.max(field.maxLength, 0);
    if (!max) continue;
    const counter = document.createElement("span");
    counter.className = "field__hint counter";
    field.insertAdjacentElement("afterend", counter);
    const update = () => {
      counter.textContent = `${field.value.length} / ${max}`;
    };
    field.addEventListener("input", update);
    update();
  }
}

function initPrint(): void {
  for (const button of $all<HTMLButtonElement>("[data-print]")) {
    button.hidden = false;
    button.addEventListener("click", () => window.print());
  }
}

/** Hatalı form yeniden çizildiğinde hata özeti okunur ve görünür olur. */
function focusErrors(): void {
  const summary = document.querySelector<HTMLElement>("#form-hatalari, .flash--error[tabindex]");
  summary?.focus();
}

initSidebar();
initConfirm();
initSlugs();
initUnsavedWarning();
initImagePreview();
initImageShrink();
initCounters();
initMarkTools();
initLinkedOptions();
initBulkSelect();
initPrint();
focusErrors();
// Onay sorusu dinleyicisinden (initConfirm) sonra: vazgeçilen gönderim sohbet ekranında da gönderilmez.
initModeration();
