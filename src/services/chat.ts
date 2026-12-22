// Canlı sohbet odalarıyla Worker arasındaki bağ. Her yayının bir sohbet odası (Durable Object) vardır; odanın
// adı yayının numarasından türetilir. Yayının kaydı değişince (panelden kayıt ya da silme, sohbet modunun
// değişmesi, YouTube'dan gelen durum, yayının bitirilmesi) ya da odanın okuduğu ayarlar (CHAT_ROOM_SETTINGS)
// değişince ilgili odalar uyarılır: oda yeni ayarları okur ve değişeni bağlı herkese hemen bildirir.
import type { Bindings } from "../bindings.ts";
import type { ChatRoom } from "../chat/room.ts";
import { LIVE_MAX_MS } from "../shared/live.ts";

export function chatRoomName(streamId: number): string {
  return `yayin-${streamId}`;
}

export function chatRoom(env: Bindings, streamId: number): DurableObjectStub<ChatRoom> {
  return env.CHAT_ROOMS.getByName(chatRoomName(streamId));
}

/**
 * Yayınların odalarını uyarır. Bir odaya ulaşılamazsa yalnız loglanır: odanın kendisi ayarları en çok bir
 * dakika içinde yeniden okur, kayıt ya da panel işlemi bu yüzden başarısız sayılmaz.
 */
export async function refreshChatRooms(env: Bindings, streamIds: readonly number[]): Promise<void> {
  const ids = [...new Set(streamIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  const results = await Promise.allSettled(ids.map((id) => chatRoom(env, id).refresh(id)));
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(JSON.stringify({ msg: "chat_refresh_failed", stream: ids[index], error: String(result.reason) }));
    }
  });
}

/** Sitede görünebilecek (bitmemiş) yayınların odaları; odanın okuduğu bir ayar değişince bunlar uyarılır. */
export async function refreshOpenChatRooms(env: Bindings, nowMs: number = Date.now()): Promise<void> {
  const cutoff = new Date(nowMs - LIVE_MAX_MS).toISOString();
  const { results } = await env.DB.prepare(
    "SELECT id FROM live_streams WHERE status != 'ended' AND starts_at > ? ORDER BY starts_at LIMIT 50",
  )
    .bind(cutoff)
    .all<{ id: number }>();
  await refreshChatRooms(
    env,
    results.map((row) => row.id),
  );
}
