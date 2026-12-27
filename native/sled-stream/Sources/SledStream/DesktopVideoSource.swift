import CoreMedia
import ScreenCaptureKit
import LiveKitWebRTC

/// Hands WebRTC the newest picture once the link has carried the ones before it, so that pictures never queue.
public final class DesktopVideoSource: NSObject, SCStreamOutput, @unchecked Sendable {
    private let source: LKRTCVideoSource
    private let capturer: LKRTCVideoCapturer
    public var onPixels: ((CVPixelBuffer) -> Void)?
    public let track: LKRTCVideoTrack
    let quality: DesktopQuality
    /// Set before the first picture.
    public var fps = 60
    /// In seconds, as WebRTC measured it.
    public var roundTrip: Double {
        get { lock.withLock { trip } }
        set { lock.withLock { trip = newValue } }
    }
    /// What WebRTC allows for pictures at the moment, in bytes per second.
    var rate: Double { lock.withLock { allowed } }
    /// Whether the viewer has told that a picture arrived.
    var heard: Bool { lock.withLock { known } }
    /// What the link usually carries of them.
    var steady: Double {
        get { lock.withLock { usual } }
        set { lock.withLock { usual = newValue } }
    }

    private let lock = NSLock()
    private let timer: DispatchSourceTimer
    private var newest: CVPixelBuffer?
    private var fresh = false
    private var changed: Int64 = 0, stamp: Int64 = 0
    /// Pictures that the encoder still has, and when it got the last one.
    private var encoding = 0, handed: Int64 = 0
    /// The bytes that the link still had to carry at `counted`, and those of the last picture.
    private var waiting = 0.0, last = 0.0, counted: Int64 = 0
    /// All bytes so far, and how many there were after each of the last pictures.
    private var sent = 0.0, pictures = [(at: Int64, sent: Double)]()
    private var allowed = 0.0, usual = 0.0, trip = 0.1
    private var speed: Double { max(allowed, usual) }
    /// Whether a picture has arrived. Until then the speed is a guess, and more pictures could flood a slow link.
    private var known = false
    /// Whether that guess was far too high.
    private var slow = false
    /// Until when nothing may be handed over because too much is underway.
    private var full: Int64 = 0
    /// WebRTC goes no lower than 30 kbit/s, and stays there while nothing gets through.
    private var stuck: Bool { allowed > 0 && allowed < 3600 }
    /// Whether the viewer got a whole picture because it had told nothing for long.
    private var renewed = false
    private var sharp = false

