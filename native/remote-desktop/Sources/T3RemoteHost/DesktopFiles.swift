import AppKit
import LiveKitWebRTC
import SillHostCore

// One transfer at a time. A sender announces the file, waits for "ready", streams bytes and
// waits for "done". Viewers never name a path: files arrive in Downloads, and the only file
// that can leave is one copied in the Finder during the session.
final class DesktopFiles: NSObject, LKRTCDataChannelDelegate, @unchecked Sendable {
    static let sizeLimit = 1 << 30
    private struct Header: Codable { struct File: Codable { let name: String; let size: Int }; let file: File }
    private enum Transfer {
        case receiving(FileHandle, part: URL, name: String, size: Int, count: Int)
        case offering(FileHandle, size: Int)
        case sending(Sending)
        case confirming
    }
    /// SCTP would fill every queue on the way, which holds up the picture and what is typed, and it takes many
    /// seconds to recover from what a full queue drops. So this decides how much may be underway.
    private struct Sending {
        let handle: FileHandle, size: Int
        var sent = 0
        private var confirmed = 0, window = 16384.0
        /// The pieces on their way, each with everything that was underway once it left.
        private var pieces = [(size: Int, at: TimeInterval, underway: Int)]()
        /// How long the network takes for a piece, and the bytes it carries in a second.
        private var trip = TimeInterval.infinity, speed = 0.0
        /// How long the last pieces took.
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
            // One that went alone waited for no other, so the network itself takes that long now.
            trip = piece.underway == piece.size ? took : min(trip, took)
            // All that was underway with it has arrived as well. A single late piece says little.
            speed = max(Double(piece.underway) / took, speed * 0.99)
            // A lost packet holds up the pieces behind it, but not the last of them. A queue makes them all late.
            last = last.suffix(3) + [took]
            let late = last.allSatisfy { $0 > trip + 0.02 }
            // About 20 ms of the file may wait in the network, so that the picture does not.
            window = min(524_288, speed * (trip * (late ? 1 : 2) + 0.02))
        }
    }
    private let queue = DispatchQueue(label: "sled.files", qos: .utility)
    private let channel: LKRTCDataChannel
    private let folder: URL?
    private var enabled = false
    private var closed = false
    private var baseline = 0
    private var transfer: Transfer?
    private var progress = Date.distantPast
    private lazy var timer = DispatchSource.makeTimerSource(queue: queue)
    private var fixture: URL?

    init(_ channel: LKRTCDataChannel) {
        self.channel = channel
        folder = synthetic
            ? FileManager.default.temporaryDirectory.appendingPathComponent("sled-files-\(getpid())")
            : FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        super.init()
        if synthetic, let folder { try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
        channel.delegate = self
        timer.schedule(deadline: .now() + 5, repeating: 5)
        timer.setEventHandler { [weak self] in
            guard let self, transfer != nil, Date().timeIntervalSince(progress) > 30 else { return }
            finish(reply: "failed")
        }
        timer.resume()
    }

    func setEnabled(_ value: Bool) {
        let count = NSPasteboard.general.changeCount
        queue.async { [self] in
            guard !closed, value != enabled else { return }
            enabled = value
            baseline = count
            fixture = nil
            if !value, transfer != nil { finish(reply: "failed") }
        }
    }

    func close() {
        channel.delegate = nil
        queue.async { [self] in
            closed = true
            timer.cancel()
            finish(reply: nil)
            if synthetic, let folder { try? FileManager.default.removeItem(at: folder) }
        }
        channel.close()
    }

    func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        guard dataChannel.readyState == .closed else { return }
        queue.async { [weak self] in self?.finish(reply: nil) }
    }
    func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        let data = buffer.data, binary = buffer.isBinary
        queue.async { [weak self] in
            guard let self, !closed else { return }
            if binary { append(data) } else { receive(data) }
        }
    }

    private func say(_ text: String) { channel.sendData(LKRTCDataBuffer(data: Data(text.utf8), isBinary: false)) }

    private func finish(reply: String?) {
        switch transfer {
        case let .receiving(handle, part, _, _, _):
            try? handle.close()
            try? FileManager.default.removeItem(at: part)
        case let .offering(handle, _): try? handle.close()
        case let .sending(file): try? file.handle.close()
        case .confirming, nil: break
        }
        transfer = nil
        if let reply { say(reply) }
    }

    private func receive(_ data: Data) {
        guard data.count <= 2048 else { return }
        progress = Date()
        switch String(decoding: data, as: UTF8.self) {
        case "cancel", "failed": finish(reply: nil)
        case "done": if case .confirming = transfer { transfer = nil }
        case "ready":
            guard case let .offering(handle, size) = transfer else { return }
            transfer = .sending(Sending(handle, size: size))
            pump()
        case "more":
            guard case var .sending(file) = transfer else { return }
            file.confirm()
            transfer = .sending(file)
            pump()
        case "get":
            guard transfer == nil, enabled, let url = copiedFile(), let size = Self.size(of: url), size <= Self.sizeLimit,
                  let handle = try? FileHandle(forReadingFrom: url),
                  let header = try? JSONEncoder().encode(Header(file: .init(name: url.lastPathComponent, size: size)))
            else { say("none"); return }
            transfer = .offering(handle, size: size)
            say(String(decoding: header, as: UTF8.self))
        default:
            guard let file = try? JSONDecoder().decode(Header.self, from: data).file else { return }
            guard transfer == nil, enabled, (0...Self.sizeLimit).contains(file.size), let name = Self.safe(file.name),
                  let folder else { say("failed"); return }
            let part = folder.appendingPathComponent(".sled-\(UUID().uuidString).part")
            guard FileManager.default.createFile(atPath: part.path, contents: nil, attributes: [.posixPermissions: 0o600]),
                  let handle = try? FileHandle(forWritingTo: part) else { say("failed"); return }
            transfer = .receiving(handle, part: part, name: name, size: file.size, count: 0)
            say("ready")
            if file.size == 0 { complete() }
        }
    }

    private func append(_ data: Data) {
        guard case let .receiving(handle, part, name, size, count) = transfer else { return }
        progress = Date()
        guard count + data.count <= size, (try? handle.write(contentsOf: data)) != nil else { finish(reply: "failed"); return }
        transfer = .receiving(handle, part: part, name: name, size: size, count: count + data.count)
        say("more")
        if count + data.count == size { complete() }
    }

    private func complete() {
        guard case let .receiving(handle, part, name, _, _) = transfer, let folder else { return }
        do {
            try handle.close()
            var file = part
            var values = URLResourceValues()
            // Gatekeeper treats it like any other download.
            values.quarantineProperties = [kLSQuarantineAgentNameKey as String: "Sled Code",
                                           kLSQuarantineTypeKey as String: kLSQuarantineTypeOtherDownload as String]
            try file.setResourceValues(values)
            var target = folder.appendingPathComponent(name)
            let stem = target.deletingPathExtension().lastPathComponent, kind = target.pathExtension
            var copy = 2
            while true {
                do { try FileManager.default.moveItem(at: part, to: target); break }
                catch CocoaError.fileWriteFileExists where copy < 1000 {
                    target = folder.appendingPathComponent(kind.isEmpty ? "\(stem) \(copy)" : "\(stem) \(copy).\(kind)")
                    copy += 1
                }
            }
            if synthetic { fixture = target }
            transfer = nil
            say("done")
        } catch { finish(reply: "failed") }
    }

    private func pump() {
        guard case var .sending(file) = transfer else { return }
        while file.sent < file.size {
            guard file.next > 0 else { transfer = .sending(file); return }
            guard let bytes = try? file.handle.read(upToCount: file.next), !bytes.isEmpty,
                  channel.sendData(LKRTCDataBuffer(data: bytes, isBinary: true)) else { finish(reply: "cancel"); return }
            file.add(bytes.count)
            progress = Date()
        }
        try? file.handle.close()
        transfer = .confirming
    }

    private func copiedFile() -> URL? {
        if synthetic { return fixture }
        let board = NSPasteboard.general
        guard board.changeCount != baseline,
              let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
              urls.count == 1 else { return nil }
        return urls.first
    }
    private static func size(of url: URL) -> Int? {
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]), values.isRegularFile == true else { return nil }
        return values.fileSize
    }
    static func safe(_ name: String) -> String? {
        let clean = String(name.unicodeScalars.filter { $0.value >= 32 && $0.value != 127 }.map { "/\\:".unicodeScalars.contains($0) ? "_" : Character($0) })
            .trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty, clean.utf8.count <= 200 else { return nil }
        return clean.hasPrefix(".") ? "_" + clean.dropFirst() : clean
    }
}
