import Foundation
import LiveKitWebRTC

// Viewer side of packages/client-runtime/src/remoteDesktop/files.ts. One transfer at a time: the
// sender announces a file, waits for "ready", streams the bytes and waits for "done". The receiver
// says "more" for every piece it has stored, and that lets the sender go on.
final class DesktopFileChannel: NSObject, LKRTCDataChannelDelegate, @unchecked Sendable {
    static let sizeLimit = 1 << 30
    typealias Done = @Sendable (_ result: String, _ file: URL?) -> Void
    private struct Header: Codable { struct File: Codable { let name: String; let size: Int }; let file: File }
    private enum Step {
        case requested
        case offering(FileHandle, size: Int)
        case sending(Sending)
        case confirming
        case receiving(FileHandle, URL, size: Int, count: Int)
    }
    /// Decides how much may be underway, with the same rules as files.ts.
    private struct Sending {
        let handle: FileHandle, size: Int
        var sent = 0
        private var confirmed = 0, window = 16384.0
        private var pieces = [(size: Int, at: TimeInterval, underway: Int)]()
        private var trip = TimeInterval.infinity, speed = 0.0
        private var last = [TimeInterval]()

        init(_ handle: FileHandle, size: Int) { (self.handle, self.size) = (handle, size) }

        /// The size of the next piece, or 0 while enough is underway.
        var next: Int { Double(sent - confirmed) < window ? min(size - sent, max(2048, min(16384, Int(window) / 8))) : 0 }

        mutating func add(_ count: Int) {
            sent += count
            pieces.append((count, ProcessInfo.processInfo.systemUptime, sent - confirmed))
        }
        mutating func confirm() {
            guard !pieces.isEmpty else { return }
            let piece = pieces.removeFirst(), took = max(0.001, ProcessInfo.processInfo.systemUptime - piece.at)
            confirmed += piece.size
            trip = piece.underway == piece.size ? took : min(trip, took)
            speed = max(Double(piece.underway) / took, speed * 0.99)
            last = last.suffix(3) + [took]
            let late = last.allSatisfy { $0 > trip + 0.02 }
            window = min(524_288, speed * (trip * (late ? 1 : 2) + 0.05))
        }
    }
    private let queue = DispatchQueue(label: "sled.viewer.files", qos: .utility)
    private let channel: LKRTCDataChannel
    private var step: Step?
    private var done: Done?
    private var progress = Date()
    private let timer: DispatchSourceTimer

    init?(_ pc: LKRTCPeerConnection) {
        let config = LKRTCDataChannelConfiguration()
        config.isNegotiated = true
        config.channelId = 4
        config.isOrdered = true
        guard let channel = pc.dataChannel(forLabel: "sled-files-v1", configuration: config) else { return nil }
        self.channel = channel
        timer = DispatchSource.makeTimerSource(queue: queue)
        super.init()
        channel.delegate = self
        timer.schedule(deadline: .now() + 5, repeating: 5)
        timer.setEventHandler { [weak self] in
            guard let self, step != nil, Date().timeIntervalSince(progress) > 30 else { return }
            finish("failed", reply: "cancel")
        }
        timer.resume()
    }

    func close() {
        channel.delegate = nil
        timer.cancel()
        queue.async { [self] in finish("failed") }
        channel.close()
    }

    func send(_ url: URL, done: @escaping Done) {
        queue.async { [self] in
            guard step == nil, channel.readyState == .open,
                  let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= Self.sizeLimit,
                  let handle = try? FileHandle(forReadingFrom: url),
                  let header = try? JSONEncoder().encode(Header(file: .init(name: url.lastPathComponent, size: size)))
            else { done("failed", nil); return }
            begin(.offering(handle, size: size), done)
            say(String(decoding: header, as: UTF8.self))
        }
    }

    func receive(done: @escaping Done) {
        queue.async { [self] in
            guard step == nil, channel.readyState == .open else { done("failed", nil); return }
            begin(.requested, done)
            say("get")
        }
    }

