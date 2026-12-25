internal import UIKit

struct FormTextStyle {
  let placeholder: String
  let textColor: UIColor
  let placeholderColor: UIColor
  let tintColor: UIColor?
  let font: UIFont
  let alignment: NSTextAlignment
  let insetHorizontal: CGFloat
  let insetVertical: CGFloat
}

struct FormTextTraits {
  let secure: Bool
  let autoCapitalize: String
  let autoCorrect: Bool
  let spellCheck: Bool
  let keyboardType: String
  let returnKeyType: String
  let textContentType: String
}

/// One form field over a UITextField or a UITextView. The control owns the text; JavaScript hears
/// edits, and `setText` replaces the text without an echo. Main thread only.
final class FormTextInput: NSObject, UITextFieldDelegate, UITextViewDelegate {
  private let field: FormTextField?
  private let editor: FormTextEditor?
  private let control: any UIView & UITextInput
  var view: UIView { control }

  var maxLength = 0
  var keepsFocusOnSubmit = false
  /// The layout asked for the text's own width, so typing can change it.
  var widthFollowsText = false

  var onChange: ((String) -> Void)?
  var onFocusChange: ((Bool) -> Void)?
  var onSubmit: ((String) -> Void)?
  var onSelectionChange: ((Int, Int) -> Void)?
  var onContentSizeChange: (() -> Void)?

  private var font = UIFont.systemFont(ofSize: 17)
  private var placeholder = ""
  private var insets = CGSize.zero
  private var padding = UIEdgeInsets.zero
  private var secure = false
  private var isApplying = false
  private var lastText = ""
  private var lastSelection = NSRange(location: 0, length: 0)
  private var pendingText: String?
  private var pendingSelection: (Int, Int)?
  private var focusesOnAttach = false
  private var trackedSize = CGSize.zero

