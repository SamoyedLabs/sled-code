import CoreMedia
import LiveKitWebRTC
import VideoToolbox

/// A captured picture that knows which session it belongs to: WebRTC creates encoders without saying so.
final class DesktopPicture: LKRTCCVPixelBuffer {
    let source: DesktopVideoSource
    /// Whether it has to make sense without the ones before.
    let whole: Bool

    init(_ pixels: CVPixelBuffer, from source: DesktopVideoSource, whole: Bool) {
        self.source = source
        self.whole = whole
        let width = Int32(CVPixelBufferGetWidth(pixels)), height = Int32(CVPixelBufferGetHeight(pixels))
        super.init(pixelBuffer: pixels, adaptedWidth: width, adaptedHeight: height,
                   cropWidth: width, cropHeight: height, cropX: 0, cropY: 0)
    }
}

public final class DesktopEncoders: NSObject, LKRTCVideoEncoderFactory {
    /// Call this before anything else of WebRTC.
    public static func prepare() {
        LKRTCInitFieldTrialDictionary([
            // Repairs lost packets without asking again, which takes most of a second over a satellite.
            kLKRTCFieldTrialFlexFec03Key: kLKRTCFieldTrialEnabledValue,
            kLKRTCFieldTrialFlexFec03AdvertisedKey: kLKRTCFieldTrialEnabledValue,
            // DesktopVideoSource decides which pictures to leave out.
            "WebRTC-FrameDropper": "Disabled",
            // A desktop sends little most of the time, which WebRTC takes for a link that carries little. So it always
            // counts as idle here, and WebRTC tries every two seconds whether more fits, until little is missing. With
            // fewer packets or larger steps, a network that delivers unevenly would seem to carry far too much.
            "WebRTC-AlrDetectorParameters": "bw_usage:2.0,start:0.05,stop:-10.0",
            // The first try plans for 300 kbit/s, before anybody knows the round trip, and carries the first picture: p1
            // makes it 3 Mbit/s. WebRTC's two slower ones held that picture up, and a faster one floods slow links.
            "WebRTC-Bwe-ProbingConfiguration":
                "p1:10,p2:0,alr_interval:2s,alr_scale:1.6,min_probe_packets_sent:14,skip_if_est_larger_than_fraction_of_max:0.8",
            "WebRTC-BweRapidRecoveryExperiment": "Enabled",
            // Bad radio loses packets at any speed, so less than a fifth lost is no reason to slow down.
            "WebRTC-Bwe-LossBasedBweV2": "Enabled:false",
            "WebRTC-BweLossExperiment": "Enabled-0.1,0.2,0",
            // Tells DesktopVideoSource within a quarter of a second when nothing gets through.
            "WebRTC-CongestionWindow": "QueueSize:250,MinBitrate:30000,DropFrame:false",
            // Viewers show each picture at once. Otherwise they wait up to 200 ms to even out the network.
            "WebRTC-ForceSendPlayoutDelay": "min_ms:0,max_ms:0",
        ])
    }

    private let library = LKRTCVideoEncoderFactoryH264()

    public func supportedCodecs() -> [LKRTCVideoCodecInfo] {
        // The best first. Older viewers know only the last.
        ["640034", "640c34", "4d0034", "42e034"].map {
            LKRTCVideoCodecInfo(name: kLKRTCVideoCodecH264Name, parameters: [
                "profile-level-id": $0, "level-asymmetry-allowed": "1", "packetization-mode": "1",
            ])
        }
    }

    public func createEncoder(_ info: LKRTCVideoCodecInfo) -> (any LKRTCVideoEncoder)? {
        DesktopEncoder.supported ? DesktopEncoder(profile: info.parameters["profile-level-id"] ?? "") : library.createEncoder(info)
    }
}

/// WebRTC's own encoder leaves the rate to the hardware, which throws most pictures away when the link is slow.
/// This one encodes every picture it gets, as sharp as the link allows. DesktopVideoSource gives it no more
/// pictures than the link can carry.
final class DesktopEncoder: NSObject, LKRTCVideoEncoder, @unchecked Sendable {
    private let lock = NSLock()
    private let profile: CFString
    private var session: VTCompressionSession?
    private var callback: RTCVideoEncoderCallback?
    private var width = 0, height = 0
    private var bytesPerSecond = 0.0
    private var blur = DesktopBlur()
    private weak var source: DesktopVideoSource?
    private var previous: CVPixelBuffer?
    private var keyUntil: TimeInterval = 0

