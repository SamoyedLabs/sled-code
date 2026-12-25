internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridVectorView: HybridVectorViewSpec {
  typealias AllowedChildrenType = Never

  let view = VectorHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var loaders: [String: any HybridImageLoaderSpec] = [:]
  private var sceneJson = ""

  var overflowVisible = false {
    didSet { if overflowVisible != oldValue { view.overflowVisible = overflowVisible } }
  }

  func setScene(json: String) throws {
    guard json != sceneJson else { return }
    view.scene = try VectorScene(json: json)
    sceneJson = json
  }

  func setImage(name: String, image: any HybridImageLoaderSpec) throws {
    if let current = loaders[name], current === image { return }
    loaders[name] = image
    let promise = try image.loadImage()
    promise.addOnResolvedListener { [weak self] loaded in
      let picture = loaded.uiImage
      DispatchQueue.main.async {
        // A newer picture may have taken the name.
        guard let self, self.loaders[name] === image else { return }
        self.view.images[name] = picture
      }
    }
    promise.addOnRejectedListener { [weak self] error in
      DispatchQueue.main.async {
        // Lets the same loader be asked again.
        if let self, self.loaders[name] === image { self.loaders[name] = nil }
        UIErrorHandler.report(error)
      }
    }
  }
}

final class VectorHostView: UIView {
  var scene: VectorScene? { didSet { refresh() } }
  var images: [String: UIImage] = [:] { didSet { canvas.setNeedsDisplay() } }
  var overflowVisible = false { didSet { refresh() } }
  private let canvas = VectorCanvas()

  override init(frame: CGRect) {
    super.init(frame: frame)
    canvas.host = self
    canvas.isOpaque = false
    canvas.backgroundColor = .clear
    canvas.contentMode = .redraw
    addSubview(canvas)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }

  private func refresh() {
    canvas.setNeedsDisplay()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    var frame = bounds
    // A view draws only inside itself, so the canvas grows to hold what the scene paints outside.
    if overflowVisible, let scene, !bounds.isEmpty {
      let content = scene.contentBounds(scene.transform(in: bounds.size))
      // A broken scene must not ask for a huge bitmap.
      let limit = bounds.insetBy(dx: -512, dy: -512)
      frame = bounds.union(content.intersection(limit)).integral
    }
    if canvas.frame != frame { canvas.frame = frame }
  }
}

private final class VectorCanvas: UIView {
  weak var host: VectorHostView?

  override func draw(_ rect: CGRect) {
    guard let host, let scene = host.scene, let context = UIGraphicsGetCurrentContext(),
      !host.bounds.isEmpty
    else { return }
    context.translateBy(x: -frame.minX, y: -frame.minY)
    context.concatenate(scene.transform(in: host.bounds.size))
    for node in scene.nodes { node.draw(in: context, images: host.images) }
  }
}
