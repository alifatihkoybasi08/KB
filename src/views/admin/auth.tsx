// Giriş ve iki adımlı doğrulama ekranları.
import { raw } from "hono/html";
import type { AppConfig } from "../../config.ts";
import { formatDateTime } from "../../lib/format.ts";
import { AuthLayout, CsrfField } from "./layout.tsx";

export function DevLoginPage(props: {
  config: AppConfig;
  siteName: string;
  emails: string[];
  stamp: string;
  error?: string;
}) {
  return (
    <AuthLayout config={props.config} title="Yönetim paneline giriş" siteName={props.siteName}>
      <p>
        Canlı sitede bu adımda Google hesabınızla giriş yaparsınız (Cloudflare Access). Yerel demoda deneme
        hesaplarından birini seçin.
      </p>
      {props.error ? <div class="flash flash--error">{props.error}</div> : null}
      <form class="form" method="post" action="/yonetim/giris">
        <input type="hidden" name="_damga" value={props.stamp} />
        <div class="field">
          <label class="field__label" for="giris-eposta">
            Hesap
          </label>
          <select class="select" id="giris-eposta" name="eposta" required>
            {props.emails.map((email) => (
              <option value={email}>{email}</option>
            ))}
          </select>
        </div>
        <button class="button" type="submit">
          Devam et
        </button>
      </form>
    </AuthLayout>
  );
}

export function AccessDeniedPage(props: { config: AppConfig; siteName: string; email: string | null }) {
  return (
    <AuthLayout config={props.config} title="Erişim yok" siteName={props.siteName}>
      <p>
        {props.email
          ? `${props.email} hesabının yönetim paneline erişim yetkisi yok.`
          : "Yönetim paneline yalnız yetkili Google hesaplarıyla, Cloudflare Access üzerinden girilebilir."}
      </p>
      <p>
        <a class="button button--outline" href="/">
          Siteye dön
        </a>
      </p>
    </AuthLayout>
  );
}

export function EnrollPage(props: {
  config: AppConfig;
  siteName: string;
  email: string;
  qrSvg: string;
  secret: string;
  csrf: string;
  next: string;
  error?: string | undefined;
}) {
  const grouped = props.secret.replace(/(.{4})/g, "$1 ").trim();
  return (
    <AuthLayout config={props.config} title="İki adımlı doğrulamayı kurun" siteName={props.siteName}>
      <p>
        <strong>{props.email}</strong> ile ilk kez giriş yapıyorsunuz. Telefonunuzdaki doğrulama uygulamasıyla (Google
        Authenticator, Microsoft Authenticator, 1Password vb.) aşağıdaki kodu okutun.
      </p>
      <div class="qr" role="img" aria-label="Doğrulama uygulaması için QR kod">
        {raw(props.qrSvg)}
      </div>
      <p class="field__hint">QR kodu okutamıyorsanız bu anahtarı elle girin:</p>
      <code class="secret">{grouped}</code>
      {props.error ? <div class="flash flash--error">{props.error}</div> : null}
      <form class="form" method="post" action="/yonetim/dogrulama/kurulum">
        <CsrfField token={props.csrf} />
        <input type="hidden" name="sonra" value={props.next} />
        <div class="field">
          <label class="field__label" for="kurulum-kodu">
            Uygulamadaki 6 haneli kod
          </label>
          <input
            class="input code-input"
            id="kurulum-kodu"
            name="kod"
            inputmode="numeric"
            autocomplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxlength={7}
            required
          />
        </div>
        <button class="button" type="submit">
          Kurulumu tamamla
        </button>
      </form>
    </AuthLayout>
  );
}

export function RecoveryCodesPage(props: {
  config: AppConfig;
  siteName: string;
  codes: string[];
  next: string;
  title?: string;
}) {
  return (
    <AuthLayout config={props.config} title={props.title ?? "Kurtarma kodlarınız"} siteName={props.siteName}>
      <p>
        Telefonunuza ulaşamazsanız bu kodlardan biriyle giriş yapabilirsiniz. Her kod bir kez kullanılır.{" "}
        <strong>Kodları şimdi yazdırın ya da şifre yöneticinize kaydedin; bir daha gösterilmeyecek.</strong>
      </p>
      <ul class="recovery">
        {props.codes.map((code) => (
          <li>{code}</li>
        ))}
      </ul>
      <div class="button-row">
        <button class="button button--outline" type="button" data-print hidden>
          Yazdır
        </button>
        <a class="button" href={props.next}>
          Kaydettim, devam et
        </a>
      </div>
    </AuthLayout>
  );
}

export function VerifyPage(props: {
  config: AppConfig;
  siteName: string;
  email: string;
  csrf: string;
  next: string;
  error?: string | undefined;
  lockedUntil?: string | null | undefined;
}) {
  return (
    <AuthLayout config={props.config} title="Doğrulama kodu" siteName={props.siteName}>
      <p>
        <strong>{props.email}</strong> için doğrulama uygulamanızdaki 6 haneli kodu girin. Telefonunuz yanınızda değilse
        kurtarma kodlarınızdan birini kullanabilirsiniz.
      </p>
      {props.lockedUntil ? (
        <div class="flash flash--error" role="alert">
          Çok sayıda hatalı deneme yapıldı. Güvenlik için giriş {formatDateTime(props.lockedUntil)} saatine kadar
          kapatıldı.
        </div>
      ) : (
        <>
          {props.error ? (
            <div class="flash flash--error" role="alert">
              {props.error}
            </div>
          ) : null}
          <form class="form" method="post" action="/yonetim/dogrulama">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="sonra" value={props.next} />
            <div class="field">
              <label class="field__label" for="dogrulama-kodu">
                Kod
              </label>
              <input
                class="input code-input"
                id="dogrulama-kodu"
                name="kod"
                autocomplete="one-time-code"
                maxlength={12}
                required
                autofocus
              />
              <p class="field__hint">Kurtarma kodu biçimi: abcde-12345</p>
            </div>
            <button class="button" type="submit">
              Giriş yap
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
