internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridViewTools: HybridViewToolsSpec {
  // MARK: Layout and touches

  func observeFrame(
    view: any HybridViewSpec, listener: any Callback<(Double, Double, Double, Double), Void>
  ) throws -> ListenerSubscription {
    let view = view.view
    let id = UUID()
    ViewExtras.of(view).frameObservers[id] = FrameObserver(view) { frame in
      do {
        try listener.callSync(
          Double(frame.minX), Double(frame.minY), Double(frame.width), Double(frame.height))
      } catch {
        UIErrorHandler.report(error)
      }
    }
    return subscription { [weak view] in
      guard let view else { return }
      ViewExtras.existing(view)?.frameObservers[id] = nil
    }
  }

  func observePress(view: any HybridViewSpec, listener: any Callback<(Bool), Void>) throws
    -> ListenerSubscription
  {
    let recognizer = PressRecognizer { listener.callAndForget($0) }
    view.view.addGestureRecognizer(recognizer)
    return subscription { [weak recognizer] in
      guard let recognizer else { return }
      recognizer.view?.removeGestureRecognizer(recognizer)
    }
  }

  func setBoxNone(view: any HybridViewSpec, enabled: Bool) throws {
    HitTesting.setBoxNone(view.view, enabled: enabled)
  }

  func setReachesOutsideParent(view: any HybridViewSpec, enabled: Bool) throws {
    HitTesting.setReachesOutsideParent(view.view, enabled: enabled)
  }

  func setPanDirections(view: any HybridViewSpec, directions: [String], slop: Double) throws {
    let view = view.view
    let extras = ViewExtras.of(view)
    guard !directions.isEmpty else {
      if let gate = extras.panGate { view.removeGestureRecognizer(gate) }
      extras.panGate = nil
      return
    }
    let gate = extras.panGate ?? PanGate()
    gate.directions = Set(directions)
    gate.slop = CGFloat(slop)
    guard extras.panGate == nil else { return }
    extras.panGate = gate
    view.addGestureRecognizer(gate)
  }

  func setGesturesSimultaneous(view: any HybridViewSpec, enabled: Bool) throws {
    let view = view.view
    let extras = ViewExtras.of(view)
    if enabled {
      let installer = extras.simultaneity ?? SimultaneousInstaller()
      if extras.simultaneity == nil {
        extras.simultaneity = installer
        view.addGestureRecognizer(installer)
      }
      installer.install()
    } else if let installer = extras.simultaneity {
      installer.uninstall()
      view.removeGestureRecognizer(installer)
      extras.simultaneity = nil
    }
  }

  // MARK: Accessibility

  func setAccessibility(view: any HybridViewSpec, options: AccessibilityOptions) throws {
    let view = view.view
    let extras = ViewExtras.of(view)
    // A label or a control starts with an answer of its own, which the options add to.
    let defaults =
      extras.accessibilityDefaults ?? (view.isAccessibilityElement, view.accessibilityTraits)
    extras.accessibilityDefaults = defaults
    view.isAccessibilityElement = !options.hidden && (options.isElement || defaults.isElement)
    view.accessibilityElementsHidden = options.hidden
    view.accessibilityViewIsModal = options.modal
    view.accessibilityLabel = options.label.isEmpty ? nil : options.label
    view.accessibilityHint = options.hint.isEmpty ? nil : options.hint
    view.accessibilityValue = options.value.isEmpty ? nil : options.value
    view.accessibilityTraits = options.traits.reduce(into: defaults.traits) { traits, name in
      if let trait = accessibilityTrait(name) { traits.insert(trait) }
    }
    // An element hides its children, so without a label of its own it has to read theirs.
    view.accessibilityLabelBlock =
      options.isElement && !defaults.isElement && options.label.isEmpty
      ? { [weak view] in view.flatMap(accessibilityText) } : nil
  }

  func setAccessibilityActions(
    view: any HybridViewSpec, names: [String], labels: [String],
    listener: (any Callback<(String), Void>)?
  ) throws {
    let view = view.view
    let names = listener == nil ? [] : names
    func action(_ name: String) -> (() -> Void)? {
      guard let listener, names.contains(name) else { return nil }
      return { listener.callAndForget(name) }
    }
    view.accessibilityIncrementBlock = action("increment")
    view.accessibilityDecrementBlock = action("decrement")
    view.accessibilityPerformEscapeBlock = action("escape").map { escape in
      {
        escape()
        return true
      }
    }
    let custom = names.enumerated().filter {
      !["increment", "decrement", "escape"].contains($0.element)
    }
    view.accessibilityCustomActions =
      custom.isEmpty
      ? nil
      : custom.map { index, name in
        let label = index < labels.count && !labels[index].isEmpty ? labels[index] : name
        return UIAccessibilityCustomAction(name: label) { _ in
          listener?.callAndForget(name)
          return true
        }
      }
  }

  func setTextInputTraits(view: any HybridViewSpec, traits: TextInputTraits) throws {
    let keyboard: UIKeyboardType =
      switch traits.keyboard {
      case "url": .URL
      case "number": .numbersAndPunctuation
      default: .default
      }
    view.view.overrideUserInterfaceStyle =
      switch traits.scheme {
      case "light": .light
      case "dark": .dark
      default: .unspecified
      }
    // UITextInputTraits' setters are optional protocol requirements, so each class sets its own.
    if let field = view.view as? UITextField {
      field.keyboardType = keyboard
      field.autocapitalizationType = traits.prose ? .sentences : .none
      field.autocorrectionType = traits.prose ? .default : .no
      field.spellCheckingType = traits.prose ? .default : .no
      field.smartQuotesType = traits.prose ? .default : .no
      field.smartDashesType = traits.prose ? .default : .no
    } else if let text = view.view as? UITextView {
      text.keyboardType = keyboard
      text.autocapitalizationType = traits.prose ? .sentences : .none
      text.autocorrectionType = traits.prose ? .default : .no
      text.spellCheckingType = traits.prose ? .default : .no
      text.smartQuotesType = traits.prose ? .default : .no
      text.smartDashesType = traits.prose ? .default : .no
    }
  }

  func announce(message: String) throws {
    UIAccessibility.post(notification: .announcement, argument: message)
  }

  func isReduceMotionEnabled() throws -> Bool { UIAccessibility.isReduceMotionEnabled }

  func isScreenReaderEnabled() throws -> Bool { UIAccessibility.isVoiceOverRunning }

  func addOnAccessibilityChanged(listener: any Callback<(), Void>) throws -> ListenerSubscription {
    observe([
      UIAccessibility.voiceOverStatusDidChangeNotification,
      UIAccessibility.reduceMotionStatusDidChangeNotification,
    ]) { _ in listener.callAndForget() }
  }

  // MARK: Keyboard

  func addOnKeyboardChanged(listener: any Callback<(Double, Double), Void>) throws
    -> ListenerSubscription
  {
    var last: CGFloat = 0
    return observe([
      UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification,
    ]) { notification in
      let hides = notification.name == UIResponder.keyboardWillHideNotification
      let height = hides ? 0 : keyboardHeight(notification)
      guard height != last else { return }
      last = height
      let duration =
        notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
      listener.callAndForget(Double(height), duration)
    }
  }

  // MARK: Gestures

  func gestureLocation(
    recognizer:
      Variant__any_HybridPanGestureRecognizerSpec___any_HybridTapGestureRecognizerSpec___any_HybridLongPressGestureRecognizerSpec_,
    inView: any HybridViewSpec
  ) throws -> ViewPoint {
    let native: UIGestureRecognizer =
      switch recognizer {
      case .first(let recognizer): recognizer.gestureRecognizer
      case .second(let recognizer): recognizer.gestureRecognizer
      case .third(let recognizer): recognizer.gestureRecognizer
      }
    let point = native.location(in: inView.view)
    return ViewPoint(x: Double(point.x), y: Double(point.y))
  }

  // MARK: Subscriptions

  private func observe(
    _ names: [Notification.Name], _ handler: @escaping (Notification) -> Void
  ) -> ListenerSubscription {
    let tokens = names.map {
      NotificationCenter.default.addObserver(
        forName: $0, object: nil, queue: .main, using: handler)
    }
    return subscription { for token in tokens { NotificationCenter.default.removeObserver(token) } }
  }

  private func subscription(_ remove: @escaping () -> Void) -> ListenerSubscription {
    ListenerSubscription(remove: .native { remove() })
  }
}

/// How far the docked keyboard reaches over the window; an iPad's floating keyboard covers no edge.
private func keyboardHeight(_ notification: Notification) -> CGFloat {
  let scenes = UIApplication.shared.connectedScenes
  guard let window = scenes.lazy.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first,
    let end = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
    !end.isEmpty
  else { return 0 }
  let frame = window.convert(end, from: window.screen.coordinateSpace)
  guard frame.maxY >= window.bounds.maxY - 1 else { return 0 }
  return max(0, window.bounds.maxY - frame.minY)
}

private func accessibilityTrait(_ name: String) -> UIAccessibilityTraits? {
  switch name {
  case "button": .button
  case "header": .header
  case "link": .link
  case "image": .image
  case "selected": .selected
  case "notEnabled": .notEnabled
  case "adjustable": .adjustable
  case "updatesFrequently": .updatesFrequently
  default: nil
  }
}

private func accessibilityText(in view: UIView) -> String? {
  let parts = view.subviews.compactMap { child -> String? in
    if child.isHidden || child.accessibilityElementsHidden { return nil }
    if let label = child.accessibilityLabel, !label.isEmpty { return label }
    return accessibilityText(in: child)
  }
  return parts.isEmpty ? nil : parts.joined(separator: ", ")
}
