import { describe, expect, it } from "vite-plus/test";

import {
  hasUnrepresentableProjectPathWhitespace,
  inferProjectTitleFromPath,
  isScratchProject,
  resolveProjectPathForDispatch,
} from "./projects.ts";

describe("resolveProjectPathForDispatch", () => {
  it("collapses dot segments in a typed absolute path so the project is not named ..", () => {
    const path = resolveProjectPathForDispatch("/home/me/code/app/..", null, "Linux");
    expect(path).toBe("/home/me/code");
    expect(inferProjectTitleFromPath(path)).toBe("code");
    expect(resolveProjectPathForDispatch("/home/me/./code/../app/", "/workspace", "Linux")).toBe(
      "/home/me/app",
    );
    expect(resolveProjectPathForDispatch("C:\\Users\\me\\app\\..", null, "Win32")).toBe(
      "C:\\Users\\me",
    );
    expect(resolveProjectPathForDispatch("//server/share/app/..", null, "win32")).toBe(
      "//server/share",
    );
    expect(inferProjectTitleFromPath("//server/share")).toBe("share");
    expect(resolveProjectPathForDispatch("///home/me/../other", null, "Linux")).toBe("/home/other");
  });
});

describe("isScratchProject", () => {
  it("recognizes current and legacy .t3 scratch roots on POSIX and Windows", () => {
    expect(
      isScratchProject(
        { workspaceRoot: "/Users/alice/.sled/scratch" },
        "/Users/alice/.sled/scratch",
      ),
    ).toBe(true);
    expect(
      isScratchProject({ workspaceRoot: "/Users/alice/.t3/scratch" }, "/Users/alice/.sled/scratch"),
    ).toBe(true);
    expect(
      isScratchProject(
        { workspaceRoot: "C:\\Users\\alice\\.t3\\scratch" },
        "C:\\Users\\alice\\.sled\\scratch",
      ),
    ).toBe(true);
    expect(
      isScratchProject({ workspaceRoot: "/Users/alice/.t3/scratch", title: "No project" }, null),
    ).toBe(true);
    expect(
      isScratchProject(
        { workspaceRoot: "C:\\Users\\alice\\.t3\\scratch", title: "No project" },
        undefined,
      ),
    ).toBe(true);
  });

  it("does not treat ordinary projects or subdirectories under scratch as scratch roots", () => {
    expect(
      isScratchProject(
        { workspaceRoot: "/ordinary", title: "No project" },
        "/Users/alice/.sled/scratch",
      ),
    ).toBe(false);
    expect(
      isScratchProject(
        { workspaceRoot: "/Users/alice/.t3/scratch/codex2-setup", title: "Codex2 setup" },
        "/Users/alice/.sled/scratch",
      ),
    ).toBe(false);
    expect(
      isScratchProject(
        { workspaceRoot: "/Users/alice/.t3/scratch", title: "No project", hasCustomTitle: true },
        null,
      ),
    ).toBe(false);
  });
});

describe("hasUnrepresentableProjectPathWhitespace", () => {
  it("rejects paths that would lose whitespace from the final folder name", () => {
    for (const path of [
      "/workspace/demo ",
      "/workspace/demo /",
      "/workspace/demo /child/..",
      "demo /.",
    ]) {
      expect(hasUnrepresentableProjectPathWhitespace(path, "Linux"), path).toBe(true);
    }
    expect(hasUnrepresentableProjectPathWhitespace("./demo /.", "Linux", "/workspace")).toBe(true);
  });

  it("allows a normal folder with a trailing slash and whitespace in a parent folder", () => {
    expect(hasUnrepresentableProjectPathWhitespace("/workspace/demo /child/", "Linux")).toBe(false);
  });
});
