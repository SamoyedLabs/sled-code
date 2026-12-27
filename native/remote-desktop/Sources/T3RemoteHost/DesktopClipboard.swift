import AppKit
import SillHostCore
import StreamProtocol

@MainActor
final class DesktopClipboard {
    private var enabled = false
    private var initialCount: Int?
    private var fixture: String?
    private var last = -Double.infinity

    func setEnabled(_ value: Bool) {
        enabled = value
        fixture = nil
        initialCount = value && !synthetic && ClipboardPolicy.hostLooks(MacClipboard.access())
            ? NSPasteboard.general.changeCount : nil
    }

    func reply(to bytes: Data) -> Data? {
        guard bytes.count >= 17, bytes[13] == 58,
              bytes[5..<13].allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        let prefix = bytes.prefix(14)
        let body = bytes.dropFirst(14)
        let now = ProcessInfo.processInfo.systemUptime
        guard enabled, now - last >= 0.25 else { return prefix + Data("denied".utf8) }
        last = now
        if body == Data("get".utf8), let text = read(), (1...8192).contains(text.utf8.count), !text.utf8.contains(0) {
            return prefix + Data(("data:" + text).utf8)
        }
        if body.starts(with: "put:".utf8), (5...8196).contains(body.count), !body.contains(0),
           let text = String(data: body.dropFirst(4), encoding: .utf8), write(text) {
            return prefix + Data("ok".utf8)
        }
        return prefix + Data("denied".utf8)
    }

    private func read() -> String? {
        if synthetic { return fixture }
        guard ClipboardPolicy.hostLooks(MacClipboard.access()) else { initialCount = nil; return nil }
        let board = NSPasteboard.general
        let count = board.changeCount
        guard let initialCount else { self.initialCount = count; return nil }
        guard count != initialCount, let types = board.types,
              !types.contains(where: { ClipboardPolicy.markerTypes.contains($0.rawValue)
                  || $0.rawValue == ClipboardPolicy.remoteClipboardType || $0.rawValue == ClipboardPolicy.ownType }),
              count == board.changeCount, let text = board.string(forType: .string),
              count == board.changeCount else { return nil }
        return text
    }

    private func write(_ text: String) -> Bool {
        if synthetic { fixture = text; return true }
        let item = NSPasteboardItem()
        guard item.setString(text, forType: .string),
              item.setString("Sled", forType: NSPasteboard.PasteboardType(ClipboardPolicy.transientType)) else { return false }
        let board = NSPasteboard.general
        board.prepareForNewContents(with: .currentHostOnly)
        return board.writeObjects([item])
    }
}
