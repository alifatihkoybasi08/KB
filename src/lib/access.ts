// Cloudflare Access JWT doğrulaması. Canlı ortamda /yonetim yolları Cloudflare Access (Google ile giriş)
// arkasındadır; Access her isteğe "Cf-Access-Jwt-Assertion" başlığında imzalı bir JWT ekler. Worker bu
// imzayı, yayıncıyı (issuer), hedef kitleyi (audience) ve süreyi kendisi de doğrular: Access yanlış
// yapılandırılsa ya da atlatılsa bile panel açılmaz (derinlemesine savunma).
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";

export interface AccessIdentity {
  email: string;
  subject: string;
}

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

function remoteKeySet(teamDomain: string): JWTVerifyGetKey {
  let keySet = remoteKeySets.get(teamDomain);
  if (!keySet) {
    keySet = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
      timeoutDuration: 5_000,
    });
    remoteKeySets.set(teamDomain, keySet);
  }
  return keySet;
}

export async function verifyAccessJwt(
  token: string | null | undefined,
  access: { teamDomain: string; audience: string },
  getKey: JWTVerifyGetKey = remoteKeySet(access.teamDomain),
): Promise<AccessIdentity | null> {
  if (!token || token.length > 8192) return null;
  try {
    const { payload } = await jwtVerify(token, getKey, {
      issuer: `https://${access.teamDomain}`,
      audience: access.audience,
      algorithms: ["RS256"],
      clockTolerance: 30,
      requiredClaims: ["exp", "iat", "sub"],
    });
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    if (!email || typeof payload.sub !== "string") return null;
    return { email, subject: payload.sub };
  } catch {
    return null;
  }
}
