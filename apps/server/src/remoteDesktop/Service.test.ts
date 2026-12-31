import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import {
  RemoteDesktopError,
  type RemoteDesktopNativeCommand,
  type RemoteDesktopNativeEvent,
  type RemoteDesktopNativeResult,
} from "@t3tools/contracts/remoteDesktop";
import { AuthDesktopOperateScope } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Authority from "./Authority.ts";
import * as NativeChannel from "./NativeChannel.ts";
import * as RemoteDesktop from "./Service.ts";
import * as Connectivity from "./Connectivity.ts";

const owner: Authority.Owner = {
  sessionId: AuthSessionId.make("desktop-owner"),
  subject: "owner",
  scopes: [AuthDesktopOperateScope],
};
const other: Authority.Owner = { ...owner, sessionId: AuthSessionId.make("other-owner") };
const input = {
  clientNonce: "10000000-0000-4000-8000-000000000001",
  clientFingerprint: "A".repeat(43),
  hostFingerprint: "B".repeat(43),
  offer: "v=0\r\n",
};
const relayOffer = "v=0\r\na=candidate:1 1 udp 1 192.0.2.1 50000 typ relay\r\n";
const directOffer = "v=0\r\na=candidate:1 1 udp 1 192.0.2.1 50000 typ host\r\n";
const setup = Effect.fn("RemoteDesktopTest.setup")(function* (
  options: {
    rtpFingerprint?: string;
    oneStream?: boolean;
    holdStart?: boolean;
    wrongAnswer?: boolean;
    refuseAfterStart?: boolean;
    disabled?: boolean;
    deniedPermissions?: boolean;
    relay?: boolean;
    relayOnly?: boolean;
    relayRemoved?: boolean;
    nativeAnswer?: string;
    connectivityExpiresAt?: number;
    rotatedConnectivityExpiresAt?: number;
    wrongRestartAnswer?: boolean;
    holdRotation?: boolean;
  } = {},
) {
  const commands: RemoteDesktopNativeCommand[] = [];
  const live = new Set<string>();
  const credentialRequests: string[] = [];
  const stopped = yield* Queue.unbounded<string>();
  const invalidated = yield* Deferred.make<void>();
  const started = yield* Deferred.make<Extract<RemoteDesktopNativeCommand, { type: "start" }>>();
  const answer = yield* Deferred.make<RemoteDesktopNativeResult>();
  const rotationStarted = yield* Deferred.make<void>();
  const rotationPermit = yield* Deferred.make<void>();
  const events = yield* PubSub.bounded<RemoteDesktopNativeEvent>(16);
  let allowed = true;
  let authorizationReads = 0;
  const authority = Authority.Authority.of({
    authorize: () =>
      Effect.suspend(() => {
        authorizationReads++;
        return allowed && !(options.refuseAfterStart && authorizationReads > 2)
          ? Effect.succeed(3_600_000)
          : Effect.fail(new RemoteDesktopError({ reason: "revoked" }));
      }),
    invalidated: () => Deferred.await(invalidated),
  });
  const native = NativeChannel.NativeChannel.of({
    available: true,
    subscribe: PubSub.subscribe(events).pipe(Effect.map(Stream.fromSubscription)),
    request: (command) =>
      Effect.gen(function* () {
        commands.push(command);
        switch (command.type) {
          case "status":
            return {
              type: "status" as const,
              status: {
                ...(options.deniedPermissions
                  ? { permissions: { screenRecording: false, accessibility: true } }
                  : {}),
                available: true,
                enabled: true,
                remoteEnabled: !options.disabled,
                internetEnabled: true,
                hostFingerprint: input.hostFingerprint,
                ...(options.rtpFingerprint ? { rtpFingerprint: options.rtpFingerprint } : {}),
              },
            };
          case "start":
            yield* Deferred.succeed(started, command);
            if (options.oneStream && live.size)
              return { type: "error" as const, reason: "limit" as const };
            live.add(command.sessionId);
            if (options.holdStart) return yield* Deferred.await(answer);
            return {
              type: "answer" as const,
              answer: options.nativeAnswer ?? "v=0\r\n",
              sessionId: command.sessionId,
              clientNonce: command.clientNonce,
              expiresAt: command.expiresAt,
              hostFingerprint: options.wrongAnswer ? "C".repeat(43) : command.hostFingerprint,
            };
          case "renew":
            return { ...command, type: "renewed" as const };
          case "restart":
            return {
              ...command,
              type: "answer" as const,
              answer: options.nativeAnswer ?? "v=0\r\n",
              hostFingerprint: options.wrongRestartAnswer
                ? "C".repeat(43)
                : command.hostFingerprint,
            };
          case "stop":
            live.delete(command.sessionId);
            yield* Queue.offer(stopped, command.sessionId);
            return { ...command, type: "stopped" as const };
        }
      }),
  });
  const context = yield* Layer.build(
    RemoteDesktop.layer.pipe(
      Layer.provide(Layer.succeed(Authority.Authority, authority)),
      Layer.provide(Layer.succeed(NativeChannel.NativeChannel, native)),
      Layer.provide(NodeCrypto.layer),
      Layer.provide(
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({
            get: (ownerId) =>
              Effect.gen(function* () {
                credentialRequests.push(ownerId);
                if (options.holdRotation && credentialRequests.length > 1) {
                  yield* Deferred.succeed(rotationStarted, undefined);
                  yield* Deferred.await(rotationPermit);
                }
                return {
                  iceServers: [],
                  expiresAt:
                    credentialRequests.length > 1
                      ? (options.rotatedConnectivityExpiresAt ??
                        options.connectivityExpiresAt ??
                        3_600_000)
                      : (options.connectivityExpiresAt ?? 3_600_000),
                  relayAvailable:
                    options.relay === true &&
                    !(options.relayRemoved && credentialRequests.length > 1),
                  relayOnly:
                    options.relayOnly === true &&
                    !(options.relayRemoved && credentialRequests.length > 1),
                };
              }),
          }),
        ),
      ),
    ),
  );
  return {
    service: Context.get(context, RemoteDesktop.Service),
    commands,
    credentialRequests,
    stopped,
    started,
    answer,
    events,
    rotationStarted,
    rotationPermit,
    revoke: Effect.sync(() => {
      allowed = false;
    }).pipe(Effect.andThen(Deferred.succeed(invalidated, undefined))),
  };
});

