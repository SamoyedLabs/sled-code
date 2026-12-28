import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Sled Code Docs",
  description:
    "How to install, use, and run Sled Code, the open-source control plane for coding agents.",
  logo: { image: "/sled-mark.png", text: "Sled Code", href: "https://app.samoyedlabs.com" },
  github: { owner: "SamoyedLabs", repo: "sled-code", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://app.samoyedlabs.com", label: "Open Sled" }],
    repo: false,
  },
  footer: {
    copyright: `© ${new Date().getFullYear()} Samoyed Labs · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/SamoyedLabs/sled-code" },
      { label: "Open Sled", href: "https://app.samoyedlabs.com" },
      { label: "Privacy", href: "https://app.samoyedlabs.com/privacy-policy.html" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  seo: { robots: false },
  deployment: { site: "https://app.samoyedlabs.com", base: "/docs" },
});
