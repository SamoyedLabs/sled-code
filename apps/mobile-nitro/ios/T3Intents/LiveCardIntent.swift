import AppIntents

/// A button on the Live Activity. iOS runs it inside the app, which stays in the background.
struct LiveCardIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Answer Agent"
  static let isDiscoverable = false
  // Anyone can pick up a locked phone, and an approval can run a command.
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Environment") var environmentId: String
  @Parameter(title: "Thread") var threadId: String
  @Parameter(title: "Request") var requestId: String
  /// "approve", "deny", "retry", or "choice:0".
  @Parameter(title: "Answer") var answer: String

  init() {}

  init(environmentId: String, threadId: String, requestId: String, answer: String) {
    self.environmentId = environmentId
    self.threadId = threadId
    self.requestId = requestId
    self.answer = answer
  }

  func perform() async throws -> some IntentResult {
    // The card answers the finger at once. If the host never hears it, the question comes back.
    let takeBack = await T3IntentDispatch.showAnswer?(requestId, answer)
    do {
      _ = try await T3IntentDispatch.perform([
        "action": "answerCard",
        "environmentId": environmentId,
        "threadId": threadId,
        "requestId": requestId,
        "answer": answer,
      ])
    } catch {
      await takeBack?()
      throw error
    }
    return .result()
  }
}
