// Hata modeli. JSON uçları RFC 9457 "problem details" (application/problem+json) döner; HTML sayfaları
// aynı bilgiyi site düzeninde gösterir (src/views/public/error.tsx).

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  /** Alan bazında doğrulama hataları (RFC 9457 uzantı üyesi). */
  errors?: Record<string, string>;
  [extension: string]: unknown;
}

const TITLES: Record<number, string> = {
  400: "Geçersiz istek",
  401: "Kimlik doğrulaması gerekli",
  403: "Erişim engellendi",
  404: "Sayfa bulunamadı",
  405: "Yönteme izin verilmiyor",
  409: "Çakışma",
  410: "Artık mevcut değil",
  413: "İstek çok büyük",
  415: "Desteklenmeyen içerik türü",
  422: "Bilgiler doğrulanamadı",
  426: "WebSocket bağlantısı gerekli",
  429: "Çok fazla istek",
  500: "Beklenmeyen bir hata oluştu",
  503: "Hizmet geçici olarak kullanılamıyor",
};

export function statusTitle(status: number): string {
  return TITLES[status] ?? "Hata";
}

export class HttpError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: Record<string, string> | undefined;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    detail?: string,
    options: { title?: string; errors?: Record<string, string>; headers?: Record<string, string> } = {},
  ) {
    super(detail ?? statusTitle(status));
    this.name = "HttpError";
    this.status = status;
    this.title = options.title ?? statusTitle(status);
    this.detail = detail;
    this.errors = options.errors;
    this.headers = options.headers ?? {};
  }

  toProblem(instance?: string): ProblemDetails {
    const problem: ProblemDetails = { type: "about:blank", title: this.title, status: this.status };
    if (this.detail) problem.detail = this.detail;
    if (instance) problem.instance = instance;
    if (this.errors) problem.errors = this.errors;
    return problem;
  }
}

export function problemResponse(problem: ProblemDetails, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(problem), {
    status: problem.status,
    headers: { "Content-Type": "application/problem+json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

/**
 * Sonu eğik çizgili adresin kanonik biçimi: sondaki eğik çizgiler atılır, baştakiler teke indirilir. Baştaki çift eğik
 * çizgi kalsaydı ("//baska.site") tarayıcı yönlendirmeyi başka bir siteye giden adres sayardı (açık yönlendirme).
 */
export function canonicalPath(pathname: string): string {
  return `/${pathname.replace(/^\/+|\/+$/g, "")}`;
}

/** Adres parçasındaki yüzde kodlamasını çözer; kodlama bozuksa (ör. "%FF") null döner. */
export function decodePathPart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
