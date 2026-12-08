// Hakkımda, İletişim, KVKK ve hata sayfaları.
import type { AppConfig } from "../../config.ts";
import type { SocialLink } from "../../data/public.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import { LIMITS } from "../../shared/limits.ts";
import { Icon } from "../icon.tsx";
import {
  CheckField,
  ErrorSummary,
  ExternalLabel,
  Honeypot,
  Markdown,
  Notice,
  PageHead,
  TextAreaField,
  TextField,
  TurnstileWidget,
} from "./components.tsx";
import { platformIcon } from "./layout.tsx";

export function AboutPage(props: { config: AppConfig; settings: Settings }) {
  const about = props.settings.about;
  const image = mediaUrl(props.config, about.imageKey);
  return (
    <>
      <PageHead title={about.title} />
      <section class="section section--tight">
        <div class={image ? "container about-layout" : "container container--narrow"}>
          {image ? (
            <div class="about-layout__media">
              <img src={image} alt={about.imageAlt} width={800} height={1000} />
            </div>
          ) : null}
          <div>
            <Markdown source={about.bodyMd} />
            <div class="button-row about-actions">
              <a class="button" href="/yayinlar">
                Kitaplarım
              </a>
              <a class="button button--outline" href="/videolar">
                Videolarım
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export interface ContactFormValues {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
}

export const EMPTY_CONTACT_VALUES: ContactFormValues = { name: "", email: "", phone: "", message: "", consent: false };

export const CONTACT_FIELD_LABELS: Record<string, string> = {
  ad: "Ad soyad",
  eposta: "E-posta",
  telefon: "Telefon",
  mesaj: "Mesajınız",
  onay: "Onay",
  dogrulama: "Doğrulama",
};

export interface ContactFormState {
  values: ContactFormValues;
  errors: Record<string, string>;
  problem?: { title: string; message: string } | undefined;
  stamp: string;
  idempotencyKey: string;
}

export function ContactPage(props: {
  config: AppConfig;
  settings: Settings;
  social: SocialLink[];
  sent: boolean;
  state: ContactFormState;
}) {
  const { config, settings, state } = props;
  const { values, errors } = state;
  const contact = settings.contact;
  return (
    <>
      <PageHead title="İletişim" />
      <section class="section section--tight">
        <div class="container contact-layout">
          <div>
            {contact.introMd ? <Markdown source={contact.introMd} class="ask-intro" /> : null}
            {props.sent ? (
              <Notice kind="success" title="Mesajın bana ulaştı" role="status">
                <p>Teşekkür ederim. En kısa sürede e-posta adresine dönüş yapacağım.</p>
              </Notice>
            ) : settings.contactForm.open ? (
              <form class="form" method="post" action="/iletisim" accept-charset="utf-8" data-contact-form>
                {state.problem ? (
                  <Notice kind="error" title={state.problem.title} role="alert">
                    <p>{state.problem.message}</p>
                  </Notice>
                ) : null}
                <ErrorSummary errors={errors} labels={CONTACT_FIELD_LABELS} />
                <input type="hidden" name="damga" value={state.stamp} />
                <input type="hidden" name="islem" value={state.idempotencyKey} />
                <Honeypot />
                <div class="form-grid">
                  <TextField
                    name="ad"
                    label="Ad soyad"
                    required
                    minLength={LIMITS.contact.nameMin}
                    maxLength={LIMITS.contact.nameMax}
                    autocomplete="name"
                    value={values.name}
                    error={errors.ad}
                  />
                  <TextField
                    name="eposta"
                    type="email"
                    label="E-posta"
                    required
                    maxLength={LIMITS.emailMax}
                    autocomplete="email"
                    inputmode="email"
                    value={values.email}
                    error={errors.eposta}
                  />
                  <TextField
                    full
                    name="telefon"
                    type="tel"
                    label="Telefon"
                    optional
                    maxLength={LIMITS.contact.phoneMax}
                    autocomplete="tel"
                    inputmode="tel"
                    value={values.phone}
                    error={errors.telefon}
                  />
                  <TextAreaField
                    full
                    name="mesaj"
                    label="Mesajınız"
                    required
                    minLength={LIMITS.contact.messageMin}
                    maxLength={LIMITS.contact.messageMax}
                    rows={7}
                    value={values.message}
                    error={errors.mesaj}
                  />
                  <CheckField
                    name="onay"
                    required
                    checked={values.consent}
                    error={errors.onay}
                    label={
                      <>
                        <a href="/kvkk" target="_blank" rel="noopener">
                          KVKK Aydınlatma Metni
                        </a>
                        'ni okudum. Mesajıma dönüş yapılabilmesi için bilgilerimin işlenmesini kabul ediyorum.
                      </>
                    }
                  />
                  <TurnstileWidget config={config} action="iletisim" error={errors.dogrulama} />
                </div>
                <div class="form-actions">
                  <button class="button button--wide-mobile" type="submit" data-submit-label="Gönderiliyor…">
                    Mesajı gönder
                  </button>
                </div>
              </form>
            ) : (
              <Notice kind="warning" title="İletişim formu şu an kapalı">
                <p>Bana aşağıdaki e-posta adresinden ulaşabilirsin.</p>
              </Notice>
            )}
          </div>
          <aside class="panel panel--highlight">
            <h2>Bana ulaşın</h2>
            <ul class="contact-list">
              {contact.publicEmail ? (
                <li>
                  <a href={`mailto:${contact.publicEmail}`}>
                    <Icon name="mail" /> {contact.publicEmail}
                  </a>
                </li>
              ) : null}
              {props.social.map((link) => (
                <li>
                  <a href={link.url} target="_blank" rel="noopener noreferrer me">
                    <Icon name={platformIcon(link.platform)} /> {link.label}
                    <ExternalLabel />
                  </a>
                </li>
              ))}
              <li>
                <a href="/soru-sor">
                  <Icon name="question" /> Ders sorusu sormak için: Soru-Cevap
                </a>
              </li>
            </ul>
          </aside>
        </div>
      </section>
    </>
  );
}

export function KvkkPage(props: { settings: Settings }) {
  const kvkk = props.settings.kvkk;
  return (
    <>
      <PageHead title="KVKK Aydınlatma Metni" lead={kvkk.updatedOn ? `Son güncelleme: ${kvkk.updatedOn}` : undefined} />
      <section class="section section--tight">
        <div class="container container--narrow">
          <Markdown source={kvkk.bodyMd} />
        </div>
      </section>
    </>
  );
}

export function ErrorPage(props: { status: number; title: string; message: string; requestId?: string | undefined }) {
  return (
    <section class="error-page">
      <div class="container container--narrow">
        <p class="error-page__code">{props.status}</p>
        <h1>{props.title}</h1>
        <p>{props.message}</p>
        {props.requestId ? <p class="form-note">Hata kodu: {props.requestId}</p> : null}
        <div class="button-row">
          <a class="button" href="/">
            Ana sayfaya dön
          </a>
          <a class="button button--outline" href="/iletisim">
            Bana yazın
          </a>
        </div>
      </div>
    </section>
  );
}
