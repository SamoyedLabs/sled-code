import Foundation
import LiveKitWebRTC

/// Finds out what the link can carry, and how much still waits in it.
///
/// WebRTC takes any unevenness for a full link and then allows a little less than was sent last. A desktop often
/// sends almost nothing, and after that the next picture would crawl. So the viewer also tells how much later than
/// usual a picture arrived. A queue has built up then, and pictures wait until it is gone.
public final class DesktopLink: NSObject, LKRTCDataChannelDelegate, @unchecked Sendable {
    /// The smallest value of the last five to ten seconds.
    private struct Smallest {
        private var values = (now: Double.infinity, before: Double.infinity), since: TimeInterval = 0
        mutating func add(_ value: Double) -> Double {
            let now = ProcessInfo.processInfo.systemUptime
            if now - since > 5 { (values, since) = ((value, values.now), now) }
            values.now = min(values.now, value)
            return min(values.now, values.before)
        }
    }

    private static let pace = 0.25
    private let connection: LKRTCPeerConnection
    private let reports: LKRTCDataChannel?
    private let sound: LKRTCRtpSender?
    private let video: DesktopVideoSource
    private let most: Int
    private let queue = DispatchQueue(label: "sled.stream.link", qos: .userInitiated)
    private let timer: DispatchSourceTimer
    /// In bits per second.
    private var allowed = 0.0, before = 0.0, soundRate = 1.0
    /// How much of that is left for pictures. Packets that repair lost ones can take half.
    private var left = 1.0
    private var received = 0.0
    private var roundTrip = Smallest()
    /// The latest picture since the last look.
    private var late: TimeInterval = 0
    /// Whether packets had to go out again. Pictures then take longer than the link needs.
    private var resent = false

    public init(_ connection: LKRTCPeerConnection, reports: LKRTCDataChannel?, sound: LKRTCRtpSender?, for video: DesktopVideoSource) {
        self.connection = connection
        self.reports = reports
        self.sound = sound
        self.video = video
        most = video.quality.bitrate + 512_000
        timer = DispatchSource.makeTimerSource(queue: queue)
        super.init()
        // The first picture must not flood a slow link, and those also take long to answer. WebRTC then finds
        // out within a few round trips what the link can really do.
        allowed = min(Double(min(video.quality.bitrate, 6_000_000)), max(300_000, 250_000 / video.roundTrip))
        allow(allowed)
        share()
        reports?.delegate = self
        timer.setEventHandler { [weak self] in self?.measure() }
        timer.schedule(deadline: .now() + Self.pace, repeating: Self.pace, leeway: .milliseconds(20))
        timer.resume()
    }

    public func stop() {
        timer.cancel()
        reports?.delegate = nil
    }

    private func allow(_ rate: Double) {
        _ = connection.setBweMinBitrateBps(nil, currentBitrateBps: NSNumber(value: Int(rate)), maxBitrateBps: NSNumber(value: most))
    }
    private func share() {
        // A tenth stays free, so that a queue in the network can empty.
        video.steady = allowed * left / 8 * 0.9
        // On a slow link the picture matters more than good sound.
        let rate = min(128_000, max(24_000, allowed / 8))
        guard let sound, abs(rate / soundRate - 1) > 0.2 else { return }
        soundRate = rate
        let parameters = sound.parameters
        for encoding in parameters.encodings { encoding.maxBitrateBps = NSNumber(value: Int(rate)) }
        sound.parameters = parameters
    }

    public func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {}
    /// "230 12": a picture came 230 ms later than usual, 12 ms before this message left.
    public func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        guard buffer.data.count < 32 else { return }
        let parts = String(decoding: buffer.data, as: UTF8.self).split(separator: " ").compactMap { Double($0) }
        guard parts.count == 2, parts.allSatisfy({ (0...10_000).contains($0) }) else { return }
        queue.async { [self] in
            late = max(late, parts[0] / 1000)
            // Networks are never quite even.
            if let speed = video.arrived(late: max(0, parts[0] / 1000 - 0.02), left: parts[0] / 1000 + parts[1] / 1000 + video.roundTrip),
               !resent, speed * 9 < allowed * left {
                allowed = speed * 9 / left
                allow(allowed)
                share()
            }
        }
    }

    private func measure() {
        connection.statistics { [weak self] report in
            let path = report.statistics.values.first { $0.type == "transport" }?.values["selectedCandidatePairId"] as? String
            guard let self, let pair = path.flatMap({ report.statistics[$0] })?.values,
                  let rate = pair["availableOutgoingBitrate"] as? Double, let received = pair["bytesReceived"] as? Double else { return }
            let roundTrip = pair["currentRoundTripTime"] as? Double ?? 0
            let resent = report.statistics.values.contains { $0.type == "outbound-rtp" && $0.values["nackCount"] as? Double ?? 0 > 0 }
            queue.async {
                self.resent = resent
                if roundTrip > 0 { self.video.roundTrip = self.roundTrip.add(roundTrip) }
                self.follow(rate, received: received)
            }
        }
    }

    private func follow(_ rate: Double, received: Double) {
        let silent = received == self.received, sudden = abs(rate - before) > before * 0.2
        (before, self.received) = (rate, received)
        defer { share() }
        if !sudden, video.rate > 0 { left = min(1, max(0.3, video.rate * 8 / 0.9 / rate)) }
        guard video.heard else {
            allowed = rate
            return
        }
        allowed = max(allowed, rate)
        // While too much is underway, WebRTC allows less and less, and soon as much as before. That is no slower link.
        guard !silent, !sudden else { return }
        // A slower link shows as a queue. Without one, WebRTC is most likely wrong.
        let limit = allowed * (late > 0.05 ? 0.8 : 0.97)
        late = 0
        allowed = max(rate, limit)
        guard rate < limit * 0.95 else { return }
        allow(limit)
    }
}