  init(multiline: Bool) {
    if multiline {
      let editor = FormTextEditor()
      self.editor = editor
      field = nil
      control = editor
    } else {
      let field = FormTextField()
      self.field = field
      editor = nil
      control = field
    }
    super.init()
    if let field {
      field.delegate = self
      field.addTarget(self, action: #selector(fieldChanged), for: .editingChanged)
      field.onAttach = { [weak self] in self?.attached() }
      field.onResize = { [weak self] in self?.resized() }
    }
    if let editor {
      editor.delegate = self
      editor.onAttach = { [weak self] in self?.attached() }
      editor.onResize = { [weak self] in self?.resized() }
    }
  }

  var text: String { field?.text ?? editor?.text ?? "" }

  // MARK: Props

  func applyStyle(_ style: FormTextStyle) {
    font = style.font
    placeholder = style.placeholder
    insets = CGSize(width: style.insetHorizontal, height: style.insetVertical)
    if let field {
      field.font = style.font
      field.textColor = style.textColor
      field.tintColor = style.tintColor
      field.textAlignment = style.alignment
      field.attributedPlaceholder = NSAttributedString(
        string: style.placeholder,
        attributes: [.foregroundColor: style.placeholderColor, .font: style.font])
    }
    if let editor {
      editor.font = style.font
      editor.textColor = style.textColor
      editor.tintColor = style.tintColor
      editor.textAlignment = style.alignment
      editor.placeholderLabel.text = style.placeholder
      editor.placeholderLabel.textColor = style.placeholderColor
      editor.placeholderLabel.font = style.font
      editor.placeholderLabel.textAlignment = style.alignment
      editor.accessibilityLabel = style.placeholder
      editor.setNeedsLayout()
    }
    applyInsets()
    trackedSize = currentSize()
  }

  func setPadding(_ next: UIEdgeInsets) {
    guard padding != next else { return }
    padding = next
    applyInsets()
  }

  private func applyInsets() {
    // One line stays centered in whatever height it gets, so only its sides are inset.
    field?.textInsets = UIEdgeInsets(
      top: padding.top, left: padding.left + insets.width, bottom: padding.bottom,
      right: padding.right + insets.width)
    editor?.textContainerInset = UIEdgeInsets(
      top: padding.top + insets.height, left: padding.left + insets.width,
      bottom: padding.bottom + insets.height, right: padding.right + insets.width)
  }

  func applyTraits(_ traits: FormTextTraits) {
    let capitalization: UITextAutocapitalizationType =
      switch traits.autoCapitalize {
      case _ where traits.secure: .none
      case "none": .none
      case "words": .words
      case "characters": .allCharacters
      default: .sentences
      }
    let correction: UITextAutocorrectionType =
      traits.autoCorrect && !traits.secure ? .default : .no
    let spelling: UITextSpellCheckingType = traits.spellCheck && !traits.secure ? .default : .no
    let keyboard = keyboardType(traits.keyboardType)
    let returnKey = returnKeyType(traits.returnKeyType)
    let content = contentType(traits.textContentType)
    if let field {
      field.autocapitalizationType = capitalization
      field.autocorrectionType = correction
      field.spellCheckingType = spelling
      field.keyboardType = keyboard
      field.returnKeyType = returnKey
      field.textContentType = content
      field.smartQuotesType = traits.secure ? .no : .default
      field.smartDashesType = traits.secure ? .no : .default
      field.smartInsertDeleteType = traits.secure ? .no : .default
      if field.isSecureTextEntry != traits.secure {
        // Toggling secure entry drops the text on the next keystroke unless it is set again.
        let text = self.text
        field.isSecureTextEntry = traits.secure
        replaceAll(with: "")
        replaceAll(with: text)
      }
    }
    if let editor {
      editor.autocapitalizationType = capitalization
      editor.autocorrectionType = correction
      editor.spellCheckingType = spelling
      editor.keyboardType = keyboard
      editor.returnKeyType = returnKey
      editor.textContentType = content
      editor.smartQuotesType = traits.secure ? .no : .default
      editor.smartDashesType = traits.secure ? .no : .default
      editor.smartInsertDeleteType = traits.secure ? .no : .default
      editor.isSecureTextEntry = traits.secure
    }
    secure = traits.secure
    if control.isFirstResponder { control.reloadInputViews() }
  }

  func setEditable(_ editable: Bool) {
    if !editable { control.resignFirstResponder() }
    field?.isEnabled = editable
    editor?.isEditable = editable
  }

  // MARK: Text

  func setText(_ next: String) {
    if sameText(text, next) {
      pendingText = nil
      return
    }
    // Replacing the text would end an input method's composition. An empty text clears the field, and
    // that has to happen now.
    if control.markedTextRange != nil, !next.isEmpty {
      pendingText = next
      return
    }
    pendingText = nil
    replaceAll(with: next)
    lastText = next
    lastSelection = selection()
    sizeMayHaveChanged()
  }

  private func replaceAll(with next: String) {
    isApplying = true
    defer { isApplying = false }
    if control.markedTextRange != nil { control.unmarkText() }
    let length = (text as NSString).length
    let previous = selection()
    field?.text = next
    editor?.text = next
    editor?.updatePlaceholder()
    guard control.isFirstResponder else { return }
    // Keep the distance to the end, so a caret behind the text stays behind it.
    let nextLength = (next as NSString).length
    let start = max(0, nextLength - (length - previous.location))
    let end = max(start, nextLength - (length - NSMaxRange(previous)))
    select(start: start, end: end)
  }

  @objc private func fieldChanged() { textChanged() }

  private func textChanged() {
    guard !isApplying else { return }
    // An input method's text is only checked once its composition ends.
    if maxLength > 0, control.markedTextRange == nil,
      text.utf16.count > max(maxLength, lastText.utf16.count)
    {
      replaceAll(with: truncated(text, to: maxLength))
    }
    editor?.updatePlaceholder()
    let current = text
    if !sameText(current, lastText) {
      lastText = current
      // JavaScript answers this text, which makes an older answer obsolete.
      pendingText = nil
      onChange?(current)
      sizeMayHaveChanged()
    } else if control.markedTextRange == nil, let pendingText {
      setText(pendingText)
    }
    emitSelection()
  }

  private func allowsChange(in range: NSRange, replacement: String) -> Bool {
    guard maxLength > 0, !isApplying, !replacement.isEmpty, control.markedTextRange == nil else {
      return true
    }
    let current = (text as NSString).length
    let kept = current - range.length
    let next = kept + (replacement as NSString).length
    if next <= maxLength || next <= current { return true }
    let part = truncated(replacement, to: maxLength - kept)
    guard !part.isEmpty,
      let start = control.position(from: control.beginningOfDocument, offset: range.location),
      let end = control.position(from: start, offset: range.length),
      let target = control.textRange(from: start, to: end)
    else { return false }
    // Through UITextInput, so the part of a paste that fits joins undo.
    control.replace(target, withText: part)
    textChanged()
    return false
  }

  // MARK: Focus and selection

  func focus() {
    guard control.window != nil else {
      focusesOnAttach = true
      return
    }
    control.becomeFirstResponder()
  }

  func blur() {
    focusesOnAttach = false
    control.resignFirstResponder()
  }

  private func attached() {
    guard focusesOnAttach, control.window != nil else { return }
    focusesOnAttach = false
    control.becomeFirstResponder()
  }

  func setSelection(start: Int, end: Int) {
    // A UITextField has a selection only while it has focus.
    if field != nil, !control.isFirstResponder {
      pendingSelection = (start, end)
      return
    }
    pendingSelection = nil
    isApplying = true
    select(start: start, end: end)
    isApplying = false
    lastSelection = selection()
  }

  private func select(start: Int, end: Int) {
    let length = (text as NSString).length
    let from = min(max(0, start), length)
    let to = min(max(from, end), length)
    guard let first = control.position(from: control.beginningOfDocument, offset: from),
      let last = control.position(from: control.beginningOfDocument, offset: to)
    else { return }
    control.selectedTextRange = control.textRange(from: first, to: last)
  }

  private func selection() -> NSRange {
    guard let range = control.selectedTextRange else { return NSRange(location: 0, length: 0) }
    return NSRange(
      location: control.offset(from: control.beginningOfDocument, to: range.start),
      length: control.offset(from: range.start, to: range.end))
  }

  private func selectionChanged() {
    // UIKit moves the selection before it reports an edit; `textChanged` reports that one.
    guard !isApplying, sameText(text, lastText) else { return }
    emitSelection()
  }

  private func emitSelection() {
    let next = selection()
    guard !NSEqualRanges(next, lastSelection) else { return }
    lastSelection = next
    onSelectionChange?(next.location, NSMaxRange(next))
  }

  private func didBeginEditing() {
    onFocusChange?(true)
    guard let (start, end) = pendingSelection else { return }
    pendingSelection = nil
    // UIKit places its own caret after this callback.
    DispatchQueue.main.async { [weak self] in self?.setSelection(start: start, end: end) }
  }

  // MARK: Size

  /// The text with the field's insets, without the layout's padding. A nil width is open.
  func contentSize(width: CGFloat?) -> CGSize {
    let line = ceil(font.lineHeight) + 2 * insets.height
    if let editor {
      let sides = padding.left + padding.right
      let available = width.map { $0 + sides } ?? .greatestFiniteMagnitude
      let fitted = editor.sizeThatFits(CGSize(width: available, height: .greatestFiniteMagnitude))
      return CGSize(
        width: ceil(fitted.width - sides),
        height: max(line, ceil(fitted.height - padding.top - padding.bottom)))
    }
    let text = self.text
    let shown =
      text.isEmpty ? placeholder : secure ? String(repeating: "•", count: text.count) : text
    let caret: CGFloat = 2
    let textWidth = (shown as NSString).size(withAttributes: [.font: font]).width
    return CGSize(width: ceil(textWidth) + caret + 2 * insets.width, height: line)
  }

  private func currentSize() -> CGSize {
    let width = control.bounds.width - padding.left - padding.right
    guard width > 0 else { return .zero }
    return CGSize(
      width: widthFollowsText ? contentSize(width: nil).width : 0,
      height: contentSize(width: width).height)
  }

  private func resized() { trackedSize = currentSize() }

  private func sizeMayHaveChanged() {
    let next = currentSize()
    guard next != trackedSize || next == .zero else { return }
    trackedSize = next
    onContentSizeChange?()
  }

  // MARK: UITextFieldDelegate

  func textField(
    _ textField: UITextField, shouldChangeCharactersIn range: NSRange,
    replacementString string: String
  ) -> Bool {
    allowsChange(in: range, replacement: string)
  }

  func textFieldDidChangeSelection(_ textField: UITextField) { selectionChanged() }

  func textFieldDidBeginEditing(_ textField: UITextField) { didBeginEditing() }

  func textFieldDidEndEditing(_ textField: UITextField) { onFocusChange?(false) }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    onSubmit?(text)
    if !keepsFocusOnSubmit { textField.resignFirstResponder() }
    return false
  }

