import { trimTrailing } from "./markdown";
import { REPO, X_URL, YOUTUBE_URL, pretty } from "./paths";

export const SITE_NAME = "Paprika";
export const DEFAULT_SITE = "https://paprikaspice.org";

export const siteOrigin = (site?: URL) => (site?.href ?? `${DEFAULT_SITE}/`).replace(/\/$/, "");
export const absoluteUrl = (origin: string, page: string) => `${origin}/${pretty(page)}`;

export type JsonLd = Record<string, unknown>;

export function website(origin: string, lang: string): JsonLd {
  return {
    "@type": "WebSite",
    "@id": `${origin}/#website`,
    name: SITE_NAME,
    url: `${origin}/`,
    inLanguage: lang,
    publisher: { "@id": `${origin}/#organization` },
  };
}

export function organization(origin: string): JsonLd {
  return {
    "@type": "Organization",
    "@id": `${origin}/#organization`,
    name: SITE_NAME,
    url: `${origin}/`,
    logo: `${origin}/brand/icon.svg`,
    sameAs: [REPO, X_URL, YOUTUBE_URL],
  };
}

export function softwareApplication(
  origin: string,
  url: string,
  lang: string,
  description: string,
  opts?: { version?: string; downloadUrl?: string },
): JsonLd {
  return {
    "@type": "SoftwareApplication",
    "@id": `${origin}/#software`,
    name: SITE_NAME,
    url,
    description,
    inLanguage: lang,
    applicationCategory: "DesignApplication",
    operatingSystem: "Linux, macOS, Windows",
    isAccessibleForFree: true,
    license: `${REPO}/blob/main/LICENSE`,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    ...(opts?.version ? { softwareVersion: opts.version } : {}),
    downloadUrl: opts?.downloadUrl ?? `${origin}/${lang === "pt-BR" ? "pt-BR/downloads/" : "downloads/"}`,
    softwareHelp: `${origin}/${lang === "pt-BR" ? "docs/pt-BR/" : "docs/"}`,
    image: `${origin}/og/${lang === "pt-BR" ? "pt-BR" : "en"}.png`,
    publisher: { "@id": `${origin}/#organization` },
  };
}

export function techArticle(origin: string, url: string, lang: string, headline: string, description: string, markdown?: string): JsonLd {
  return {
    "@type": "TechArticle",
    "@id": `${url}#article`,
    headline,
    description,
    url,
    inLanguage: lang,
    isPartOf: { "@id": `${origin}/#website` },
    about: { "@id": `${origin}/#software` },
    ...(markdown ? { encoding: { "@type": "MediaObject", encodingFormat: "text/markdown", contentUrl: markdown } } : {}),
  };
}

export function breadcrumbs(items: [string, string][]): JsonLd {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
  };
}

export const graph = (nodes: JsonLd[]) => JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");

export function seoTitle(title: string, suffix: string, max = 60): string {
  const full = `${title} · ${suffix}`;
  if (full.length <= max) return full;
  const short = `${title} · ${SITE_NAME}`;
  if (short.length <= max) return short;
  const room = max - ` · ${SITE_NAME}`.length - 1;
  const cut = title.slice(0, room);
  return `${trimTrailing(cut.slice(0, cut.lastIndexOf(" ")), ",;:. -")}… · ${SITE_NAME}`;
}
