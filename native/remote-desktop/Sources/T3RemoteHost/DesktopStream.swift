import ApplicationServices
import CryptoKit
import Foundation
import IOKit.pwr_mgt
import LiveKitWebRTC
import ScreenCaptureKit
import SillHostCore
import SledStream
import StreamProtocol

struct DesktopStreamIdentity {
    let certificate: LKRTCCertificate
    let fingerprint: String

    init?() {
        guard let certificate = LKRTCCertificate.generate(withParams: ["name": "ECDSA"]) else { return nil }
        let pem = certificate.certificate.components(separatedBy: .newlines)
            .filter { !$0.hasPrefix("-----") }.joined()
        guard let der = Data(base64Encoded: pem), !der.isEmpty else { return nil }
        self.certificate = certificate
        fingerprint = Base64URL.encode(Data(SHA256.hash(data: der)))
    }
}

private struct WindowResize: Decodable {
    struct Size: Decodable { let width, height: Double }
    let resize: Size
}

private struct TrackpadSwipe: Decodable { let gesture: String }

// The native lease also expires if the parent process loses its connection to Sled.
@MainActor
final class DesktopStream: NSObject, SCStreamDelegate, LKRTCDataChannelDelegate {
    private let clipboard = DesktopClipboard()
    func setClipboardEnabled(_ enabled: Bool) {
        settings.shareClipboard = enabled
        if started { clipboard.setEnabled(enabled) }
    }
    private let input = InputInjector()
    private var channel: LKRTCDataChannel?
    private var sender: LKRTCRtpSender?, sound: LKRTCRtpSender?
    private let quality: DesktopQuality
    private let wantsFiles: Bool
    private var files: DesktopFiles?
    var filesEnabled: Bool { didSet { files?.setEnabled(filesEnabled) } }
    private let selection: String?
    private let displayKey: String?
    private let wantsDetails: Bool
    private var details: DesktopDetails?
    private let workspace = StreamWorkspace()
    private var windowTask: Task<Void, Never>?
    private var windowSelected: Bool { selection?.hasPrefix("window:") == true && !synthetic }
    private var displayID: CGDirectDisplayID?
    private let peer: NativePeer
    private let audio: DesktopAudio?
    private let audioTrack: LKRTCAudioTrack?
    var sharesAudio: Bool { audioTrack != nil }
    private let video: DesktopVideoSource
    private var link: DesktopLink?
    private var reports: LKRTCDataChannel?
    private let codecs: [LKRTCRtpCodecCapability]
    private let viewer: DesktopViewport?
    private var settings: HostConfig
    private let clientFingerprint: String
    private let failed: () -> Void
    private let pattern = SyntheticCapture()
    private var stream: SCStream?
    private var deadline: DispatchWorkItem?
    private var expiry: Date?
    private var started = false
    private var awake: (any NSObjectProtocol)?
    private var closed = false