    public init(factory: LKRTCPeerConnectionFactory, quality: DesktopQuality) {
        self.quality = quality
        source = factory.videoSource(forScreenCast: true)
        capturer = LKRTCVideoCapturer(delegate: source)
        track = factory.videoTrack(with: source, trackId: "desktop")
        timer = DispatchSource.makeTimerSource(flags: .strict, queue: DispatchQueue(label: "sled.stream.pace", qos: .userInteractive))
        super.init()
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            lock.withLock { self.advance() }
        }
        timer.schedule(deadline: .distantFuture)
        timer.resume()
    }

    public func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer,
                       of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let metadata = CMSampleBufferGetSampleAttachmentsArray(
                  sample, createIfNecessary: false
              ) as? [[SCStreamFrameInfo: Any]],
              let status = metadata.first?[.status] as? Int,
              SCFrameStatus(rawValue: status) == .complete,
              let pixels = sample.imageBuffer else { return }
        submit(pixels, at: sample.presentationTimeStamp)
    }

    public func submit(_ pixels: CVPixelBuffer, at timestamp: CMTime) {
        guard timestamp.isNumeric else { return }
        // macOS also sends pictures in which nothing changed, for some windows more than a hundred per second.
        let changes = lock.withLock {
            if let newest, Self.same(pixels, newest) { return false }
            newest = pixels
            fresh = true
            changed = CMTimeConvertScale(timestamp, timescale: 1_000_000_000, method: .default).value
            advance()
            return true
        }
        if changes { onPixels?(pixels) }
    }

    private static func same(_ a: CVPixelBuffer, _ b: CVPixelBuffer) -> Bool {
        let planes = CVPixelBufferGetPlaneCount(a)
        guard planes > 0, CVPixelBufferGetPixelFormatType(a) == CVPixelBufferGetPixelFormatType(b),
              CVPixelBufferGetWidth(a) == CVPixelBufferGetWidth(b), CVPixelBufferGetHeight(a) == CVPixelBufferGetHeight(b) else { return false }
        CVPixelBufferLockBaseAddress(a, .readOnly)
        CVPixelBufferLockBaseAddress(b, .readOnly)
        defer {
            CVPixelBufferUnlockBaseAddress(b, .readOnly)
            CVPixelBufferUnlockBaseAddress(a, .readOnly)
        }
        // Both planes of 4:2:0 video hold one byte per pixel of width.
        let width = CVPixelBufferGetWidth(a)
        return (0..<planes).allSatisfy { plane in
            guard let one = CVPixelBufferGetBaseAddressOfPlane(a, plane), let two = CVPixelBufferGetBaseAddressOfPlane(b, plane) else { return false }
            let rowA = CVPixelBufferGetBytesPerRowOfPlane(a, plane), rowB = CVPixelBufferGetBytesPerRowOfPlane(b, plane)
            return (0..<CVPixelBufferGetHeightOfPlane(a, plane)).allSatisfy { memcmp(one + $0 * rowA, two + $0 * rowB, width) == 0 }
        }
    }

    public func stop() {
        lock.withLock {
            timer.cancel()
            newest = nil
        }
        track.isEnabled = false
    }

    /// Whether something else, such as details, may use the link now. The picture comes first.
    public var idle: Bool {
        lock.withLock { !fresh && sharp && speed > 0 && max(full, free(clock)) < clock + 50_000_000 }
    }
    /// Books the link for this many bytes. False if that would hold up the next picture for too long.
    public func reserve(_ bytes: Int) -> Bool {
        lock.withLock {
            guard speed > 0, Double(bytes) / speed < 0.15 else { return false }
            book(Double(bytes))
            return true
        }
    }

    /// While too much is underway, WebRTC lowers this by 5 or 10 percent every 25 ms, down to 30 kbit/s, and raises it
    /// in small steps once there is room again. Only the direction matters, as the link itself is as fast as before.
    func allow(bytesPerSecond: Double) {
        lock.withLock {
            if bytesPerSecond > allowed { full = 0 }
            let fell = (0.88..<0.97).contains(bytesPerSecond / allowed)
            book(0)
            allowed = bytesPerSecond
            if fell {
                full = clock + (stuck ? 2000 : 100) * 1_000_000
                slow = slow || stuck
            }
            advance()
        }
    }

    /// The picture that left `ago` came this much later than the link needs. What left after it is still underway,
    /// except for what the link has carried since. The first one shows how fast the link is, in bytes per second.
    func arrived(late: TimeInterval, left ago: TimeInterval) -> Double? {
        lock.withLock {
            let time = clock - Int64(ago * 1e9)
            defer { advance() }
            guard known else {
                guard let first = pictures.first else { return nil }
                known = true
                let took = Double(time - first.at) / 1e9
                return took > 0.03 ? first.sent / took : nil
            }
            guard let index = pictures.lastIndex(where: { $0.at <= time + 15_000_000 }) else { return nil }
            pictures.removeFirst(index)
            renewed = false
            book(0)
            waiting = max(waiting, sent - pictures[0].sent - (ago - late) * speed)
            return nil
        }
    }

    /// What the encoder made of a picture.
    func encoded(bytes: Int, sharp: Bool, whole: Bool) {
        lock.withLock {
            encoding = max(0, encoding - 1)
            // The viewer shows nothing before it has a whole picture.
            if whole, !known { (pictures, sent) = ([], 0) }
            last = Double(bytes)
            book(last)
            pictures.append((counted, sent))
            if pictures.count > 600 { pictures.removeFirst(300) }
            self.sharp = sharp
            advance()
        }
    }

    private func book(_ bytes: Double) {
        let now = clock
        waiting = max(0, waiting - speed * Double(now - counted) / 1e9) + bytes
        counted = now
        sent += bytes
    }
    /// When the link will have carried everything it was given.
    private func free(_ now: Int64) -> Int64 {
        speed > 0 ? counted + Int64(min(10, waiting / speed) * 1e9) : now
    }

    /// Whether pictures should have arrived long ago but the viewer told of none. It then misses more than WebRTC
    /// can repair quickly.
    private func silent(_ now: Int64) -> Bool {
        guard known, pictures.count > 1, speed > 0 else { return false }
        let needed = (sent - pictures[0].sent) / speed
        return Double(now - pictures[1].at) / 1e9 > trip + 1 + 2 * needed
    }

    private var clock: Int64 {
        CMTimeConvertScale(CMClockGetTime(CMClockGetHostTimeClock()), timescale: 1_000_000_000, method: .default).value
    }

    private func advance() {
        guard let newest else { return }
        let now = clock, ms: Int64 = 1_000_000
        // Not every viewer reports. And if the first picture got lost, WebRTC can only ask for another one with the next.
        var told: Int64 = 0
        if !known, let first = pictures.first {
            let way = first.sent / (slow ? 10_000 : speed) + 2 * trip + 0.2
            told = first.at + Int64(way * 1e9)
        }
        // WebRTC may drop a picture without telling, and then it has to go out again. Until the size of the last
        // one is known, a slow link waits for it.
        let lost = handed + 100 * ms
        if encoding > 0, lost <= now { (encoding, fresh) = (0, true) }
        let room = !pictures.isEmpty && last < speed * 0.012 ? 3 : 1
        // Sharpening can wait while WebRTC holds back.
        let pause = allowed < usual * 0.5 ? 500 * ms : 100 * ms
        var due = max(full, told, fresh
            ? encoding >= room ? lost : max(free(now) - 30 * ms, handed + 2 * ms)
            // A repeated picture is sharper. Later ones only answer a viewer that lost something.
            : max(free(now), sharp ? handed + 1000 * ms : max(changed, handed) + pause))
        if encoding > 0 { due = min(due, lost) }
        if due <= now {
            // The viewer compares this with the time a picture arrives, so it leaves out how long it waited here.
            stamp = max(stamp + 1, now)
            let whole = !renewed && silent(now)
            renewed = renewed || whole
            // Only the newest picture matters once something gets through again.
            if stuck { full = now + 2000 * ms }
            source.capturer(capturer, didCapture: LKRTCVideoFrame(
                buffer: DesktopPicture(newest, from: self, whole: whole), rotation: ._0, timeStampNs: stamp))
            fresh = false
            encoding += 1
            handed = now
            timer.schedule(deadline: .now() + .milliseconds(100), leeway: .milliseconds(1))
        } else {
            timer.schedule(deadline: .now() + .nanoseconds(Int(due - now)), leeway: .microseconds(500))
        }
    }
}
