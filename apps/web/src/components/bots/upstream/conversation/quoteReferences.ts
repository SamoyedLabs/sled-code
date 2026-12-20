import type { Element, Root } from "hast";

import { botQuoteHref } from "@t3tools/client-runtime/openbot/presentation";
export { botQuoteHref, botQuoteReference } from "@t3tools/client-runtime/openbot/presentation";

// Source semanticChatTag: a quote is a link immediately preceded by @, never code or an ordinary link.
export const botQuoteReferencesPlugin = (tree: Root) => {
  const visit = (parent: Root | Element) => {
    for (let index = 0; index < parent.children.length; index += 1) {
      const node = parent.children[index];
      if (!node) continue;
      const previous = parent.children[index - 1];
      const href = node.type === "element" && node.tagName === "a" ? node.properties.href : null;
      const match = typeof href === "string" ? /^(quote)(\+uri)?:([^\r\n]+)$/u.exec(href) : null;
      if (
        node.type === "element" &&
        match &&
        previous?.type === "text" &&
        previous.value.endsWith("@")
      ) {
        const decode = (value: string) => {
          try {
            return match[2] ? decodeURIComponent(value) : value;
          } catch {
            return value;
          }
        };
        const text = decode(
          node.children.map((child) => ("value" in child ? child.value : "")).join(""),
        );
        const id = decode(match[3]!);
        if (id && text) {
          previous.value = previous.value.slice(0, -1);
          node.properties.href = botQuoteHref(id, text);
          node.children = [{ type: "text", value: text }];
        }
      } else if (node.type === "element" && node.tagName !== "code" && node.tagName !== "pre")
        visit(node);
    }
  };
  visit(tree);
};