describe("RemoteDesktop session ownership and leases", () => {
  it.effect("binds virtual displays to the authenticated pairing across new stream leases", () =>
    Effect.gen(function* () {
      const rtpFingerprint = "C".repeat(43);
      const f = yield* setup({ rtpFingerprint });
      for (const client of [owner, owner, other]) {
        const { sessionId } = yield* f.service.start(client, {
          ...input,
          hostFingerprint: rtpFingerprint,
          transport: "rtp-v1",
          display: { width: 1920, height: 1080, refreshHz: 120 },
        });
        yield* f.service.stop(client, { sessionId });
      }
      const ids = f.commands.filter((c) => c.type === "start").map((c) => c.displayId);
      expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).toMatch(/^[0-9a-f]{32}$/);
      expect(ids[2]).not.toBe(ids[0]);
    }),
  );
  it.effect("hands the computer to the device a person connects from, never to a reconnect", () =>
    Effect.gen(function* () {
      const rtpFingerprint = "C".repeat(43);
      const f = yield* setup({ rtpFingerprint, oneStream: true });
      const stream = { ...input, hostFingerprint: rtpFingerprint, transport: "rtp-v1" as const };
      const nonce = (n: number) => ({
        clientNonce: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      });
      const first = yield* f.service.start(owner, { ...stream, takeover: true });
      expect(
        yield* f.service.start(other, { ...stream, ...nonce(2) }).pipe(Effect.flip),
      ).toMatchObject({ reason: "in_use" });
      expect(yield* f.service.renew(owner, first)).toMatchObject({ sessionId: first.sessionId });

      yield* f.service.start(other, { ...stream, ...nonce(3), takeover: true });
      expect(yield* Queue.take(f.stopped)).toBe(first.sessionId);
      expect(
        yield* f.service.start(owner, { ...stream, ...nonce(4) }).pipe(Effect.flip),
      ).toMatchObject({ reason: "in_use" });

      // The same device reloads its page before its old lease ends, on a host with one stream.
      const reloaded = yield* f.service.start(other, { ...stream, ...nonce(5), takeover: true });
      expect(yield* f.service.renew(other, reloaded)).toMatchObject({
        sessionId: reloaded.sessionId,
      });
    }).pipe(Effect.scoped),
  );
  it.effect("keeps the RTP certificate separate from the inner TLS identity through restart", () =>
    Effect.gen(function* () {
      const rtpFingerprint = "C".repeat(43);
      const f = yield* setup({ rtpFingerprint });
      const request = { ...input, transport: "rtp-v1" as const, hostFingerprint: rtpFingerprint };
      for (const bad of [
        { ...request, hostFingerprint: input.hostFingerprint },
        { ...input, hostFingerprint: rtpFingerprint },
      ]) {
        expect(yield* f.service.start(owner, bad).pipe(Effect.flip)).toMatchObject({
          reason: "identity_mismatch",
        });
      }
      const legacy = yield* setup();
      expect(yield* legacy.service.start(owner, request).pipe(Effect.flip)).toMatchObject({
        reason: "identity_mismatch",
      });
      const { sessionId } = yield* f.service.start(owner, request);
      expect(f.commands.find((c) => c.type === "start")).toMatchObject(request);
      const next = yield* f.service.restart(owner, { sessionId, offer: input.offer });
      expect(next.hostFingerprint).toBe(rtpFingerprint);
      yield* f.revoke;
      expect(yield* Queue.take(f.stopped)).toBe(sessionId);
    }),
  );
  it.effect("requires relay candidates on both sides of a relay-only admission", () =>
    Effect.gen(function* () {
      const f = yield* setup({ relay: true, relayOnly: true, nativeAnswer: relayOffer });
      for (const offer of [input.offer, directOffer, relayOffer + directOffer.slice(5)]) {
        expect(yield* f.service.start(owner, { ...input, offer }).pipe(Effect.flip)).toMatchObject({
          reason: "transport",
        });
      }
      expect(f.commands.some((command) => command.type === "start")).toBe(false);
      const answer = yield* f.service.start(owner, { ...input, offer: relayOffer });
      expect(answer.answer).toBe(relayOffer);
      const brokenHost = yield* setup({ relay: true, relayOnly: true, nativeAnswer: directOffer });
      expect(
        yield* brokenHost.service.start(owner, { ...input, offer: relayOffer }).pipe(Effect.flip),
      ).toMatchObject({ reason: "transport" });
      expect(yield* Queue.take(brokenHost.stopped)).toBe(
        (yield* Deferred.await(brokenHost.started)).sessionId,
      );
    }).pipe(Effect.scoped),
  );
  it.effect("prefers IPv4 for viewers in the same home network, and only for them", () =>
    Effect.gen(function* () {
      const ipv4 = "a=candidate:1 1 udp 2113937151 b.local 60000 typ host\r\n";
      const ipv6 = (address: string) =>
        "a=candidate:2 1 udp 2113939711 a.local 60001 typ host\r\n" +
        `a=candidate:3 1 udp 1677732095 ${address} 60001 typ srflx raddr :: rport 0\r\n`;
      const hostAnswer = (priority: number) =>
        "a=candidate:4 1 udp 2122194687 192.168.1.9 50000 typ host\r\n" +
        `a=candidate:5 1 udp ${priority} 2001:db8:1:2::9 50001 typ host\r\n`;
      const f = yield* setup({ nativeAnswer: hostAnswer(2122262783) });
      const offered = () => f.commands.flatMap((c) => ("offer" in c ? [c.offer] : [])).at(-1);
      const { answer, sessionId } = yield* f.service.start(owner, {
        ...input,
        offer: ipv4 + ipv6("2001:db8:1:2:a::7"),
      });
      expect(offered()).toBe(ipv4);
      expect(answer).toBe(hostAnswer(2105485567));
      for (const offer of [ipv4 + ipv6("2001:db8:1:3::7"), ipv6("2001:db8:1:2:a::7")]) {
        const other = yield* f.service.restart(owner, { sessionId, offer });
        expect(offered()).toBe(offer);
        expect(other.answer).toBe(hostAnswer(2122262783));
      }
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.NetworkInterfaces, () => ({
        en0: [
          {
            address: "2001:db8:1:2::9",
            cidr: "2001:db8:1:2::9/64",
            family: "IPv6",
            internal: false,
            mac: "02:00:00:00:00:01",
            netmask: "ffff:ffff:ffff:ffff::",
            scopeid: 0,
          },
        ],
      })),
    ),
  );
  it.effect("keeps an active relay-only path when a restart cannot obtain TURN", () =>
    Effect.gen(function* () {
      const f = yield* setup({
        relay: true,
        relayOnly: true,
        relayRemoved: true,
        nativeAnswer: relayOffer,
      });
      const { sessionId } = yield* f.service.start(owner, { ...input, offer: relayOffer });
      expect(
        yield* f.service.restart(owner, { sessionId, offer: relayOffer }).pipe(Effect.flip),
      ).toMatchObject({ reason: "transport" });
      expect(f.commands.some((command) => command.type === "restart")).toBe(false);
      expect(yield* f.service.renew(owner, { sessionId })).toMatchObject({ sessionId });
    }).pipe(Effect.scoped),
  );
  it.effect("does not restart a revoked device after slow credential issuance completes", () =>
    Effect.gen(function* () {
      const f = yield* setup({ holdRotation: true });
      const answer = yield* f.service.start(owner, input);
      const pending = yield* f.service
        .restart(owner, { sessionId: answer.sessionId, offer: input.offer })
        .pipe(Effect.forkChild);
      yield* Deferred.await(f.rotationStarted);
      yield* f.revoke;
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
      yield* Deferred.succeed(f.rotationPermit, undefined);
      expect(yield* Fiber.join(pending).pipe(Effect.flip)).toMatchObject({ reason: "revoked" });
      expect(f.commands.filter((c) => c.type === "restart")).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
  it.effect(
    "extends a live relay session past the old credential deadline only after a pinned restart answer",
    () =>
      Effect.gen(function* () {
        const f = yield* setup({
          relay: true,
          connectivityExpiresAt: 70_000,
          rotatedConnectivityExpiresAt: 130_000,
        });
        const answer = yield* f.service.start(owner, input);
        yield* TestClock.adjust("20 seconds");
        yield* f.service.restart(owner, { sessionId: answer.sessionId, offer: input.offer });
        yield* TestClock.adjust("20 seconds");
        expect((yield* f.service.renew(owner, { sessionId: answer.sessionId })).expiresAt).toBe(
          70_000,
        );
        yield* TestClock.adjust("20 seconds");
        expect((yield* f.service.renew(owner, { sessionId: answer.sessionId })).expiresAt).toBe(
          90_000,
        );
        expect(f.commands.filter((c) => c.type === "stop")).toHaveLength(0);
        const wrong = yield* setup({ wrongRestartAnswer: true });
        const initial = yield* wrong.service.start(owner, input);
        expect(
          yield* wrong.service
            .restart(owner, { sessionId: initial.sessionId, offer: input.offer })
            .pipe(Effect.flip),
        ).toMatchObject({ reason: "identity_mismatch" });
        expect(yield* Queue.take(wrong.stopped)).toBe(initial.sessionId);
      }).pipe(Effect.scoped),
  );
  it.effect("renews TURN material only for the owning active session and preserves its pins", () =>
    Effect.gen(function* () {
      const f = yield* setup({ relay: true });
      const answer = yield* f.service.start(owner, input);
      const restart = { sessionId: answer.sessionId, offer: "v=0\r\na=ice-ufrag:new\r\n" };
      expect(yield* f.service.restart(other, restart).pipe(Effect.flip)).toMatchObject({
        reason: "not_found",
      });
      expect(f.credentialRequests).toHaveLength(1);
      yield* TestClock.adjust("10 seconds");
      expect(yield* f.service.restart(owner, restart)).toMatchObject({
        sessionId: answer.sessionId,
        clientNonce: input.clientNonce,
        hostFingerprint: input.hostFingerprint,
        expiresAt: 40_000,
      });
      expect(f.commands.find((command) => command.type === "restart")).toMatchObject({
        ...restart,
        clientNonce: input.clientNonce,
        hostFingerprint: input.hostFingerprint,
      });
      expect(f.credentialRequests).toHaveLength(2);
      yield* f.revoke;
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
      expect(yield* f.service.restart(owner, restart).pipe(Effect.flip)).toMatchObject({
        reason: "not_found",
      });
    }).pipe(Effect.scoped),
  );
  it.effect("does not issue relay credentials while desktop access is disabled or revoked", () =>
    Effect.gen(function* () {
      const disabled = yield* setup({ disabled: true });
      expect((yield* disabled.service.status(owner)).remoteEnabled).toBe(false);
      expect(yield* disabled.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "disabled",
      });
      expect(disabled.credentialRequests).toHaveLength(0);
      const denied = yield* setup({ deniedPermissions: true });
      expect((yield* denied.service.status(owner)).permissions?.screenRecording).toBe(false);
      const listed = yield* denied.service.status(owner, { includePicture: true });
      expect(listed.permissions?.screenRecording).toBe(false);
      expect(yield* denied.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "disabled",
      });
      expect(denied.credentialRequests).toHaveLength(0);
      const revoked = yield* setup();
      yield* revoked.revoke;
      expect(yield* revoked.service.status(owner).pipe(Effect.flip)).toMatchObject({
        reason: "revoked",
      });
      expect(yield* revoked.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "revoked",
      });
      expect(revoked.credentialRequests).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
  it.effect("never renews a relayed session beyond its issued TURN credential deadline", () =>
    Effect.gen(function* () {
      const nearExpiry = yield* setup({ relay: true, connectivityExpiresAt: 25_000 });
      expect((yield* nearExpiry.service.start(owner, input)).expiresAt).toBe(15_000);
      const f = yield* setup({ relay: true, connectivityExpiresAt: 70_000 });
      const answer = yield* f.service.start(owner, input);
      yield* TestClock.adjust("20 seconds");
      yield* f.service.renew(owner, { sessionId: answer.sessionId });
      yield* TestClock.adjust("20 seconds");
      expect((yield* f.service.renew(owner, { sessionId: answer.sessionId })).expiresAt).toBe(
        60_000,
      );
      yield* TestClock.adjust("20 seconds");
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("binds native admission to the owner, host pin, client nonce and server deadline", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      expect(answer).toMatchObject({
        clientNonce: input.clientNonce,
        hostFingerprint: input.hostFingerprint,
        answer: "v=0\r\n",
        expiresAt: 30_000,
      });
      expect(answer.sessionId).not.toBe(input.clientNonce);
      expect(f.commands.find((command) => command.type === "start")).toMatchObject({
        type: "start",
        sessionId: answer.sessionId,
        expiresAt: 30_000,
      });
      yield* f.service.stop(owner, { sessionId: answer.sessionId });
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("prevents another T3 session from renewing or closing the native session", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      for (const method of [f.service.renew, f.service.stop]) {
        expect(
          yield* method(other, { sessionId: answer.sessionId }).pipe(Effect.flip),
        ).toMatchObject({ reason: "not_found" });
      }
      expect(f.commands.filter((c) => c.type === "renew" || c.type === "stop")).toEqual([]);
    }).pipe(Effect.scoped),
  );
  it.effect("closes an idle native peer when the T3 device is revoked", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      yield* f.revoke;
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
      expect(
        yield* f.service.renew(owner, { sessionId: answer.sessionId }).pipe(Effect.flip),
      ).toMatchObject({ reason: "not_found" });
      expect(yield* f.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "revoked",
      });
    }).pipe(Effect.scoped),
  );
  it.effect("expires an otherwise healthy peer when signaling stops renewing its lease", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      yield* TestClock.adjust("30 seconds");
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("renews the native lease and cancels the previous expiry deadline", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      yield* TestClock.adjust("10 seconds");
      expect(yield* f.service.renew(owner, { sessionId: answer.sessionId })).toEqual({
        sessionId: answer.sessionId,
        expiresAt: 40_000,
      });
      yield* TestClock.adjust("20 seconds");
      expect(f.commands.some((command) => command.type === "stop")).toBe(false);
      yield* TestClock.adjust("10 seconds");
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("rejects a native reply with a different host identity and releases its peer", () =>
    Effect.gen(function* () {
      const f = yield* setup({ wrongAnswer: true });
      expect(yield* f.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "identity_mismatch",
      });
      expect(yield* Queue.take(f.stopped)).toBe((yield* Deferred.await(f.started)).sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("rechecks persisted authorization after the native handshake", () =>
    Effect.gen(function* () {
      const f = yield* setup({ refuseAfterStart: true });
      expect(yield* f.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "revoked",
      });
      expect(yield* Queue.take(f.stopped)).toBe((yield* Deferred.await(f.started)).sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("cancels admission on revocation and ignores a late answer", () =>
    Effect.gen(function* () {
      const f = yield* setup({ holdStart: true });
      const pending = yield* f.service.start(owner, input).pipe(Effect.forkChild);
      const command = yield* Deferred.await(f.started);
      yield* f.revoke;
      expect(yield* Queue.take(f.stopped)).toBe(command.sessionId);
      expect(yield* Fiber.join(pending).pipe(Effect.flip)).toMatchObject({ reason: "revoked" });
      yield* Deferred.succeed(f.answer, { ...command, type: "answer", answer: "v=0\r\n" });
      expect(
        yield* f.service.renew(owner, { sessionId: command.sessionId }).pipe(Effect.flip),
      ).toMatchObject({ reason: "not_found" });
    }).pipe(Effect.scoped),
  );
  it.effect("releases native admission when the initiating RPC is interrupted", () =>
    Effect.gen(function* () {
      const f = yield* setup({ holdStart: true });
      const pending = yield* f.service.start(owner, input).pipe(Effect.forkChild);
      const command = yield* Deferred.await(f.started);
      yield* Fiber.interrupt(pending);
      expect(yield* Queue.take(f.stopped)).toBe(command.sessionId);
    }).pipe(Effect.scoped),
  );
  it.effect("bounds concurrent sessions and rejects a reused active client nonce", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      yield* f.service.start(owner, input);
      expect(yield* f.service.start(owner, input).pipe(Effect.flip)).toMatchObject({
        reason: "limit",
      });
      yield* f.service.start(owner, {
        ...input,
        clientNonce: "10000000-0000-4000-8000-000000000002",
      });
      expect(
        yield* f.service
          .start(owner, { ...input, clientNonce: "10000000-0000-4000-8000-000000000003" })
          .pipe(Effect.flip),
      ).toMatchObject({ reason: "limit" });
    }).pipe(Effect.scoped),
  );
  it.effect("releases a session when the native helper reports it closed", () =>
    Effect.gen(function* () {
      const f = yield* setup();
      const answer = yield* f.service.start(owner, input);
      yield* PubSub.publish(f.events, { type: "closed", sessionId: answer.sessionId });
      expect(yield* Queue.take(f.stopped)).toBe(answer.sessionId);
      expect(
        yield* f.service.renew(owner, { sessionId: answer.sessionId }).pipe(Effect.flip),
      ).toMatchObject({ reason: "not_found" });
    }).pipe(Effect.scoped),
  );
});
