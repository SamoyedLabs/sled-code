internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import SledDesktopViewer
internal import UIKit

final class HybridDesktopStreamView: HybridDesktopStreamViewSpec {
  typealias AllowedChildrenType = Never

  let view = SledDesktopSurface(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  func setOnState(listener: (any Callback<(String), Void>)?) throws {
    view.onState = { state in listener?.callAndForget(state) }
  }

  func streamRequest(json: String) throws -> any Promise<String> {
    .async { @MainActor [view] in
      try await withCheckedThrowingContinuation { continuation in
        view.request(json) { result in
          if let result { continuation.resume(returning: result) }
          else { continuation.resume(throwing: CocoaError(.fileReadCorruptFile)) }
        }
      }
    }
  }
}
