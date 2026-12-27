internal import NitroLayout
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridFormTextView: HybridFormTextViewSpec {
  typealias AllowedChildrenType = Never

  /// The UITextField or UITextView itself, so taps on its insets and padding reach the text.
  let view: UIView
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private let input: FormTextInput

  init(multiline: Bool) throws {
    let input = FormTextInput(multiline: multiline)
    self.input = input
    view = input.view
    layoutNode = LayoutNode(measure: { width, widthMode, height, heightMode in
      let open = widthMode == NLMeasureUndefined
      if widthMode != NLMeasureExactly { input.widthFollowsText = true }
      let content = input.contentSize(width: open ? nil : CGFloat(width))
      var size = NLSize(width: Float(content.width), height: Float(content.height))
      if widthMode == NLMeasureExactly { size.width = width }
      if widthMode == NLMeasureAtMost { size.width = min(size.width, width) }
      if heightMode == NLMeasureExactly { size.height = height }
      if heightMode == NLMeasureAtMost { size.height = min(size.height, height) }
      return size
    })
    try super.init()
    input.onContentSizeChange = { [weak self] in self?.invalidateLayout() }
  }

  var placeholder = "" { didSet { if placeholder != oldValue { styleDirty = true } } }
  var textColor = "" { didSet { if textColor != oldValue { styleDirty = true } } }
  var placeholderColor = "" { didSet { if placeholderColor != oldValue { styleDirty = true } } }
  var tintColor = "" { didSet { if tintColor != oldValue { styleDirty = true } } }
  var fontSize: Double = 17 { didSet { if fontSize != oldValue { styleDirty = true } } }
  var fontWeight = "regular" { didSet { if fontWeight != oldValue { styleDirty = true } } }
  var monospaced = false { didSet { if monospaced != oldValue { styleDirty = true } } }
  var textAlign = "" { didSet { if textAlign != oldValue { styleDirty = true } } }
  var insetHorizontal: Double = 0 {
    didSet { if insetHorizontal != oldValue { styleDirty = true } }
  }
  var insetVertical: Double = 0 { didSet { if insetVertical != oldValue { styleDirty = true } } }

  var editable = true { didSet { if editable != oldValue { input.setEditable(editable) } } }
  var autoFocus = false
  var maxLength: Double = 0 { didSet { input.maxLength = Int(clamping: maxLength) } }
  var keepsFocusOnSubmit = false { didSet { input.keepsFocusOnSubmit = keepsFocusOnSubmit } }

  var secure = false { didSet { if secure != oldValue { traitsDirty = true } } }
  var autoCapitalize = "sentences" {
    didSet { if autoCapitalize != oldValue { traitsDirty = true } }
  }
  var autoCorrect = true { didSet { if autoCorrect != oldValue { traitsDirty = true } } }
  var spellCheck = true { didSet { if spellCheck != oldValue { traitsDirty = true } } }
  var keyboardType = "default" { didSet { if keyboardType != oldValue { traitsDirty = true } } }
  var returnKeyType = "default" { didSet { if returnKeyType != oldValue { traitsDirty = true } } }
  var textContentType = "" { didSet { if textContentType != oldValue { traitsDirty = true } } }

  private var styleDirty = true
  private var traitsDirty = true
  private var didAutoFocus = false

  func afterUpdate() {
    if traitsDirty {
      traitsDirty = false
      input.applyTraits(
        FormTextTraits(
          secure: secure, autoCapitalize: autoCapitalize, autoCorrect: autoCorrect,
          spellCheck: spellCheck, keyboardType: keyboardType, returnKeyType: returnKeyType,
          textContentType: textContentType))
    }
    if styleDirty {
      styleDirty = false
      let color = cssColor(textColor) ?? .label
      input.applyStyle(
        FormTextStyle(
          placeholder: placeholder, textColor: color,
          placeholderColor: cssColor(placeholderColor) ?? .placeholderText,
          tintColor: cssColor(tintColor),
          font: formFont(size: fontSize, weight: fontWeight, monospaced: monospaced),
          alignment: formAlignment(textAlign),
          insetHorizontal: max(0, CGFloat(insetHorizontal)),
          insetVertical: max(0, CGFloat(insetVertical))))
      // The renderer runs layout at the end of the React update that called this.
      layoutNode.markDirty()
    }
    if autoFocus, !didAutoFocus {
      didAutoFocus = true
      input.focus()
    }
  }

  func setFrame(frame: Frame) throws {
    input.setPadding(layoutNode.contentInsets)
    let size = CGSize(width: frame.width, height: frame.height)
    // For a UITextView the bounds origin is the scroll offset, which stays.
    if view.bounds.size != size { view.bounds.size = size }
    let center = CGPoint(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
    if view.center != center { view.center = center }
  }

  func setText(text: String) throws { input.setText(text) }

  func getText() throws -> String { input.text }

  func focus() throws { input.focus() }

  func blur() throws { input.blur() }

  func isFocused() throws -> Bool { view.isFirstResponder }

  func setSelection(start: Double, end: Double) throws {
    input.setSelection(start: Int(clamping: start), end: Int(clamping: end))
  }

  func setOnChange(listener: (any Callback<(String), Void>)?) throws {
    input.onChange = listener.map { listener in { listener.callAndForget($0) } }
  }

  func setOnFocusChange(listener: (any Callback<(Bool), Void>)?) throws {
    input.onFocusChange = listener.map { listener in { listener.callAndForget($0) } }
  }

  func setOnSubmit(listener: (any Callback<(String), Void>)?) throws {
    input.onSubmit = listener.map { listener in { listener.callAndForget($0) } }
  }

  func setOnSelectionChange(listener: (any Callback<(Double, Double), Void>)?) throws {
    input.onSelectionChange = listener.map { listener in
      { listener.callAndForget(Double($0), Double($1)) }
    }
  }
}

extension Int {
  /// JavaScript numbers can be NaN or outside Int, where `Int(_:)` traps.
  fileprivate init(clamping value: Double) {
    self = value.isNaN ? 0 : Int(Swift.min(Swift.max(value, 0), Double(Int32.max)))
  }
}

private func formFont(size: Double, weight: String, monospaced: Bool) -> UIFont {
  let size = size > 0 ? CGFloat(size) : 17
  let weight: UIFont.Weight =
    switch weight {
    case "medium": .medium
    case "semibold": .semibold
    case "bold": .bold
    default: .regular
    }
  return monospaced
    ? .monospacedSystemFont(ofSize: size, weight: weight) : .systemFont(ofSize: size, weight: weight)
}

private func formAlignment(_ value: String) -> NSTextAlignment {
  switch value {
  case "left": .left
  case "center": .center
  case "right": .right
  default: .natural
  }
}
