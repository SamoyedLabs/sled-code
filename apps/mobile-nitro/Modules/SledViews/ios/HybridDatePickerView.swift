internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridDatePickerView: HybridDatePickerViewSpec {
  typealias AllowedChildrenType = Never

  let view = UIDatePicker()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var onChange: (any Callback<(Double), Void>)?

  init(mode: String, wheels: Bool) throws {
    try super.init()
    view.datePickerMode = mode == "time" ? .time : .date
    view.preferredDatePickerStyle = wheels ? .wheels : .compact
    view.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        self.onChange?.callAndForget(self.view.date.timeIntervalSince1970 * 1000)
      }, for: .valueChanged)
  }

  var value: Double = 0 {
    didSet {
      let date = Date(timeIntervalSince1970: value / 1000)
      if view.date != date { view.date = date }
    }
  }

  var maximum: Double = 0 {
    didSet { view.maximumDate = maximum > 0 ? Date(timeIntervalSince1970: maximum / 1000) : nil }
  }

  var accessibilityTitle = "" {
    didSet { view.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  func setOnChange(listener: (any Callback<(Double), Void>)?) throws { onChange = listener }
}
