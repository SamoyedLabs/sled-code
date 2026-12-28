import AppKit
import ApplicationServices

/// Puts every window back after the Mac's desktop was on a virtual display. macOS returns most of
/// them itself, but some apps answer a small display by moving their window somewhere else.
/// This runs in a process of its own, which ends the job even if the host is killed.
@MainActor
package final class WindowKeeper {
    package nonisolated static let argument = "--keep-windows"

    private struct Window: Codable {
        let id: CGWindowID
        let pid: pid_t
        let frame: CGRect
    }

    private let process = Process()
    private let input = Pipe()

    /// Remembers the windows on screen, front to back, until `restore`.
    init?() {
        guard let executable = Bundle.main.executableURL,
              let saved = try? JSONEncoder().encode(Self.windows()) else { return nil }
        process.executableURL = executable
        process.arguments = [Self.argument]
        process.standardInput = input
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil,
              (try? input.fileHandleForWriting.write(contentsOf: saved)) != nil else { return nil }
    }

    /// The process sees its input end, here or when the host dies.
    func restore() { try? input.fileHandleForWriting.close() }

    func finished() async {
        for _ in 0..<60 where process.isRunning { try? await Task.sleep(for: .milliseconds(100)) }
    }

    /// The other process.
    package nonisolated static func run() -> Never {
        for signal in [SIGTERM, SIGINT, SIGHUP] { Darwin.signal(signal, SIG_IGN) }
        // CoreGraphics only learns about display changes in an app with an event loop.
        MainActor.assumeIsolated { _ = NSApplication.shared.setActivationPolicy(.prohibited) }
        DispatchQueue.global().async {
            let saved = try? JSONDecoder().decode([Window].self, from: FileHandle.standardInput.readDataToEndOfFile())
            Task { @MainActor in
                if let saved { await putBack(saved) }
                exit(0)
            }
        }
        MainActor.assumeIsolated { NSApplication.shared.run() }
        exit(0)
    }

    private static func windows() -> [Window] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
        return (list as? [[String: Any]] ?? []).compactMap { entry in
            guard entry[kCGWindowLayer as String] as? Int == 0,
                  let id = entry[kCGWindowNumber as String] as? CGWindowID,
                  let pid = entry[kCGWindowOwnerPID as String] as? pid_t,
                  let bounds = entry[kCGWindowBounds as String] as? NSDictionary,
                  let frame = CGRect(dictionaryRepresentation: bounds) else { return nil }
            return Window(id: id, pid: pid, frame: frame)
        }
    }

    private static func virtualDisplayOnline() -> Bool {
        var count: UInt32 = 0
        var online = [CGDirectDisplayID](repeating: 0, count: 32)
        guard CGGetOnlineDisplayList(32, &online, &count) == .success else { return false }
        return online.prefix(Int(count)).contains(where: StreamCoordinator.isSillVirtualDisplay)
    }

    private static func putBack(_ saved: [Window]) async {
        let deadline = ContinuousClock.now + .seconds(5)
        while virtualDisplayOnline(), ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(50))
        }
        var tries: [CGWindowID: Int] = [:]
        var settled = 0
        // macOS and the apps keep moving windows for a moment.
        while settled < 5, ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(150))
            let now = Dictionary(windows().map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            settled += 1
            for window in saved {
                guard let current = now[window.id], current.frame != window.frame, tries[window.id, default: 0] < 3 else { continue }
                tries[window.id, default: 0] += 1
                settled = 0
                guard let element = WindowSizer.axWindow(pid: window.pid, frame: current.frame),
                      !WindowSizer.isFullScreen(element) else { continue }
                move(element, to: window.frame)
            }
        }
        for _ in 0..<2 where restack(saved) { try? await Task.sleep(for: .milliseconds(300)) }
    }

    private static func move(_ element: AXUIElement, to frame: CGRect) {
        var top = CGPoint(x: frame.minX, y: WindowSizer.visibleArea(around: frame)?.minY ?? frame.minY)
        var origin = frame.origin
        var size = frame.size
        guard let high = AXValueCreate(.cgPoint, &top), let position = AXValueCreate(.cgPoint, &origin),
              let extent = AXValueCreate(.cgSize, &size) else { return }
        // Some apps refuse a height that would not fit below the window's current top.
        AXUIElementSetAttributeValue(element, kAXPositionAttribute as CFString, high)
        AXUIElementSetAttributeValue(element, kAXSizeAttribute as CFString, extent)
        AXUIElementSetAttributeValue(element, kAXPositionAttribute as CFString, position)
    }

    /// Raises only the windows in front of the first that is already in order. False if none had to be.
    private static func restack(_ saved: [Window]) -> Bool {
        let now = windows()
        let place = Dictionary(now.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        let wanted = saved.filter { place[$0.id] != nil }
        var ordered = wanted.count
        var behind = Int.max
        while ordered > 0, let at = place[wanted[ordered - 1].id], at < behind {
            behind = at
            ordered -= 1
        }
        for window in wanted.prefix(ordered).reversed() {
            guard let element = WindowSizer.axWindow(pid: window.pid, frame: window.frame) else { continue }
            _ = WindowSizer.raise(element)
            AXUIElementSetAttributeValue(AXUIElementCreateApplication(window.pid), kAXFrontmostAttribute as CFString,
                                         kCFBooleanTrue)
            usleep(50_000)
        }
        return ordered > 0
    }
}
