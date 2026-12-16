// Tedarik zinciri: kurulumda betik (install script) çalıştıran paketler. npm 11, package.json'daki allowScripts
// listesinde olmayan paketin betiğini çalıştırmaz. Canlıya giden derleme (Workers Builds) ise npm 10 ile kurar ve bu
// listeye bakmaz (KURULUM-KAYDI, "Workers Builds"): kilit dosyasındaki her betik orada çalışır. Bu test, betikli bir
// paket kilit dosyasına girince ya da onaylı paketin sürümü değişince durur: paket gözden geçirilip allowScripts'e
// yazılmadan teslim yapılmaz.
import { describe, expect, it } from "vitest";
import packageSource from "../../package.json?raw";
import lockSource from "../../package-lock.json?raw";

interface LockEntry {
  version?: string;
  hasInstallScript?: boolean;
  os?: string[];
}

interface Lockfile {
  lockfileVersion: number;
  packages: Record<string, LockEntry>;
}

/** Paket Linux'ta kurulur mu? npm'in `os` alanı: liste yoksa her yerde; "!ad" o sistem dışında her yerde. */
function installsOnLinux(os: string[] | undefined): boolean {
  if (!os || os.length === 0) return true;
  if (os.includes("!linux")) return false;
  return os.includes("linux") || os.every((name) => name.startsWith("!"));
}

/** Kilit dosyasındaki yolun paket adı: "node_modules/a/node_modules/@b/c" → "@b/c". */
function packageName(path: string): string {
  return path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
}

/** Linux'ta kurulan, betik çalıştıran paketler: "ad@sürüm". */
function scriptedPackages(lock: Lockfile): string[] {
  return Object.entries(lock.packages)
    .filter(([path, entry]) => path !== "" && entry.hasInstallScript === true && installsOnLinux(entry.os))
    .map(([path, entry]) => `${packageName(path)}@${entry.version}`)
    .sort();
}

const lock = JSON.parse(lockSource) as Lockfile;
const allowed = (JSON.parse(packageSource) as { allowScripts?: Record<string, boolean> }).allowScripts ?? {};

describe("kurulum betikleri", () => {
  it("kilit dosyası betikleri işaretleyen biçimde (lockfileVersion 3)", () => {
    expect(lock.lockfileVersion).toBe(3);
  });

  it("Linux'ta betik çalıştıran her paket allowScripts listesinde onaylı", () => {
    const scripted = scriptedPackages(lock);
    expect(scripted.length).toBeGreaterThan(0);
    for (const name of scripted) expect(allowed[name], `${name} allowScripts'te yok`).toBe(true);
  });

  it("allowScripts'te kilit dosyasında betiği olmayan eski kayıt kalmaz", () => {
    const scripted = new Set(scriptedPackages(lock));
    for (const name of Object.keys(allowed))
      expect(scripted.has(name), `${name} kilit dosyasında betikli değil`).toBe(true);
  });

  it("işletim sistemi alanı doğru okunur", () => {
    expect(installsOnLinux(undefined)).toBe(true);
    expect(installsOnLinux([])).toBe(true);
    expect(installsOnLinux(["darwin"])).toBe(false);
    expect(installsOnLinux(["linux", "darwin"])).toBe(true);
    expect(installsOnLinux(["!win32"])).toBe(true);
    expect(installsOnLinux(["!linux"])).toBe(false);
  });
});
