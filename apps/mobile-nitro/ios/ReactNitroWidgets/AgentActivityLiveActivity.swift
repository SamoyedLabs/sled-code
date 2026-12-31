import ActivityKit
import SwiftUI
import WidgetKit

struct AgentActivityLiveActivity: Widget {
  var body: some WidgetConfiguration {
    if #available(iOS 18.0, *) {
      return configuration.supplementalActivityFamilies([.small, .medium])
    } else {
      return configuration
    }
  }

  private var configuration: ActivityConfiguration<LiveActivityAttributes> {
    ActivityConfiguration(for: LiveActivityAttributes.self) { context in
      LiveCardBanner(card: LiveCardShown(context))
        .activityBackgroundTint(.black)
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let card = LiveCardShown(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.bottom) {
          LiveCardOpenIsland(card: card)
        }
      } compactLeading: {
        if #available(iOS 18.0, *), let moment = card.moment {
          LiveCardDog(moment: moment, height: 27).frame(width: 34, height: 27)
        } else {
          T3MarkLogo(height: 14, color: .white)
        }
      } compactTrailing: {
        if #available(iOS 18.0, *), let moment = card.moment, let text = card.text {
          LiveCardSign(moment: moment, text: text)
        } else {
          Image(systemName: AgentPhaseStyle.symbol(card.phase)).font(.system(size: 14))
        }
      } minimal: {
        if #available(iOS 18.0, *), let moment = card.moment {
          LiveCardDog(moment: moment, height: 25, isBrief: true)
        } else {
          T3MarkLogo(height: 11, color: .white)
        }
      }
      .contentMargins(.horizontal, 0, for: .expanded)
      .contentMargins(.bottom, 0, for: .expanded)
      .widgetURL(card.moment?.now.url)
    }
  }
}

private struct LiveCardShown {
  let moment: LiveCardMoment?
  let text: LiveCardText?

  init(_ context: ActivityViewContext<LiveActivityAttributes>) {
    moment = LiveCardMoment.current(context)
    text = LiveCardText.load()
  }

  var phase: String {
    switch moment?.now.scene {
    case .approve: "waiting_for_approval"
    case .ask, .secret: "waiting_for_input"
    case .failed: "failed"
    case .done: "completed"
    case .lost: "stale"
    default: "running"
    }
  }
}

private struct LiveCardBanner: View {
  let card: LiveCardShown

  var body: some View {
    Group {
      if let moment = card.moment, let text = card.text {
        if #available(iOS 18.0, *) {
          LiveCardAdaptiveBanner(moment: moment, text: text)
        } else {
          LiveCardPlainView(card: moment.now, text: text)
        }
      } else {
        T3MarkLogo(height: 20, color: .white).frame(maxWidth: .infinity).padding(20)
      }
    }
    .widgetURL(card.moment?.now.url)
  }
}

@available(iOS 18.0, *)
private struct LiveCardAdaptiveBanner: View {
  let moment: LiveCardMoment
  let text: LiveCardText
  @Environment(\.activityFamily) private var family

  var body: some View {
    if family == .small {
      LiveCardPlainView(card: moment.now, text: text, isSmall: true)
    } else {
      Color.clear
        .aspectRatio(LiveCardView.aspectRatio, contentMode: .fit)
        .overlay {
          GeometryReader { space in
            LiveCardView(moment: moment, text: text, z: space.size.width / LiveCardView.width)
          }
        }
    }
  }
}

private struct LiveCardOpenIsland: View {
  let card: LiveCardShown

  var body: some View {
    if let moment = card.moment, let text = card.text {
      if #available(iOS 18.0, *) {
        // An open island gets 160 pt, and the camera's row takes 36 of them. The top of the card is
        // empty but for the dog, so the card reaches up into that row.
        Color.clear.frame(height: 124)
          .overlay(alignment: .bottom) {
            GeometryReader { space in
              let z = space.size.width / LiveCardView.width
              LiveCardView(moment: moment, text: text, z: z, isIsland: true)
                .frame(width: space.size.width, height: space.size.height, alignment: .bottom)
                // Smaller phones have room left under the camera and a corner that cuts the last row.
                .offset(y: -60 * (1 - z))
            }
          }
      } else {
        LiveCardPlainView(card: moment.now, text: text)
      }
    }
  }
}

/// widgetURL covers the whole card, so each row links to its own thread.
struct AgentActivityRowLink<Content: View>: View {
  let row: AgentActivityRow
  @ViewBuilder let content: Content

  var body: some View {
    if let url = WidgetAppGroup.deepLinkURL(from: row.deepLink) {
      Link(destination: url) { content }
        .buttonStyle(.plain)
    } else {
      content
    }
  }
}
