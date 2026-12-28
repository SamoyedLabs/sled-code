// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- These guards sit on the raw node:http listener.
import type * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeTls from "node:tls";

const TLS_HANDSHAKE_RECORD = 0x16;

/** What Node allows a connection that sends no request, so a silent one ends no later than before. */
const FIRST_BYTE_TIMEOUT_MS = 60_000;

/**
 * Answers HTTPS and plain HTTP on one port, told apart by the first byte. Decrypted connections go
 * to the same `connection` listeners, so call it once the server's guards are attached. `accepts`
 * refuses a connection before it can make the server sign a handshake.
 */
export function acceptTls<T extends NodeHttp.Server>(
  server: T,
  identity: { readonly key: string; readonly certificate: string },
  accepts: (socket: NodeNet.Socket) => boolean = () => true,
): T {
  const emit = server.emit.bind(server);
  const undecided = new Set<NodeNet.Socket>();
  const tlsServer = NodeTls.createServer({
    key: identity.key,
    cert: identity.certificate,
    ALPNProtocols: ["http/1.1"],
  });
  tlsServer.on("secureConnection", (socket) => emit("connection", socket));
  // A client that does not know this certificate ends the handshake. That is its answer, not a fault.
  tlsServer.on("tlsClientError", (_error, socket) => socket.destroy());

  const route = (socket: NodeNet.Socket) => {
    const settle = () => {
      undecided.delete(socket);
      clearTimeout(timer);
      socket.off("readable", onReadable);
      socket.off("error", onError);
      socket.off("close", settle);
    };
    const onReadable = () => {
      const first = socket.read(1) as Buffer | null;
      // The peer closed without sending anything.
      if (first === null) return;
      settle();
      socket.unshift(first);
      if (first[0] !== TLS_HANDSHAKE_RECORD) {
        emit("connection", socket);
        return;
      }
      // HTTP servers accept half-open sockets, which TLS would keep when a client leaves mid-handshake.
      socket.allowHalfOpen = false;
      tlsServer.emit("connection", socket);
    };
    const onError = () => socket.destroy();
    const timer = setTimeout(() => socket.destroy(), FIRST_BYTE_TIMEOUT_MS);
    timer.unref();
    undecided.add(socket);
    socket.on("readable", onReadable);
    socket.on("error", onError);
    socket.on("close", settle);
  };

  server.emit = (event: string, ...args: unknown[]) => {
    const socket = args[0] as NodeNet.Socket;
    if (event !== "connection" || !accepts(socket)) return emit(event, ...args);
    route(socket);
    return true;
  };
  // `close` calls this. Node does not know the undecided connections, which would hold it open.
  const closeIdleConnections = server.closeIdleConnections.bind(server);
  server.closeIdleConnections = () => {
    for (const socket of undecided) socket.destroy();
    closeIdleConnections();
  };
  return server;
}