    init(factory: LKRTCPeerConnectionFactory, audio: DesktopAudio?, identity: DesktopStreamIdentity, client: Data,
         viewer: DesktopViewport?, selection: String?, displayKey: String?, details: Bool, quality: DesktopQuality,
         files: Bool, filesEnabled: Bool, settings: HostConfig,
         servers: [LKRTCIceServer], relayOnly: Bool, failed: @escaping () -> Void) {
        self.selection = selection
        self.displayKey = displayKey
        wantsDetails = details && quality.details
        self.quality = quality
        wantsFiles = files
        self.filesEnabled = filesEnabled
        self.viewer = viewer
        self.settings = settings
        clientFingerprint = "a=fingerprint:sha-256 " + client.map { String(format: "%02x", $0) }.joined(separator: ":")
        peer = NativePeer(factory: factory, queue: .main, servers: servers, relayOnly: relayOnly,
                          certificate: identity.certificate)
        let urls = servers.flatMap(\.urlStrings)
        peer.neededCandidate = urls.contains { $0.hasPrefix("turn") } ? "relay" : urls.isEmpty ? nil : "srflx"
        self.audio = audio
        if let audio, audio.isInitialized {
            let options = ["googEchoCancellation": "false", "googNoiseSuppression": "false",
                           "googAutoGainControl": "false", "googHighpassFilter": "false"]
            let source = factory.audioSource(with: LKRTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: options))
            audioTrack = factory.audioTrack(with: source, trackId: "desktop-audio")
        } else { audioTrack = nil }
        video = DesktopVideoSource(factory: factory, quality: quality)
        codecs = factory.rtpSenderCapabilities(forKind: kLKRTCMediaStreamTrackKindVideo).codecs
        self.failed = failed
        super.init()
        input.dryRun = synthetic
        peer.onConnectionLost = { [weak self] in self?.input.releaseAll() }
        peer.onFailure = { _ in failed() }
        peer.onConnected = { [weak self] in
            Task { @MainActor in await self?.capture() }
        }
    }

    func renew(until end: Date) -> Bool {
        let now = Date()
        let remaining = end.timeIntervalSince(now)
        guard !closed, expiry.map({ $0 > now }) ?? true, remaining > 0, remaining <= 31,
              synthetic || (CGPreflightScreenCaptureAccess() && AXIsProcessTrusted()) else { return false }
        expiry = end
        deadline?.cancel()
        let item = DispatchWorkItem(block: failed)
        deadline = item
        DispatchQueue.main.asyncAfter(deadline: .now() + remaining, execute: item)
        return true
    }

    func answer(_ offer: String, restart: (servers: [LKRTCIceServer], relayOnly: Bool)? = nil,
                ready: @escaping (String) -> Void) {
        guard !closed, let connection = peer.connection else { failed(); return }
        let fingerprints = offer.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
            .filter { $0.hasPrefix("a=fingerprint:") }
        guard !fingerprints.isEmpty, fingerprints.allSatisfy({ $0 == clientFingerprint }) else {
            failed(); return
        }
        if let restart {
            guard peer.configure(servers: restart.servers, relayOnly: restart.relayOnly) else { failed(); return }
        } else {
            let config = LKRTCDataChannelConfiguration()
            config.isNegotiated = true
            config.channelId = 0
            config.isOrdered = true
            guard let videoSender = connection.add(video.track, streamIds: ["desktop"]),
                  let inputChannel = connection.dataChannel(forLabel: "sled-input-v1", configuration: config) else {
                failed(); return
            }
            if let audioTrack {
                sound = connection.add(audioTrack, streamIds: ["desktop"])
                guard sound != nil else { failed(); return }
            }
            if let transceiver = connection.transceivers.first(where: { $0.sender.senderId == videoSender.senderId }) {
                transceiver.setDirection(.sendOnly, error: nil)
                // Viewers often list the weakest H.264 profile first. This order puts the best first.
                try? transceiver.setCodecPreferences(codecs, error: ())
            }
            sender = videoSender
            channel = inputChannel
            inputChannel.delegate = self
            if wantsDetails {
                config.channelId = 2
                if let pipe = connection.dataChannel(forLabel: "sled-detail-v1", configuration: config) {
                    let pass = DesktopDetails(pipe, sharing: video)
                    details = pass
                    video.onPixels = { [weak pass] in pass?.submit($0) }
                }
            }
            if wantsFiles {
                config.channelId = 4
                files = connection.dataChannel(forLabel: "sled-files-v1", configuration: config).map(DesktopFiles.init)
            }
            config.channelId = 6
            config.isOrdered = false
            config.maxRetransmits = 0
            reports = connection.dataChannel(forLabel: "sled-delay-v1", configuration: config)
        }
        // The encoder leaves the matrix out of the bitstream, so tell the iOS viewer here.
        peer.answer(to: LKRTCSessionDescription(type: .offer, sdp: offer)) { ready($0.sdp + "a=x-sled-matrix:bt709\r\n") }
    }

    // A sleeping display, screen saver or idle lock ends capture, and watching sends no input.
    private func wakeDisplay() async {
        awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled],
                                                      reason: "Sled Stream is showing this Mac")
        var assertion = IOPMAssertionID(kIOPMNullAssertionID)
        IOPMAssertionDeclareUserActivity("Sled Stream connected" as CFString, kIOPMUserActiveLocal, &assertion)
        for _ in 0..<30 where !closed && CGDisplayIsAsleep(CGMainDisplayID()) != 0 {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    private func capture() async {
        guard !started, !closed else { return }
        started = true
        if let roundTrip = await peer.roundTrip() { video.roundTrip = roundTrip }
        guard !closed else { return }
        if let sender { quality.apply(to: sender) }
        link = peer.connection.map { DesktopLink($0, reports: reports, sound: sound, for: video) }
        files?.setEnabled(filesEnabled)
        clipboard.setEnabled(settings.shareClipboard)
        if synthetic {
            if let selection, !DesktopSource.fixtures.contains(where: { $0["id"] == selection }) { failed(); return }
            displayID = CGMainDisplayID()
            video.fps = 30
            pattern.onFrame = video.submit
            pattern.start(width: 1280, height: 720, fps: 30)
            return
        }
        await wakeDisplay()
        guard !closed else { return }
        do {
            var target = CGMainDisplayID()
            if selection == nil || selection == "virtual", settings.virtualDisplay, StreamWorkspace.supported,
               let viewer, let serial = displayKey.flatMap({ UInt32($0.prefix(8), radix: 16) }) {
                let size = viewer.virtualDisplay
                guard let id = try await workspace.create(width: size.width, height: size.height, scale: size.scale,
                                                         refresh: min(quality.fps, settings.maxFPS, viewer.refreshHz),
                                                         serial: max(1, serial)),
                      !closed else { failed(); return }
                target = id
            } else if selection == "virtual" { failed(); return }
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            guard !closed else { return }
            let filter: SCContentFilter
            if windowSelected, let selection {
                guard let window = content.windows.first(where: { DesktopSource.identifier($0) == selection }) else {
                    failed(); return
                }
                workspace.select(window)
                filter = SCContentFilter(desktopIndependentWindow: window)
            } else {
                if let selection, selection != "virtual" {
                    guard selection.hasPrefix("monitor:"), let id = UInt32(selection.dropFirst(8)) else { failed(); return }
                    target = id
                }
                guard let display = content.displays.first(where: { $0.displayID == target }) else { failed(); return }
                filter = SCContentFilter(display: display, excludingWindows: [])
            }
            guard let size = DesktopViewport.capture(points: filter.contentRect.size, pixelScale: CGFloat(filter.pointPixelScale),
                                                      viewer: viewer, scaleLimit: settings.captureScale, fpsLimit: settings.maxFPS, quality: quality)
            else { failed(); return }
            video.fps = size.fps
            let config = SCStreamConfiguration()
            config.ignoreShadowsSingleWindow = windowSelected
            config.width = size.width
            config.height = size.height
            config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
            config.colorSpaceName = CGColorSpace.sRGB
            config.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
            // At its own rate a display's frames come slightly early now and then, and a limit equal to
            // that rate would drop those.
            let rate = windowSelected ? 0 : CGDisplayCopyDisplayMode(target)?.refreshRate ?? 0
            config.minimumFrameInterval = rate > 0 && rate <= Double(size.fps) + 1
                ? .zero : CMTime(value: 1, timescale: CMTimeScale(size.fps))
            config.queueDepth = 7
            config.showsCursor = true
            if sharesAudio {
                config.capturesAudio = true
                config.excludesCurrentProcessAudio = true
                config.sampleRate = 48000
                config.channelCount = 2
            }
            let capture = SCStream(filter: filter, configuration: config, delegate: self)
            try capture.addStreamOutput(video, type: .screen,
                                        sampleHandlerQueue: DispatchQueue(label: "sled.stream.capture", qos: .userInteractive))
            if sharesAudio, let audio {
                try capture.addStreamOutput(audio, type: .audio,
                    sampleHandlerQueue: DispatchQueue(label: "sled.stream.audio", qos: .userInteractive))
            }
            displayID = target
            stream = capture
            try await capture.startCapture()
            if closed { try? await capture.stopCapture(); return }
            if windowSelected {
                windowTask = Task { [weak self] in
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .milliseconds(250))
                        guard let self, !closed else { return }
                        guard let bounds = workspace.bounds,
                              let next = DesktopViewport.capture(points: bounds.size, pixelScale: CGFloat(filter.pointPixelScale),
                                                                 viewer: viewer, scaleLimit: settings.captureScale, fpsLimit: settings.maxFPS, quality: quality)
                        else { failed(); return }
                        if !workspace.focused { input.releaseAll() }
                        if next.width != config.width || next.height != config.height {
                            config.width = next.width
                            config.height = next.height
                            do { try await capture.updateConfiguration(config) } catch { failed(); return }
                        }
                    }
                }
            }
        } catch {
            if !closed { failed() }
        }
    }

    nonisolated func stream(_ stream: SCStream, didStopWithError error: Error) {
        Task { @MainActor [weak self] in
            guard let self, !closed else { return }
            failed()
        }
    }

    nonisolated func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        guard dataChannel.readyState == .closed else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, !closed else { return }
            failed()
        }
    }

    nonisolated func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        guard !buffer.isBinary, buffer.data.count <= 8210 else { return }
        let isClipboard = buffer.data.starts(with: "clip:".utf8)
        guard isClipboard || buffer.data.count <= 512 else { return }
        let bytes = buffer.data
        DispatchQueue.main.async { [weak self] in
            guard let self, !closed, let expiry, Date() < expiry, let displayID else { return }
            if isClipboard {
                guard let channel, channel.readyState == .open, channel.bufferedAmount < 65536,
                      let reply = clipboard.reply(to: bytes) else { return }
                _ = channel.sendData(LKRTCDataBuffer(data: reply, isBinary: false))
                return
            }
            if bytes == Data("release".utf8) {
                input.releaseAll()
                return
            }
            if let size = try? JSONDecoder().decode(WindowResize.self, from: bytes).resize {
                guard windowSelected, (200...7680).contains(size.width), (200...7680).contains(size.height) else { return }
                workspace.resize(to: CGSize(width: size.width, height: size.height))
                return
            }
            if let swipe = try? JSONDecoder().decode(TrackpadSwipe.self, from: bytes) {
                if !windowSelected { input.gesture(swipe.gesture) }
                return
            }
            guard let event = try? JSONDecoder().decode(InputEvent.self, from: bytes) else { return }
            switch event {
            case let .pointer(_, x, y):
                guard (0...1).contains(x), (0...1).contains(y) else { return }
            case let .scroll(x, y, dx, dy):
                guard (0...1).contains(x), (0...1).contains(y), abs(dx) <= 1, abs(dy) <= 1 else { return }
            case let .key(_, _, modifiers):
                guard modifiers & ~UInt64(0x1f0000) == 0 else { return }
            case let .text(text):
                guard (1...16).contains(text.utf16.count), text.unicodeScalars.allSatisfy({
                    (8...10).contains($0.value) || ($0.value >= 32 && !(127...159).contains($0.value))
                }) else { return }
            case let .scrollGesture(_, x, y):
                guard (0...1).contains(x), (0...1).contains(y) else { return }
            }
            var bounds = CGDisplayBounds(displayID)
            if windowSelected {
                guard workspace.focused, let frame = workspace.bounds else { input.releaseAll(); return }
                bounds = frame
            }
            input.apply(event, in: bounds, from: ObjectIdentifier(self))
            if synthetic { eventReceipt() }
        }
    }

    private func eventReceipt() {
        event(["type":"synthetic-input"])
    }

    func close() {
        guard !closed else { return }
        closed = true
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        awake = nil
        details?.close()
        details = nil
        files?.close()
        files = nil
        windowTask?.cancel()
        workspace.close()
        deadline?.cancel()
        channel?.delegate = nil
        channel?.close()
        channel = nil
        input.releaseAll()
        audioTrack?.isEnabled = false
        _ = audio?.stopRecording()
        video.stop()
        link?.stop()
        peer.close()
        let capture = stream
        stream = nil
        Task { [pattern] in
            await pattern.stop()
            try? await capture?.stopCapture()
        }
    }
}
