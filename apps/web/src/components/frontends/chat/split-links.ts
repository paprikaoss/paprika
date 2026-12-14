export type ChatTextPart = { text: string; href?: undefined } | { text: string; href: string };

const TRAILING = new Set([".", ",", ";", ":", "!", "?", ")", "]", "}", "'", '"']);

export function splitChatLinks(text: string): ChatTextPart[] {
  const parts: ChatTextPart[] = [];
  const pattern = /https?:\/\/\S+/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    let href = match[0];
    while (href.length > 0 && TRAILING.has(href[href.length - 1]!)) href = href.slice(0, -1);
    const start = match.index;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: href, href });
    last = start + href.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
