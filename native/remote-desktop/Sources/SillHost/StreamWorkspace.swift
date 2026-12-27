import AppKit
import ScreenCaptureKit

@MainActor
package final class StreamWorkspace {
    private static var reserved = Set<UInt32>()
    private static var restoring: WindowKeeper?
    private var keeper: WindowKeeper?
    private var display: VirtualDisplay?
    private var serial: UInt32?
    private var window: SCWindow?
    private var element: AXUIElement?
    private let sizer = WindowSizer()
    private var original: WindowSizer.Placement?

    package init() {}
    package static var supported: Bool { VirtualDisplay.checkPrivateAPI().isEmpty }

    /// Adds a display and makes it the Mac's whole desktop until `close`.
    package func create(width: Int, height: Int, scale: Int, refresh: Int, serial: UInt32) async throws -> CGDirectDisplayID? {
        guard Self.supported, Self.reserved.insert(serial).inserted else { return nil }
        self.serial = serial
        // The windows are only right once an earlier session is fully restored.
        await Self.restoring?.finished()
        guard self.serial == serial else { return nil }
        keeper = WindowKeeper()
        let monitor = try VirtualDisplay(name: "Sled", widthPt: width / scale, heightPt: height / scale,
                                         scale: scale, refreshHz: Double(refresh), productID: 2, serialNum: serial)
        display = monitor
        guard await monitor.waitUntilOnline(), display === monitor,
              CGDisplayIsInMirrorSet(monitor.displayID) == 0 else { return nil }
        unify(with: monitor.displayID)
        return monitor.displayID
    }

    /// The Mac's monitors show the virtual display, so every window is on it. macOS puts the monitors
    /// back when the display goes away or this app ends, however it ends.
    private func unify(with virtual: CGDirectDisplayID) {
        var count: UInt32 = 0
        var online = [CGDirectDisplayID](repeating: 0, count: 32)
        guard CGGetOnlineDisplayList(32, &online, &count) == .success else { return }
        let monitors = online.prefix(Int(count)).filter { $0 != virtual && !StreamCoordinator.isSillVirtualDisplay($0) }
        var config: CGDisplayConfigRef?
        guard !monitors.isEmpty, CGBeginDisplayConfiguration(&config) == .success else { return }
        for monitor in monitors { CGConfigureDisplayMirrorOfDisplay(config, monitor, virtual) }
        CGCompleteDisplayConfiguration(config, .forAppOnly)
    }

    package func select(_ window: SCWindow) {
        self.window = window
        guard let pid = window.owningApplication?.processID,
              let element = WindowSizer().element(for: window) else { return }
        self.element = element
        NSRunningApplication(processIdentifier: pid)?.activate()
        _ = WindowSizer.raise(element)
        WindowSizer.makeKey(element)
    }

    /// Fits the shared window to the viewer. Its own size comes back when the session ends.
    package func resize(to size: CGSize) {
        guard let window, let fit = sizer.resize(window: window, to: size) else { return }
        if original == nil { original = fit.placement }
    }

    package var bounds: CGRect? {
        guard let window else { return nil }
        return WindowSizer.liveBounds(of: window.windowID)
    }

    package var focused: Bool {
        guard let element, let pid = window?.owningApplication?.processID,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return false }
        var focused: CFTypeRef?
        return AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXFocusedWindowAttribute as CFString,
                                             &focused) == .success && CFEqual(element, focused)
    }

    package func close() {
        if let original { sizer.restore(original) }
        original = nil
        display?.destroy()
        display = nil
        if let keeper {
            keeper.restore()
            Self.restoring = keeper
        }
        keeper = nil
        if let serial { Self.reserved.remove(serial) }
        serial = nil
    }
}
