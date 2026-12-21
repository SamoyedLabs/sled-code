import type { Element, Root, ElementContent } from "hast";

export type BotStreamingChunk = { length: number; revealedAt: number };

/** OpenBot streamingReveal.splitStreamingTrail, preserving complete words across source markup. */
export function splitBotStreamingTrail(
  text: string,
  trail: readonly BotStreamingChunk[],
  after = 0,
) {
  const chunks: { text: string; revealedAt: number }[] = [];
  let end = text.length;
  let skip = after;
  for (let index = trail.length - 1; index >= 0 && end > 0; index -= 1) {
    const step = trail[index];
    if (!step) continue;
    if (skip >= step.length) {
      skip -= step.length;
      continue;
    }
    let start = Math.max(0, end - step.length + skip);
    skip = 0;
    while (start < end && /\S/u.test(text.charAt(start - 1)) && /\S/u.test(text.charAt(start)))
      start += 1;
    if (start >= end) continue;
    chunks.unshift({ text: text.slice(start, end), revealedAt: step.revealedAt });
    end = start;
  }
  return { prefix: text.slice(0, end), chunks };
}

/** React-owned spans through the existing Markdown AST extension point; never mutate rendered DOM. */
export function botStreamingTrailPlugin(
  body: string,
  trail: readonly BotStreamingChunk[],
  now: number,
  fadeMs = 300,
) {
  return (tree: Root) => {
    let cursor = 0;
    const visit = (parent: Element | Root) => {
      const children: ElementContent[] = [];
      for (const node of parent.children) {
        if (node.type === "doctype") continue;
        if (node.type === "element") {
          cursor = Math.max(cursor, node.position?.start.offset ?? 0);
          if (!["code", "pre", "svg"].includes(node.tagName)) visit(node);
          cursor = Math.max(cursor, node.position?.end.offset ?? 0);
        }
        // Words positions elements but leaves their text unpositioned.
        const start = node.type === "text" ? body.indexOf(node.value, cursor) : -1;
        if (node.type !== "text" || start < 0) {
          children.push(node);
          continue;
        }
        const offset = start + node.value.length;
        cursor = offset;
        const split = splitBotStreamingTrail(node.value, trail, Math.max(0, body.length - offset));
        if (split.prefix) children.push({ type: "text", value: split.prefix });
        for (const chunk of split.chunks) {
          const elapsed = Math.max(0, now - chunk.revealedAt);
          if (elapsed >= fadeMs) {
            children.push({ type: "text", value: chunk.text });
            continue;
          }
          children.push({
            type: "element",
            tagName: "span",
            children: [{ type: "text", value: chunk.text }],
            properties: {
              className: ["ob-chat-stream-word"],
              style: `animation-delay: -${elapsed}ms`,
            },
          });
        }
      }
      parent.children = children;
    };
    visit(tree);
  };
}
