import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ConnectedApps from "./ConnectedApps.ts";

/** Its page for signing in to one account. */
const SIGN_IN_PAGE = /^\/account-connect\/\w[\w-]*$/u;

/**
 * Executor answers a link from another site with a page that reloads itself, which does nothing
 * when the address ends in a fragment, as its sign-in links do. From here it is the same site.
 */
export const layer = HttpRouter.add(
  "GET",
  ConnectedApps.CONNECTED_APPS_OPEN_PATH,
  Effect.gen(function* () {
    const apps = yield* ConnectedApps.ConnectedApps;
    const origin = yield* apps.origin;
    if (origin === null) return HttpServerResponse.empty({ status: 404 });
    const { url } = yield* HttpServerRequest.HttpServerRequest;
    const page = new URL(url, origin).searchParams.get("page");
    if (page !== null && !SIGN_IN_PAGE.test(page)) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const target = new URL(page ?? "/", origin).href;
    return HttpServerResponse.text(
      `<!doctype html><meta charset="utf-8"><title>Executor</title><script>location.replace('${target}'+location.hash)</script>`,
      {
        contentType: "text/html; charset=utf-8",
        headers: {
          "cache-control": "no-store",
          "content-security-policy":
            "default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      },
    );
  }),
);
