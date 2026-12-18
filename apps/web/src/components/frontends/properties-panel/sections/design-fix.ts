import type { Document, LintIssue, Op } from "@paprika/core";

type Bag = Record<string, unknown>;

const TOP = new Set(["fill", "color", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "radius"]);
const NESTED: Record<string, [string, string]> = { stroke: ["stroke", "color"], strokeWidth: ["stroke", "width"], gap: ["layout", "gap"], padding: ["layout", "padding"] };

/** Whether one update can put the suggested token of a design-rule finding in place (not a text run, one corner or a shadow). */
export function canFixDesignIssue(issue: LintIssue): boolean {
  return issue.rule === "design-rule" && !!issue.prop && issue.value !== undefined && !!issue.suggest?.startsWith("$") && (TOP.has(issue.prop) || Object.hasOwn(NESTED, issue.prop));
}

/**
 * The update that puts a design-rule finding's suggested token in place of the value it found, or null when it
 * cannot be fixed in one update or the node no longer holds that value.
 */
export function designFixOp(doc: Document, issue: LintIssue): Op | null {
  if (!canFixDesignIssue(issue)) return null;
  const node = doc.nodes[issue.nodeId] as Bag | undefined;
  if (!node) return null;
  const prop = issue.prop!;
  const nested = NESTED[prop];
  const key = nested ? `${nested[0]}.${nested[1]}` : prop;
  const current = nested ? (node[nested[0]] as Bag | undefined)?.[nested[1]] : node[prop];
  if (current !== issue.value) return null;
  return { op: "update", id: issue.nodeId, props: { [key]: issue.suggest } };
}
