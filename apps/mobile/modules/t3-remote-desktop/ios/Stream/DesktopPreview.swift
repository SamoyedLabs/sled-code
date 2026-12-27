import UIKit
import VideoToolbox

/// The last picture of each computer. The computer list shows it, and so does a session until it has a new one.
public enum DesktopPreview {
    private static let queue = DispatchQueue(label: "sled.desktop.preview", qos: .userInitiated)
    private static let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("desktop-previews", isDirectory: true)

    private static func file(_ computer: String) -> URL {
        let name = computer.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "computer"
        return folder.appendingPathComponent(name + ".jpg")
    }

    public static func load(_ computer: String) async -> Data? {
        await withCheckedContinuation { done in
            queue.async { done.resume(returning: try? Data(contentsOf: file(computer))) }
        }
    }

    public static func remove(_ computer: String) {
        queue.async { try? FileManager.default.removeItem(at: file(computer)) }
    }

    /// Reads after this see the new picture. Runs without the GPU, which an app loses in the background.
    static func save(_ pixels: CVPixelBuffer, of computer: String, then show: @escaping @MainActor (UIImage) -> Void) {
        nonisolated(unsafe) let pixels = pixels
        queue.async {
            var full: CGImage?
            VTCreateCGImageFromCVPixelBuffer(pixels, options: nil, imageOut: &full)
            guard let full, full.width > 0 else { return }
            let scale = min(1, 1080 / CGFloat(full.width))
            let size = CGSize(width: (CGFloat(full.width) * scale).rounded(), height: (CGFloat(full.height) * scale).rounded())
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = true
            let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                UIImage(cgImage: full).draw(in: CGRect(origin: .zero, size: size))
            }
            DispatchQueue.main.async { show(image) }
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            // It can show anything that was on the computer, so it stays unreadable while the phone is locked.
            try? image.jpegData(compressionQuality: 0.75)?.write(to: file(computer), options: [.atomic, .completeFileProtection])
        }
    }
}

/// Covers the picture with the last one, out of focus, while there is no live one.
final class DesktopPoster: UIView {
    private let picture = UIImageView()
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark))

    var image: UIImage? {
        get { picture.image }
        set {
            picture.image = newValue
            blur.isHidden = newValue == nil
        }
    }

    init() {
        super.init(frame: .zero)
        backgroundColor = .black
        isUserInteractionEnabled = false
        clipsToBounds = true
        picture.contentMode = .scaleAspectFill
        blur.isHidden = true
        for view in [picture, blur] {
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(view)
        }
    }
    required init?(coder: NSCoder) { nil }
}
