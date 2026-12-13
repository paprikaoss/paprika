const INVALID_SLUG = /[^A-Za-z0-9_.-]+/g;

/** Builds a safe `doc.fonts` asset key (`[A-Za-z0-9_.-]{1,100}`) matching the server convention. */
export function fontAssetSlug(family: string, weight: number, italic: boolean): string {
  let clean = family.trim().toLowerCase().replace(INVALID_SLUG, "-").replace(/^[-.]+|[-.]+$/g, "");
  if (!clean || clean === "__proto__") clean = "font";
  const suffix = `-${Math.round(weight)}${italic ? "-italic" : ""}`;
  const maxPrefix = 100 - suffix.length;
  if (clean.length > maxPrefix) {
    clean = clean.slice(0, maxPrefix).replace(/[-.]+$/g, "") || "font";
  }
  return `${clean}${suffix}`;
}
