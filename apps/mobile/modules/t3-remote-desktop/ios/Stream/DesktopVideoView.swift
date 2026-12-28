import AVFoundation
import LiveKitWebRTC
import UIKit

// LKRTCMTLVideoView always converts as BT.601, and the decoder guesses the matrix from the
// picture size. Mac hosts send BT.709 and say so in their answer; Chromium hosts send BT.601.
// Label each frame so the system converts it to match the PNG tiles.
final class DesktopVideoView: UIView {
    let sink: DesktopVideoSink

    override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }

    init(bt709: Bool, onSize: @escaping @MainActor (CGSize) -> Void) {
        sink = DesktopVideoSink(matrix: bt709 ? kCVImageBufferYCbCrMatrix_ITU_R_709_2 : kCVImageBufferYCbCrMatrix_ITU_R_601_4,
                                onSize: onSize)
        super.init(frame: .zero)
        guard let display = layer as? AVSampleBufferDisplayLayer else { return }
        display.videoGravity = .resizeAspect
        sink.output = display.sampleBufferRenderer
    }
    required init?(coder: NSCoder) { nil }
}

// WebRTC delivers one frame at a time on its own thread.
final class DesktopVideoSink: NSObject, LKRTCVideoRenderer, @unchecked Sendable {
    fileprivate var output: AVSampleBufferVideoRenderer?
    var delay: DesktopDelayReport?
    private let lock = NSLock()
    private var latest: CVPixelBuffer?
    var last: CVPixelBuffer? { lock.withLock { latest } }
    private let matrix: CFString
    private let onSize: @MainActor (CGSize) -> Void

    fileprivate init(matrix: CFString, onSize: @escaping @MainActor (CGSize) -> Void) {
        self.matrix = matrix
        self.onSize = onSize
    }

    func setSize(_ size: CGSize) {
        DispatchQueue.main.async { [onSize] in onSize(size) }
    }

    func renderFrame(_ frame: LKRTCVideoFrame?) {
        if let frame { delay?.arrived(frame.timeStamp) }
        guard let output, let pixels = (frame?.buffer as? LKRTCCVPixelBuffer)?.pixelBuffer else { return }
        lock.withLock { latest = pixels }
        for (key, value) in [(kCVImageBufferYCbCrMatrixKey, matrix),
                             (kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2),
                             (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_sRGB)] {
            CVBufferSetAttachment(pixels, key, value, .shouldPropagate)
        }
        CVBufferRemoveAttachment(pixels, kCVImageBufferCGColorSpaceKey)
        var format: CMVideoFormatDescription?
        CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pixels, formatDescriptionOut: &format)
        guard let format else { return }
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
                                        decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pixels, formatDescription: format,
                                                 sampleTiming: &timing, sampleBufferOut: &sample)
        guard let sample, let list = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true) as? [NSMutableDictionary]
        else { return }
        list.first?[kCMSampleAttachmentKey_DisplayImmediately] = true
        if output.status == .failed || output.requiresFlushToResumeDecoding { output.flush() }
        output.enqueue(sample)
    }
}

/// Tells the computer how much later than usual pictures arrive, so that it lets a queue in the network empty before
/// it sends more. The rules of reportDelay in browser.ts.
final class DesktopDelayReport: @unchecked Sendable {
    private let channel: LKRTCDataChannel
    // Every call to WebRTC can wait for its other threads, and closing the connection waits for the one that draws.
    private let queue = DispatchQueue(label: "sled.stream.delay", qos: .userInteractive)
    private var shortest = [Double.infinity, .infinity], since = 0.0, last = 0.0

    init?(_ pc: LKRTCPeerConnection) {
        let config = LKRTCDataChannelConfiguration()
        config.isNegotiated = true
        config.channelId = 6
        config.isOrdered = false
        config.maxRetransmits = 0
        guard let channel = pc.dataChannel(forLabel: "sled-delay-v1", configuration: config) else { return nil }
        self.channel = channel
    }

    fileprivate func arrived(_ timeStamp: Int32) {
        let now = ProcessInfo.processInfo.systemUptime * 1000
        let way = now - Double(UInt32(bitPattern: timeStamp)) / 90
        if now - since > 5000 { (shortest, since) = ([way, shortest[0]], now) }
        shortest[0] = min(shortest[0], way)
        guard now - last >= 100 else { return }
        last = now
        let late = Int(way - min(shortest[0], shortest[1]))
        queue.async { [channel] in
            guard channel.readyState == .open else { return }
            let ago = Int(ProcessInfo.processInfo.systemUptime * 1000 - now)
            channel.sendData(LKRTCDataBuffer(data: Data("\(late) \(ago)".utf8), isBinary: false))
        }
    }
}
