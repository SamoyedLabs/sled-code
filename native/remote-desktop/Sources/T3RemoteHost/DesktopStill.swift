import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import SillHostCore
import UniformTypeIdentifiers

/// The main display as it is now, for a viewer's list of computers.
enum DesktopStill {
    private static let width = 1600
    /// Electron drops event lines over 256 KB, and JSON escapes some of base64.
    private static let limit = 200_000

    /// Base64 JPEG. Nil while the Mac is locked or its display sleeps, when there is no desktop to see.
    @MainActor static func take() async -> String? {
        guard let image = synthetic ? fixture() : await capture() else { return nil }
        return [0.6, 0.4, 0.2].lazy.compactMap { jpeg(image, quality: $0)?.base64EncodedString() }.first { $0.utf8.count <= limit }
    }

    private static func capture() async -> CGImage? {
        let main = CGMainDisplayID()
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        guard session?["CGSSessionScreenIsLocked"] as? Bool != true, CGDisplayIsAsleep(main) == 0,
              let displays = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true).displays,
              let display = displays.first(where: { $0.displayID == main }) ?? displays.first, display.width > 0 else { return nil }
        let configuration = SCStreamConfiguration()
        configuration.width = width
        configuration.height = width * display.height / display.width
        configuration.showsCursor = false
        return try? await SCScreenshotManager.captureImage(
            contentFilter: SCContentFilter(display: display, excludingWindows: []), configuration: configuration)
    }

    private static func fixture() -> CGImage? {
        guard let path = SyntheticCapture.picturePath,
              let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: width,
        ] as CFDictionary)
    }

    private static func jpeg(_ image: CGImage, quality: Double) -> Data? {
        let data = NSMutableData()
        guard let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(output) ? data as Data : nil
    }
}
