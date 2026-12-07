import { describe, expect, it } from "vitest";
import { isLocalHostname } from "../../src/lib/admin-auth.ts";

describe("isLocalHostname (deneme girişinin açıldığı adresler)", () => {
  const local = (url: string) => isLocalHostname(new URL(url).hostname);

  it("bu bilgisayarın ve yerel ağın adreslerini kabul eder", () => {
    for (const url of [
      "http://localhost:8787",
      "http://demo.localhost",
      "http://127.0.0.1:8788",
      "http://[::1]:8787",
      "http://10.0.0.5",
      "http://172.16.0.1",
      "http://172.31.255.255",
      "http://192.168.1.20:8787",
    ]) {
      expect(local(url), url).toBe(true);
    }
  });

  it("internete açık adresleri reddeder", () => {
    for (const url of [
      "https://kadirbasar.com",
      "https://kadirbasar.example.workers.dev",
      "http://localhost.ornek.com",
      "http://172.15.0.1",
      "http://172.32.0.1",
      "http://192.169.1.1",
      "http://8.8.8.8",
      "http://[2001:db8::1]",
      "http://[::ffff:8.8.8.8]",
    ]) {
      expect(local(url), url).toBe(false);
    }
  });
});
