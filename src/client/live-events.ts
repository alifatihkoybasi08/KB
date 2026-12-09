// Yayın sayfasında sayaç (src/client/live.ts, site betiği) ile canlı sohbetin (src/client/chat.ts, sohbet
// betiği) haberleşmesi. İki betik ayrı yüklenir; olaylar yayın sayfasının kök öğesinde ([data-live-page])
// yayınlanır.
//
// Sohbet bağlıyken sayaç sunucunun saatini ve yayının durumunu sohbet bağlantısından alır, durum sorgusunu
// (LIVE_STATUS_API) bırakır. Bağlantı kopunca sayaç kendi sorgusuna döner; sohbet bağlanamazsa sayaç
// yayının bitip bitmediğini bir kez sorar. Yayın bitince sayaç durumu bildirir, sohbet yeniden bağlanmaz.
import type { LiveStatus } from "../shared/live.ts";

export const LIVE_EVENTS = {
  /** Sohbet bağlantısından sunucunun saati ve yayının durumu geldi (ayrıntı: LiveSyncDetail). */
  sync: "kb:canli-saat",
  /** Sohbet bağlantısı açıldı ya da koptu (ayrıntı: { open: boolean }). */
  socket: "kb:canli-baglanti",
  /** Sohbet bağlanamadı: sayaç yayının durumunu bir kez sorsun. */
  check: "kb:canli-denetle",
  /** Sayacın gösterdiği durum değişti (ayrıntı: "pending" | "planned" | "live" | "ended"). */
  state: "kb:canli-durum",
} as const;

export interface LiveSyncDetail {
  /** Sunucunun saati (ms). */
  now: number;
  status: LiveStatus;
  startsAt: string;
}

export function emit(target: EventTarget, name: string, detail?: unknown): void {
  target.dispatchEvent(new CustomEvent(name, { detail }));
}
