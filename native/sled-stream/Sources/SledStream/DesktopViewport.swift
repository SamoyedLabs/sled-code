import Foundation

public struct DesktopViewport: Decodable {
    public let width: Int
    public let height: Int
    public let refreshHz: Int
    /// Pixels per point on the viewer.
    public let scale: Double?

    /// The pixels and scale of a display that fills the viewer, either way up.
    public var virtualDisplay: (width: Int, height: Int, scale: Int) {
        let long = Double(max(width, height)), short = Double(min(width, height))
        let fit = min(1, 3840 / long, 2304 / short)
        // Below about 600 points, windows no longer fit.
        let scale = min(self.scale ?? 2, short * fit / 600) >= 1.5 ? 2 : 1
        func side(_ pixels: Int) -> Int { Int(Double(pixels) * fit) / 2 * 2 }
        return (side(width), side(height), scale)
    }

    public static func capture(points: CGSize, pixelScale: CGFloat, viewer: DesktopViewport?,
                               scaleLimit: CGFloat, fpsLimit: Int,
                               quality: DesktopQuality = .sharp) -> (width: Int, height: Int, fps: Int)? {
        guard points.width > 0, points.height > 0, points.width.isFinite, points.height.isFinite else { return nil }
        var scale = min(scaleLimit, pixelScale.isFinite && pixelScale > 0 ? pixelScale : 1,
                        quality.longestSide / max(points.width, points.height))
        var fps = min(quality.fps, fpsLimit)
        if let viewer {
            guard (320...7680).contains(viewer.width), (320...7680).contains(viewer.height),
                  (24...240).contains(viewer.refreshHz) else { return nil }
            // A phone may rotate after negotiation. Fit the longer edges together.
            scale = min(scale, CGFloat(max(viewer.width, viewer.height)) / max(points.width, points.height),
                        CGFloat(min(viewer.width, viewer.height)) / min(points.width, points.height))
            fps = min(fps, viewer.refreshHz)
        }
        guard scale.isFinite, scale > 0, fps > 0 else { return nil }
        func pixels(_ side: CGFloat) -> Int { Int((side * scale).rounded()) & ~1 }
        let width = pixels(points.width), height = pixels(points.height)
        guard width > 0, height > 0 else { return nil }
        return (width, height, fps)
    }
}