  // MARK: UITextViewDelegate

  func textView(
    _ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
  ) -> Bool {
    allowsChange(in: range, replacement: text)
  }

  func textViewDidChange(_ textView: UITextView) { textChanged() }

  func textViewDidChangeSelection(_ textView: UITextView) { selectionChanged() }

  func textViewDidBeginEditing(_ textView: UITextView) { didBeginEditing() }

  func textViewDidEndEditing(_ textView: UITextView) { onFocusChange?(false) }
}

/// Compares UTF-16 units: String's == also accepts canonically equivalent text of another length.
private func sameText(_ left: String, _ right: String) -> Bool {
  left.utf16.elementsEqual(right.utf16)
}

/// At most `length` UTF-16 units, without splitting an emoji or an accented letter.
private func truncated(_ text: String, to length: Int) -> String {
  let source = text as NSString
  guard length > 0 else { return "" }
  guard source.length > length else { return text }
  return source.substring(to: source.rangeOfComposedCharacterSequence(at: length).location)
}

private func keyboardType(_ value: String) -> UIKeyboardType {
  switch value {
  case "number-pad": .numberPad
  case "decimal-pad", "numeric": .decimalPad
  case "email-address": .emailAddress
  case "phone-pad": .phonePad
  case "url": .URL
  case "ascii-capable": .asciiCapable
  default: .default
  }
}

