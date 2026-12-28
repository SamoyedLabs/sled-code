// Exercises the raw Node listener, like the guards acceptTls sits behind.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeTls from "node:tls";

import * as NodeSecureRandom from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as LocalCertificate from "./localCertificate.ts";
import { acceptTls } from "./localTls.ts";

const layerSecrets = ServerSecretStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "sled-local-tls-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeSecureRandom.layer)),
);
/** A server start: reads the certificate the store has, or creates it. */
const start = LocalCertificate.LocalCertificate.pipe(
  Effect.provide(LocalCertificate.layer, { local: true }),
  Effect.map(Option.getOrThrow),
);

/** The record header of a handshake message whose body never arrives. */
const CLIENT_HELLO_START = Buffer.from([0x16, 0x03, 0x01, 0x00, 0x80, 0x01]);

const listen = async (server: NodeHttp.Server) => {
  server.listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  return (server.address() as NodeNet.AddressInfo).port;
};

const get = async (request: NodeHttp.ClientRequest) => {
  request.end();
  const [response] = (await NodeEvents.EventEmitter.once(request, "response")) as [
    NodeHttp.IncomingMessage,
  ];
  let body = "";
  for await (const chunk of response) body += String(chunk);
  return body;
};

it.effect("answers HTTPS with its own lasting key and plain HTTP on one port", () =>
  Effect.gen(function* () {
    const identity = yield* start;
    expect(yield* start).toEqual(identity);

    yield* Effect.promise(async () => {
      const server = acceptTls(
        NodeHttp.createServer((request, response) => {
          response.end("encrypted" in request.socket ? "https" : "http");
        }),
        identity,
      );
      server.on("upgrade", (_request, socket) => {
        socket.end(
          "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
        );
      });
      const port = await listen(server);
      const address = { host: "127.0.0.1", port, agent: false };
      const secure = { ...address, rejectUnauthorized: false };

      expect(await get(NodeHttp.request(address))).toBe("http");
      expect(await get(NodeHttps.request(secure))).toBe("https");

      const upgrade = NodeHttps.request({
        ...secure,
        headers: { connection: "Upgrade", upgrade: "websocket" },
      });
      upgrade.end();
      const [response, socket] = (await NodeEvents.EventEmitter.once(upgrade, "upgrade")) as [
        NodeHttp.IncomingMessage,
        NodeTls.TLSSocket,
      ];
      expect(response.statusCode).toBe(101);
      const spki = new NodeCrypto.X509Certificate(socket.getPeerCertificate().raw).publicKey.export(
        { type: "spki", format: "der" },
      );
      expect(NodeCrypto.createHash("sha256").update(spki).digest("base64url")).toBe(
        identity.fingerprint,
      );
      socket.destroy();

      // A phone that refuses the certificate hangs up mid-handshake.
      const refusing = NodeNet.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
      await NodeEvents.EventEmitter.once(refusing, "connect");
      refusing.write(CLIENT_HELLO_START);
      refusing.end();
      refusing.resume();
      await NodeEvents.EventEmitter.once(refusing, "end");

      // A connection that never says what it is must not hold the server open.
      const silent = NodeNet.connect(port, "127.0.0.1");
      await NodeEvents.EventEmitter.once(silent, "connect");
      silent.on("error", () => undefined);
      await get(NodeHttp.request(address));
      const closed = NodeEvents.EventEmitter.once(server, "close");
      server.close();
      await closed;
      silent.destroy();
    });
  }).pipe(Effect.provide(layerSecrets)),
);

it.effect("refuses a connection it does not accept before any handshake", () =>
  Effect.gen(function* () {
    const identity = yield* start;
    yield* Effect.promise(async () => {
      const server = NodeHttp.createServer();
      server.on("connection", (socket) => socket.destroy());
      const port = await listen(acceptTls(server, identity, () => false));
      const client = NodeTls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false });
      let secured = false;
      client.on("secureConnect", () => (secured = true));
      client.on("error", () => undefined);
      await new Promise((resolve) => client.once("close", resolve));
      expect(secured).toBe(false);
      server.close();
    });
  }).pipe(Effect.provide(layerSecrets)),
);
