// KVKK varsayılan metni ile sitenin ayarları arasındaki bağ: Cloudflare'in istek günlükleri (Workers Logs) açıkken
// metin bu kayıtları, amacını ve hukuki sebebini, toplanma yolunu, aktarımı ve saklama süresini anlatır. Günlükler
// kapatılırsa ya da süre değişirse bu test durur: metin de güncellenir (canlıda panelden, Sayfa metinleri → KVKK).
import { describe, expect, it } from "vitest";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import wranglerSource from "../../wrangler.jsonc?raw";
import { parseJsonc } from "../jsonc.ts";

interface Observability {
  enabled?: boolean;
}

interface WranglerConfig {
  observability?: Observability;
  env: { production: { observability?: Observability } };
}

/** Metnin numaralı bölümü (## 2. … bir sonraki başlığa kadar). */
const section = (number: number) => DEFAULT_KVKK_MD.split(/\n## /).find((part) => part.startsWith(`${number}. `)) ?? "";

describe("KVKK varsayılan metni: istek günlükleri", () => {
  it("canlıda günlükler açık (üst düzey ayar canlıya da geçer)", () => {
    const config = parseJsonc(wranglerSource) as WranglerConfig;
    const production = config.env.production.observability ?? config.observability;
    expect(production?.enabled).toBe(true);
  });

  it("kayıtları, amacını, hukuki sebebini, toplanma yolunu, aktarımı ve saklama süresini anlatır", () => {
    expect(section(2)).toMatch(
      /\*\*Siteyi ziyaret ettiğinizde:\*\* siteye yaptığınız her isteğin teknik kaydı \(IP adresiniz, tarayıcı bilgileriniz, IP adresinizden çıkarılan yaklaşık konumunuz ve istediğiniz sayfa\)/,
    );
    expect(section(3)).toMatch(
      /siteye yapılan isteklerin teknik kayıtlarının tutulması\.\*\* Hukuki sebep: Veri Sorumlusunun meşru menfaati \(KVKK m\.5\/2-f\)/,
    );
    expect(section(4)).toContain("Siteye yapılan isteklerin teknik kayıtları, siteyi ziyaret ettiğinizde otomatik");
    expect(section(5)).toContain("sitenin sunulması, siteye yapılan isteklerin teknik kayıtlarının tutulması,");
    expect(section(5)).toContain("Siteye yapılan isteklerin teknik kayıtları, soruları oylarken");
    expect(section(6)).toContain(
      "- Siteye yapılan isteklerin teknik kayıtları (IP adresi, tarayıcı bilgisi, yaklaşık konum, istenen sayfa) Cloudflare'de en çok 7 gün tutulur, sonra kendiliğinden silinir.",
    );
  });

  it("özetlerin açık hâliyle saklanmadığı cümlesi yalnız sitenin veritabanı için söylenir", () => {
    // IP adresi Cloudflare'in günlüklerinde açık hâliyle durur; "hiç saklanmaz" denemez.
    expect(section(2)).toContain(
      "Bu bilgiler sitenin veritabanında açık hâliyle saklanmaz; yalnız geri çevrilemeyen bir özetleri (HMAC) tutulur.",
    );
    expect(DEFAULT_KVKK_MD).not.toContain("Bu bilgiler açık hâliyle saklanmaz");
  });
});