private func returnKeyType(_ value: String) -> UIReturnKeyType {
  switch value {
  case "done": .done
  case "go": .go
  case "next": .next
  case "search": .search
  case "send": .send
  default: .default
  }
}

/// React Native names a content type after the UITextContentType constant.
private func contentType(_ value: String) -> UITextContentType? {
  switch value {
  case "URL": .URL
  case "addressCity": .addressCity
  case "addressCityAndState": .addressCityAndState
  case "addressState": .addressState
  case "countryName": .countryName
  case "creditCardNumber": .creditCardNumber
  case "emailAddress": .emailAddress
  case "familyName": .familyName
  case "fullStreetAddress": .fullStreetAddress
  case "givenName": .givenName
  case "jobTitle": .jobTitle
  case "location": .location
  case "middleName": .middleName
  case "name": .name
  case "namePrefix": .namePrefix
  case "nameSuffix": .nameSuffix
  case "newPassword": .newPassword
  case "nickname": .nickname
  case "oneTimeCode": .oneTimeCode
  case "organizationName": .organizationName
  case "password": .password
  case "postalCode": .postalCode
  case "streetAddressLine1": .streetAddressLine1
  case "streetAddressLine2": .streetAddressLine2
  case "sublocality": .sublocality
  case "telephoneNumber": .telephoneNumber
  case "username": .username
  // React Native's way to turn AutoFill off.
  case "none": UITextContentType(rawValue: "")
  default: nil
  }
}

private final class FormTextField: UITextField {
  var onAttach: (() -> Void)?
  var onResize: (() -> Void)?
  private var laidOutSize = CGSize.zero
  var textInsets = UIEdgeInsets.zero {
    didSet { if textInsets != oldValue { setNeedsLayout() } }
  }

  override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: textInsets) }
  override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: textInsets) }
  override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: textInsets) }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onAttach?()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard laidOutSize != bounds.size else { return }
    laidOutSize = bounds.size
    onResize?()
  }
}

private final class FormTextEditor: UITextView {
  let placeholderLabel = UILabel()
  var onAttach: (() -> Void)?
  var onResize: (() -> Void)?
  private var laidOutSize = CGSize.zero

  init() {
    super.init(frame: .zero, textContainer: nil)
    backgroundColor = .clear
    textContainer.lineFragmentPadding = 0
    contentInsetAdjustmentBehavior = .never
    alwaysBounceVertical = false
    if #available(iOS 26.0, *) {
      // UIKit can attach a nearby bar's scroll edge effect to a text view, which then covers the text.
      for edge in [topEdgeEffect, leftEdgeEffect, bottomEdgeEffect, rightEdgeEffect] {
        edge.isHidden = true
      }
    }
    placeholderLabel.numberOfLines = 0
    placeholderLabel.isUserInteractionEnabled = false
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func updatePlaceholder() { placeholderLabel.isHidden = hasText }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onAttach?()
  }

  /// An empty field is as tall as its placeholder, which wraps.
  override func sizeThatFits(_ size: CGSize) -> CGSize {
    var fitted = super.sizeThatFits(size)
    guard !hasText else { return fitted }
    let sides = textContainerInset.left + textContainerInset.right
    let label = placeholderLabel.sizeThatFits(
      CGSize(width: max(0, size.width - sides), height: .greatestFiniteMagnitude))
    fitted.width = max(fitted.width, label.width + sides)
    fitted.height = max(
      fitted.height, label.height + textContainerInset.top + textContainerInset.bottom)
    return fitted
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let width = max(0, bounds.width - textContainerInset.left - textContainerInset.right)
    let height = placeholderLabel.sizeThatFits(
      CGSize(width: width, height: .greatestFiniteMagnitude)).height
    placeholderLabel.frame = CGRect(
      x: textContainerInset.left, y: textContainerInset.top, width: width, height: height)
    guard laidOutSize != bounds.size else { return }
    laidOutSize = bounds.size
    onResize?()
    // A new line scrolls the text up before the layout makes room for it.
    if sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude)).height
      <= bounds.height + 0.5
    {
      setContentOffset(.zero, animated: false)
    }
  }
}
