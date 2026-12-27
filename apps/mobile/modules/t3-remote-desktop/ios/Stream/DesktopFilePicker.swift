import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Presents the system pickers over whichever screen shows the desktop.
@MainActor
final class DesktopFilePicker: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate,
    UIAdaptivePresentationControllerDelegate {
    private var picked: ((URL?) -> Void)?

    private func present(_ controller: UIViewController, from view: UIView) -> Bool {
        guard var top = view.window?.rootViewController else { return false }
        while let next = top.presentedViewController { top = next }
        controller.popoverPresentationController?.sourceView = view
        controller.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        top.present(controller, animated: true)
        return true
    }

    func pick(photos: Bool, from view: UIView, completion: @escaping (URL?) -> Void) {
        guard picked == nil else { completion(nil); return }
        let controller: UIViewController
        if photos {
            var config = PHPickerConfiguration()
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            controller = picker
        } else {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
            picker.delegate = self
            controller = picker
        }
        controller.presentationController?.delegate = self
        picked = completion
        if !present(controller, from: view) { finish(nil) }
    }

    func share(_ url: URL, from view: UIView) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        let folder = url.deletingLastPathComponent()
        sheet.completionWithItemsHandler = { activity, completed, _, _ in
            // A dismissed activity can return to the sheet, so keep the file until it closes.
            if completed || activity == nil { try? FileManager.default.removeItem(at: folder) }
        }
        if !present(sheet, from: view) { try? FileManager.default.removeItem(at: folder) }
    }

    private func finish(_ url: URL?) {
        let done = picked
        picked = nil
        done?(url)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { finish(urls.first) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(nil) }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(nil) }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let item = results.first?.itemProvider,
              let type = item.registeredTypeIdentifiers.first(where: {
                  UTType($0).map { $0.conforms(to: .image) || $0.conforms(to: .movie) } == true
              }) else { finish(nil); return }
        item.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, _ in
            // The provider deletes its file when this callback returns.
            let copy = url.flatMap { url -> URL? in
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                let copy = folder.appendingPathComponent(url.lastPathComponent)
                guard (try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)) != nil,
                      (try? FileManager.default.copyItem(at: url, to: copy)) != nil else { return nil }
                return copy
            }
            DispatchQueue.main.async { self?.finish(copy) }
        }
    }
}
