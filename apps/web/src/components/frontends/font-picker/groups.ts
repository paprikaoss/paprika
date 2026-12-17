export const COMMON_FAMILIES = [
  "Inter, system-ui, sans-serif",
  "system-ui, sans-serif",
  "sans-serif",
  "serif",
  "monospace",
  "Georgia, serif",
  "Times New Roman, Times, serif",
  "Arial, Helvetica, sans-serif",
  "Helvetica, Arial, sans-serif",
  "Courier New, Courier, monospace",
  "ui-sans-serif, system-ui, sans-serif",
  "ui-serif, Georgia, serif",
  "ui-monospace, monospace",
  "Segoe UI, system-ui, sans-serif",
  "Roboto, system-ui, sans-serif",
  "Verdana, Geneva, sans-serif",
  "Tahoma, Geneva, sans-serif",
] as const;

export type FontGroups = {
  designSystem: string[];
  document: string[];
  common: string[];
  system: string[];
};

export function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set([...values].map((value) => value.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function familyLabel(stack: string): string {
  return stack.split(",")[0]?.trim().replace(/^["']|["']$/g, "") || stack;
}

export function groupFonts(input: {
  value: string;
  designSystemFonts?: readonly string[];
  documentFonts: readonly string[];
  commonFonts: readonly string[];
  systemFonts: readonly string[];
}): FontGroups {
  const designSystem: string[] = [];
  const dsLabels = new Set<string>();
  const taken = new Set<string>();
  for (const raw of input.designSystemFonts ?? []) {
    const family = raw.trim();
    const labelKey = familyLabel(family).toLowerCase();
    if (!family || dsLabels.has(labelKey)) continue;
    dsLabels.add(labelKey);
    taken.add(family);
    designSystem.push(family);
  }
  const notInDs = (family: string) => !taken.has(family) && !dsLabels.has(familyLabel(family).toLowerCase());
  const common = uniqueSorted(input.commonFonts).filter(notInDs);
  common.forEach((family) => taken.add(family));
  const document = uniqueSorted(input.documentFonts).filter(notInDs);
  document.forEach((family) => taken.add(family));
  const current = input.value.trim();
  if (current && notInDs(current)) {
    document.unshift(current);
    taken.add(current);
  }
  const system = uniqueSorted(input.systemFonts).filter(notInDs);
  return { designSystem, document, common, system };
}
