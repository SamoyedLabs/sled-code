import LiveKitWebRTC

public enum DesktopQuality: String, Decodable {
    case sharp, smooth, saver

    public var fps: Int {
        switch self { case .sharp, .smooth: 120; case .saver: 30 }
    }
    public var bitrate: Int {
        switch self { case .sharp: 40_000_000; case .smooth: 60_000_000; case .saver: 2_500_000 }
    }
    public var longestSide: CGFloat { self == .saver ? 1600 : 3840 }
    public var details: Bool { self != .saver }

    /// Up to `full`, pictures get blurrier rather than fewer. At `slow` one may take a tenth of a second.
    var blur: (full: Int, slow: Int) {
        switch self { case .sharp: (28, 36); case .smooth: (34, 44); case .saver: (32, 40) }
    }

    public func apply(to sender: LKRTCRtpSender) {
        // Left unset, WebRTC holds a screen share to a few megabits per second.
        let parameters = sender.parameters
        for encoding in parameters.encodings {
            encoding.maxBitrateBps = NSNumber(value: bitrate)
            // Capture keeps to the rate. WebRTC would drop every picture that comes sooner than this after another.
            encoding.maxFramerate = 1000
        }
        parameters.degradationPreference = NSNumber(value: LKRTCDegradationPreference.maintainResolution.rawValue)
        sender.parameters = parameters
    }
}
