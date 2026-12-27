import CoreImage
import ImageIO
import LiveKitWebRTC
import SledStream

// Video never waits for the optional lossless pass: compression runs off the capture queue.
// A tile on the viewer hides newer video, so each frame withdraws the ones it changed at once.
final class DesktopDetails: @unchecked Sendable {
    private let lock = NSLock()
    private var newest: CVPixelBuffer?
    private var latest: CVPixelBuffer?
    private var sent = Set<Int>()
    private var preparing = Set<Int>()
    private var withdrawn = Set<Int>()
    private var reset = false
    private let channel: LKRTCDataChannel
    private let video: DesktopVideoSource
    private let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "sled.details", qos: .utility))
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let color = CGColorSpace(name: CGColorSpace.sRGB)!
    private var width = 0, height = 0
    private var previous = [UInt8]()
    private var pending: [Int: TimeInterval] = [:]

    init(_ channel: LKRTCDataChannel, sharing video: DesktopVideoSource) {
        self.channel = channel
        self.video = video
        timer.setEventHandler { [weak self] in autoreleasepool { self?.tick() } }
        timer.schedule(deadline: .now(), repeating: .milliseconds(150), leeway: .milliseconds(25))
        timer.resume()
    }

    func submit(_ pixels: CVPixelBuffer) {
        lock.withLock {
            withdrawChanged(in: pixels)
            latest = pixels
            newest = pixels
        }
    }

    private func withdrawChanged(in pixels: CVPixelBuffer) {
        guard let latest, !(sent.isEmpty && preparing.isEmpty) else { return }
        let w = CVPixelBufferGetWidth(pixels), h = CVPixelBufferGetHeight(pixels)
        guard w == CVPixelBufferGetWidth(latest), h == CVPixelBufferGetHeight(latest) else {
            if !sent.isEmpty { _ = send(Data(count: 12)) }
            sent.removeAll()
            preparing.removeAll()
            return
        }
        CVPixelBufferLockBaseAddress(pixels, .readOnly)
        CVPixelBufferLockBaseAddress(latest, .readOnly)
        defer {
            CVPixelBufferUnlockBaseAddress(latest, .readOnly)
            CVPixelBufferUnlockBaseAddress(pixels, .readOnly)
        }
        for key in sent.union(preparing) {
            let x = key % w, y = key / w
            guard differs(latest, pixels, x: x, y: y, width: min(128, w-x), height: min(128, h-y)) else { continue }
            preparing.remove(key)
            withdrawn.insert(key)
            if sent.remove(key) != nil && !send(header(x, y, w, h)) { reset = true }
        }
    }

    private func differs(_ a: CVPixelBuffer, _ b: CVPixelBuffer, x: Int, y: Int, width: Int, height: Int) -> Bool {
        // Both planes of 4:2:0 video hold one byte per pixel of width; colour has half the rows.
        for plane in 0..<2 {
            guard let old = CVPixelBufferGetBaseAddressOfPlane(a, plane),
                  let new = CVPixelBufferGetBaseAddressOfPlane(b, plane) else { return true }
            let oldStride = CVPixelBufferGetBytesPerRowOfPlane(a, plane), newStride = CVPixelBufferGetBytesPerRowOfPlane(b, plane)
            for row in (y >> plane)..<((y + height) >> plane)
            where memcmp(old + row*oldStride + x, new + row*newStride + x, width) != 0 { return true }
        }
        return false
    }

    func close() {
        timer.cancel()
        channel.close()
    }

    private func send(_ bytes: Data) -> Bool {
        channel.sendData(LKRTCDataBuffer(data: bytes, isBinary: true))
    }

    private func tick() {
        guard channel.readyState == .open else { return }
        let now = ProcessInfo.processInfo.systemUptime
        let due = pending.filter { $0.value <= now }.keys
        var clear = false
        let frame = lock.withLock {
            defer { newest = nil; withdrawn.removeAll(); reset = false }
            for key in withdrawn { pending[key] = now + 0.4 }
            preparing = Set(due).subtracting(withdrawn)
            clear = reset
            return newest
        }
        if let frame {
            let w = CVPixelBufferGetWidth(frame), h = CVPixelBufferGetHeight(frame)
            if w != width || h != height {
                clear = true
                previous = []
                width = w
                height = h
            }
            if w <= 4096, h <= 4096, w*h <= 9_000_000 {
                var pixels = [UInt8](repeating: 0, count: w*h*4)
                pixels.withUnsafeMutableBytes {
                    context.render(CIImage(cvPixelBuffer: frame), toBitmap: $0.baseAddress!, rowBytes: w*4,
                                   bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .RGBA8, colorSpace: color)
                }
                for y in stride(from: 0, to: h, by: 128) {
                    for x in stride(from: 0, to: w, by: 128) {
                        let key = y*w+x
                        let length = min(128,w-x)*4
                        let changed = previous.isEmpty || pixels.withUnsafeBytes { a in
                            previous.withUnsafeBytes { b in
                                for row in 0..<min(128,h-y) {
                                    let offset = (key + row*w)*4
                                    if memcmp(a.baseAddress!+offset, b.baseAddress!+offset, length) != 0 { return true }
                                }
                                return false
                            }
                        }
                        if changed {
                            pending[key] = now + 0.4
                            lock.withLock {
                                preparing.remove(key)
                                if sent.remove(key) != nil && !clear && !send(header(x, y, w, h)) { clear = true }
                            }
                        }
                    }
                }
                previous = pixels
            }
        }
        if clear {
            pending.removeAll()
            let cleared = lock.withLock {
                sent.removeAll()
                preparing.removeAll()
                reset = !send(Data(count: 12))
                return !reset
            }
            guard cleared else { return }
            guard !previous.isEmpty else { return }
            for y in stride(from: 0, to: height, by: 128) {
                for x in stride(from: 0, to: width, by: 128) { pending[y*width+x] = now+0.4 }
            }
        }
        guard !pending.isEmpty else { return }
        var budget = 10
        for key in pending.keys.sorted() {
            guard channel.bufferedAmount < 65536, budget > 0, video.idle else { break }
            guard let deadline = pending[key], deadline <= now else { continue }
            pending.removeValue(forKey: key)
            budget -= 1
            let x = key % width, y = key / width
            let w = min(128,width-x), h = min(128,height-y)
            var tile = Data(capacity: w*h*4)
            previous.withUnsafeBufferPointer { buffer in
                for row in 0..<h {
                    tile.append(buffer.baseAddress! + (key+row*width)*4, count: w*4)
                }
            }
            let bytes = NSMutableData()
            guard let provider = CGDataProvider(data: tile as CFData),
                  let image = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w*4,
                                      space: color, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                                      provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
                  let destination = CGImageDestinationCreateWithData(bytes, "public.png" as CFString, 1, nil) else { continue }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination), bytes.length <= 32768, video.reserve(bytes.length) else { continue }
            lock.withLock {
                if preparing.remove(key) != nil && send(header(x, y, width, height) + (bytes as Data)) { sent.insert(key) }
            }
        }
    }

    private func header(_ x: Int, _ y: Int, _ width: Int, _ height: Int) -> Data {
        [width,height,x,y,min(128,width-x),min(128,height-y)].map { UInt16($0).bigEndian }.withUnsafeBytes { Data($0) }
    }
}
