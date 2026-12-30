import { describe, expect, it } from "@effect/vitest";

import { parsePortProxyPath } from "./PortProxy.ts";

describe("PortProxy.parsePortProxyPath", () => {
  it("parses valid port paths and preserves subpaths", () => {
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/3000")).toEqual({
      port: 3000,
      subPath: "/",
    });
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/5173/src/app.tsx")).toEqual({
      port: 5173,
      subPath: "/src/app.tsx",
    });
  });

  it("rejects out-of-range, malformed, or unrelated paths", () => {
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/0/test")).toBeNull();
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/65536/test")).toBeNull();
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/03000/test")).toBeNull();
    expect(parsePortProxyPath("/api/t3-connect/port-proxy/abc/test")).toBeNull();
    expect(parsePortProxyPath("/api/other/3000")).toBeNull();
  });
});
