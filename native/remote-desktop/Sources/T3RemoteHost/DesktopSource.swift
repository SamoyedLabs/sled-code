import AppKit
import ScreenCaptureKit
import SillHostCore

enum DesktopSource {
    static let fixtures = [["id":"monitor:1", "label":"Test display"], ["id":"window:1:1", "label":"Sled Stream Test"]]

    static func identifier(_ window: SCWindow) -> String? {
        guard let owner = window.owningApplication, owner.processID != getpid(), window.windowLayer == 0,
              window.isOnScreen, !window.frame.isEmpty, let title = window.title, !title.isEmpty else { return nil }
        return "window:\(window.windowID):\(owner.processID)"
    }

    @MainActor static func list(virtual: Bool) async throws -> [[String:String]] {
        if synthetic { return fixtures }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        var result: [[String:String]] = []
        func add(_ id: String, _ label: String) {
            result.append(["id":id, "label":String(label.unicodeScalars.prefix(96))])
        }
        if virtual && StreamWorkspace.supported { add("virtual", "Sled") }
        for (index, display) in content.displays.enumerated() {
            let screen = NSScreen.screens.first {
                ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
            }
            let name = [String(index + 1), screen?.localizedName ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
            add("monitor:\(display.displayID)", "\(name) (\(display.width)×\(display.height))")
        }
        for window in content.windows {
            guard let id = identifier(window), let owner = window.owningApplication, let title = window.title else { continue }
            add(id, "\(owner.applicationName) — \(title)")
            if result.count >= 96 { break }
        }
        return Array(result.prefix(96))
    }
}
