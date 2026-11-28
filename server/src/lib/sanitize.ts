import sanitizeHtml from "sanitize-html";

/** Allow-list for rich task descriptions (matches what the editor produces). */
export function cleanHtml(input: string): string {
  return sanitizeHtml(input, {
    allowedTags: ["p", "br", "b", "strong", "i", "em", "u", "s", "strike", "code", "pre", "blockquote",
      "ul", "ol", "li", "h1", "h2", "h3", "h4", "a", "span", "hr", "div"],
    allowedAttributes: { a: ["href", "title", "target", "rel"], span: ["class"], div: ["class"], code: ["class"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }) },
  }).slice(0, 100_000);
}

export const plain = (s: string, max = 20_000) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, max);