    /// Intel Macs cannot choose the blur of each picture.
    static let supported: Bool = {
        guard let session = make(width: 640, height: 480, profile: kVTProfileLevel_H264_High_AutoLevel) else { return false }
        defer { VTCompressionSessionInvalidate(session) }
        var value: CFTypeRef?
        let status = withUnsafeMutablePointer(to: &value) {
            VTSessionCopyProperty(session, key: kVTCompressionPropertyKey_SupportsBaseFrameQP, allocator: nil, valueOut: $0)
        }
        return status == noErr && value as? Bool == true
    }()

    private static func make(width: Int, height: Int, profile: CFString) -> VTCompressionSession? {
        var session: VTCompressionSession?
        let mode = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
        guard VTCompressionSessionCreate(allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264,
                                         encoderSpecification: mode, imageBufferAttributes: nil, compressedDataAllocator: nil,
                                         outputCallback: nil, refcon: nil, compressionSessionOut: &session) == noErr, let session else { return nil }
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ProfileLevel, value: profile)
        return session
    }

    init(profile: String) {
        self.profile = switch profile.lowercased().prefix(4) {
        case "640c": kVTProfileLevel_H264_ConstrainedHigh_AutoLevel
        case let id where id.hasPrefix("64"): kVTProfileLevel_H264_High_AutoLevel
        case let id where id.hasPrefix("4d"): kVTProfileLevel_H264_Main_AutoLevel
        default: kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel
        }
    }

    func startEncode(with settings: LKRTCVideoEncoderSettings, numberOfCores: Int32) -> Int {
        stop()
        return lock.withLock {
            width = Int(settings.width)
            height = Int(settings.height)
            bytesPerSecond = Double(settings.startBitrate) * 112
            blur = DesktopBlur()
            previous = nil
            keyUntil = 0
            session = Self.make(width: width, height: height, profile: profile)
            return session == nil ? -1 : 0
        }
    }

    func setCallback(_ callback: RTCVideoEncoderCallback?) { lock.withLock { self.callback = callback } }
    func setBitrate(_ kilobits: UInt32, framerate: UInt32) -> Int32 {
        // A tenth stays free, so that a queue in the network can empty.
        let (rate, source) = lock.withLock {
            bytesPerSecond = Double(kilobits) * 112
            return (bytesPerSecond, source)
        }
        source?.allow(bytesPerSecond: rate)
        return 0
    }
    func release() -> Int {
        lock.withLock {
            callback = nil
            previous = nil
        }
        stop()
        return 0
    }
    // Apple may finish a picture while this waits, so not under the lock.
    private func stop() {
        let old = lock.withLock {
            defer { session = nil }
            return session
        }
        if let old { VTCompressionSessionInvalidate(old) }
    }

    func implementationName() -> String { "VideoToolbox" }
    func scalingSettings() -> LKRTCVideoEncoderQpThresholds? { nil }
    var resolutionAlignment: Int { 1 }
    var applyAlignmentToAllSimulcastLayers: Bool { false }
    var supportsNativeHandle: Bool { true }

    private struct Plan {
        let session: VTCompressionSession
        let key: Bool, qp: Int, bytesPerSecond: Double, now: TimeInterval
    }

    func encode(_ frame: LKRTCVideoFrame, codecSpecificInfo: (any LKRTCCodecSpecificInfo)?, frameTypes: [NSNumber]) -> Int {
        guard let picture = frame.buffer as? DesktopPicture else { return 1 }
        let (rate, first) = lock.withLock {
            defer { source = picture.source }
            return (bytesPerSecond, source !== picture.source)
        }
        if first { picture.source.allow(bytesPerSecond: rate) }
        guard let plan = plan(picture, key: frameTypes.contains { $0.uintValue == LKRTCFrameType.videoFrameKey.rawValue }) else { return 1 }
        let options = [kVTEncodeFrameOptionKey_BaseFrameQP: plan.qp, kVTEncodeFrameOptionKey_ForceKeyFrame: plan.key] as CFDictionary
        let image = LKRTCEncodedImage()
        image.encodedWidth = Int32(width)
        image.encodedHeight = Int32(height)
        image.timeStamp = UInt32(bitPattern: frame.timeStamp)
        image.captureTimeMs = frame.timeStampNs / 1_000_000
        image.frameType = plan.key ? .videoFrameKey : .videoFrameDelta
        image.contentType = .screenshare
        image.qp = NSNumber(value: plan.qp)
        let status = VTCompressionSessionEncodeFrame(plan.session, imageBuffer: picture.pixelBuffer,
                                                     presentationTimeStamp: CMTime(value: frame.timeStampNs, timescale: 1_000_000_000),
                                                     duration: .invalid, frameProperties: options, infoFlagsOut: nil) { [weak self] status, _, sample in
            self?.finish(plan, for: picture, as: image, status == noErr ? sample.flatMap(Self.stream) : nil)
        }
        return status == noErr ? 0 : -1
    }

    private func plan(_ picture: DesktopPicture, key asked: Bool) -> Plan? {
        lock.withLock {
            guard let session, callback != nil, bytesPerSecond > 0 else { return nil }
            let now = ProcessInfo.processInfo.systemUptime
            // On a slow link the viewer asks again before the last one can have arrived.
            let key = previous == nil || picture.whole || (asked && now > keyUntil)
            if key { keyUntil = .infinity }
            let source = picture.source
            (blur.full, blur.slow) = source.quality.blur
            blur.look(at: picture.pixelBuffer, since: key ? nil : previous)
            previous = picture.pixelBuffer
            let rate = max(bytesPerSecond, source.steady)
            let qp = blur.choose(bytesPerSecond: rate, fps: source.fps, roundTrip: source.roundTrip, now: now)
            return Plan(session: session, key: key, qp: qp, bytesPerSecond: rate, now: now)
        }
    }

    private func finish(_ plan: Plan, for picture: DesktopPicture, as image: LKRTCEncodedImage, _ data: Data?) {
        let now = ProcessInfo.processInfo.systemUptime
        let (callback, sharp) = lock.withLock {
            if let data {
                blur.encoded(bytes: data.count, qp: plan.qp, now: plan.now)
                if plan.key { keyUntil = now + Double(data.count) / plan.bytesPerSecond + 2 * picture.source.roundTrip + 0.1 }
            } else { previous = nil }
            return (self.callback, data != nil && blur.sharp)
        }
        picture.source.encoded(bytes: data?.count ?? 0, sharp: sharp, whole: plan.key)
        guard let data, let callback else { return }
        image.buffer = data
        let info = LKRTCCodecSpecificInfoH264()
        info.packetizationMode = .nonInterleaved
        _ = callback(image, info)
    }

    /// Apple writes the length before each part. WebRTC wants start codes, which take as much space.
    private static func stream(_ sample: CMSampleBuffer) -> Data? {
        guard let block = CMSampleBufferGetDataBuffer(sample) else { return nil }
        let start: [UInt8] = [0, 0, 0, 1]
        var data = Data()
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
        if attachments?.first?[kCMSampleAttachmentKey_NotSync] == nil, let format = CMSampleBufferGetFormatDescription(sample) {
            var count = 0
            CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: 0, parameterSetPointerOut: nil, parameterSetSizeOut: nil,
                                                               parameterSetCountOut: &count, nalUnitHeaderLengthOut: nil)
            for index in 0..<count {
                var set: UnsafePointer<UInt8>?, size = 0
                guard CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: index, parameterSetPointerOut: &set, parameterSetSizeOut: &size,
                                                                         parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil) == noErr, let set else { return nil }
                data.append(contentsOf: start)
                data.append(set, count: size)
            }
        }
        let head = data.count, length = CMBlockBufferGetDataLength(block)
        data.count += length
        return data.withUnsafeMutableBytes { bytes -> Bool in
            let base = bytes.baseAddress! + head
            guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: base) == noErr else { return false }
            var at = 0
            while at + 4 <= length {
                let size = Int(UInt32(bigEndian: (base + at).loadUnaligned(as: UInt32.self)))
                guard at + 4 + size <= length else { return false }
                (base + at).copyMemory(from: start, byteCount: 4)
                at += 4 + size
            }
            return at == length
        } ? data : nil
    }
}
