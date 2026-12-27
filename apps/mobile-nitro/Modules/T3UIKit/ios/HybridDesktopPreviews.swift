internal import Foundation
internal import NitroModules
internal import SledDesktopViewer

final class HybridDesktopPreviews: HybridDesktopPreviewsSpec {
  func load(computer: String) throws -> any Promise<ArrayBuffer> {
    .async {
      guard let data = await DesktopPreview.load(computer) else { throw CocoaError(.fileNoSuchFile) }
      return try ArrayBuffer.copy(data: data)
    }
  }

  func remove(computer: String) throws { DesktopPreview.remove(computer) }
}