    private func begin(_ next: Step, _ done: @escaping Done) {
        step = next
        self.done = done
        progress = Date()
    }

    private func say(_ text: String) {
        guard channel.readyState == .open else { return }
        channel.sendData(LKRTCDataBuffer(data: Data(text.utf8), isBinary: false))
    }

    private func finish(_ result: String, reply: String? = nil) {
        guard let ended = step else { return }
        step = nil
        var received: URL?
        switch ended {
        case let .receiving(handle, url, _, _):
            try? handle.close()
            if result == "done" { received = url }
            else { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        case let .offering(handle, _): try? handle.close()
        case let .sending(file): try? file.handle.close()
        case .requested, .confirming: break
        }
        if let reply { say(reply) }
        let notify = done
        done = nil
        notify?(result, received)
    }

    func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        guard dataChannel.readyState == .closed else { return }
        queue.async { [weak self] in self?.finish("failed") }
    }
    func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        let data = buffer.data, binary = buffer.isBinary
        queue.async { [weak self] in
            if binary { self?.append(data) } else { self?.receive(data) }
        }
    }

    private func receive(_ data: Data) {
        guard data.count <= 2048 else { return }
        switch String(decoding: data, as: UTF8.self) {
        case "ready":
            guard case let .offering(handle, size) = step else { return }
            progress = Date()
            step = .sending(Sending(handle, size: size))
            pump()
        case "more":
            progress = Date()
            guard case var .sending(file) = step else { return }
            file.confirm()
            step = .sending(file)
            pump()
        case "done": if case .confirming = step { finish("done") }
        case "none": if case .requested = step { finish("none") }
        case "failed", "cancel": finish("failed")
        default:
            guard let file = try? JSONDecoder().decode(Header.self, from: data).file else { return }
            guard case .requested = step, (0...Self.sizeLimit).contains(file.size), let name = Self.safe(file.name),
                  let folder = try? FileManager.default.url(for: .itemReplacementDirectory, in: .userDomainMask,
                      appropriateFor: FileManager.default.temporaryDirectory, create: true)
            else { say("failed"); if case .requested = step { finish("failed") }; return }
            let url = folder.appendingPathComponent(name)
            guard FileManager.default.createFile(atPath: url.path, contents: nil),
                  let handle = try? FileHandle(forWritingTo: url) else { finish("failed", reply: "failed"); return }
            progress = Date()
            step = .receiving(handle, url, size: file.size, count: 0)
            say("ready")
            if file.size == 0 { finish("done", reply: "done") }
        }
    }

    private func append(_ data: Data) {
        guard case let .receiving(handle, url, size, count) = step else { return }
        guard count + data.count <= size, (try? handle.write(contentsOf: data)) != nil else {
            finish("failed", reply: "failed")
            return
        }
        progress = Date()
        step = .receiving(handle, url, size: size, count: count + data.count)
        say("more")
        if count + data.count == size { finish("done", reply: "done") }
    }

    private func pump() {
        guard case var .sending(file) = step else { return }
        while file.sent < file.size {
            guard file.next > 0 else { step = .sending(file); return }
            guard let bytes = try? file.handle.read(upToCount: file.next), !bytes.isEmpty,
                  channel.sendData(LKRTCDataBuffer(data: bytes, isBinary: true)) else {
                finish("failed", reply: "cancel")
                return
            }
            file.add(bytes.count)
            progress = Date()
        }
        try? file.handle.close()
        step = .confirming
    }

    private static func safe(_ name: String) -> String? {
        let clean = String(name.unicodeScalars.filter { $0.value >= 32 && $0.value != 127 }
            .map { "/\\:".unicodeScalars.contains($0) ? "_" : Character($0) }).trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty, clean.utf8.count <= 200 else { return nil }
        return clean.hasPrefix(".") ? "_" + clean.dropFirst() : clean
    }
}
