internal import Foundation
internal import NitroModules
internal import SledHostTrust

/// Running uploads and downloads by caller id. URLSession's async calls do not report download
/// progress, so this drives the tasks through a session delegate.
final class SledTransfers: NSObject, URLSessionDataDelegate, URLSessionDownloadDelegate,
  @unchecked Sendable
{
  static let shared = SledTransfers()

  typealias Progress = (Double, Double) -> Void
  typealias Completion = (Result<(status: Int, body: String), RuntimeError>) -> Void

  private final class Transfer {
    let id: String
    let task: URLSessionTask
    let destination: String?
    let onProgress: Progress
    let completion: Completion
    var body = Data()
    var failure: RuntimeError?
    var reportedAt: UInt64 = 0

    init(
      id: String, task: URLSessionTask, destination: String?, onProgress: @escaping Progress,
      completion: @escaping Completion
    ) {
      self.id = id
      self.task = task
      self.destination = destination
      self.onProgress = onProgress
      self.completion = completion
    }
  }

  private static let progressInterval: UInt64 = 100_000_000

  private let lock = NSLock()
  private var transfers: [Int: Transfer] = [:]
  private lazy var session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.urlCache = nil
    return URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
  }()

  func upload(
    id: String, method: String, url: String, path: String, headers: [String: String],
    onProgress: @escaping Progress, completion: @escaping Completion
  ) {
    guard var request = Self.request(url, headers) else {
      return completion(.failure(RuntimeError("Invalid upload URL")))
    }
    // URLSession raises an Objective-C exception for some unreadable files.
    guard FileManager.default.isReadableFile(atPath: path) else {
      return completion(.failure(RuntimeError("The file to upload could not be read")))
    }
    request.httpMethod = method
    let file = URL(fileURLWithPath: path)
    start(id: id, destination: nil, onProgress: onProgress, completion: completion) {
      $0.uploadTask(with: request, fromFile: file)
    }
  }

  func download(
    id: String, url: String, path: String, headers: [String: String],
    onProgress: @escaping Progress, completion: @escaping Completion
  ) {
    guard let request = Self.request(url, headers) else {
      return completion(.failure(RuntimeError("Invalid download URL")))
    }
    start(id: id, destination: path, onProgress: onProgress, completion: completion) {
      $0.downloadTask(with: request)
    }
  }

  func cancel(_ id: String) {
    let tasks = lock.withLock { transfers.values.filter { $0.id == id }.map(\.task) }
    for task in tasks { task.cancel() }
  }

  private func start(
    id: String, destination: String?, onProgress: @escaping Progress,
    completion: @escaping Completion, makeTask: (URLSession) -> URLSessionTask
  ) {
    let task = lock.withLock {
      let task = makeTask(session)
      transfers[task.taskIdentifier] = Transfer(
        id: id, task: task, destination: destination, onProgress: onProgress, completion: completion)
      return task
    }
    task.resume()
  }

  private static func request(_ url: String, _ headers: [String: String]) -> URLRequest? {
    guard let target = URL(string: url), let scheme = target.scheme?.lowercased(),
      scheme == "http" || scheme == "https"
    else { return nil }
    var request = URLRequest(url: target)
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    return request
  }

  private func transfer(_ task: URLSessionTask) -> Transfer? {
    lock.withLock { transfers[task.taskIdentifier] }
  }

  /// At most ten reports a second; URLSession calls for every packet.
  private func report(_ task: URLSessionTask, done: Int64, total: Int64) {
    guard let transfer = transfer(task) else { return }
    let now = DispatchTime.now().uptimeNanoseconds
    guard done == total || now &- transfer.reportedAt >= Self.progressInterval else { return }
    transfer.reportedAt = now
    transfer.onProgress(Double(done), Double(total))
  }

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    SledHostTrust.shared.urlSession(
      session, didReceive: challenge, completionHandler: completionHandler)
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64, totalBytesExpectedToSend: Int64
  ) {
    report(task, done: totalBytesSent, total: totalBytesExpectedToSend)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    transfer(dataTask)?.body.append(data)
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64
  ) {
    report(downloadTask, done: totalBytesWritten, total: totalBytesExpectedToWrite)
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    guard let transfer = transfer(downloadTask), let destination = transfer.destination else {
      return
    }
    let status = Self.status(downloadTask)
    guard (200..<300).contains(status) else {
      transfer.failure = RuntimeError("Download failed with status \(status)")
      return
    }
    do {
      // The file at `location` is gone once this returns.
      try SledFiles.move(location.path, to: destination)
    } catch {
      transfer.failure = error as? RuntimeError ?? RuntimeError(error.localizedDescription)
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let transfer = lock.withLock({ transfers.removeValue(forKey: task.taskIdentifier) }) else {
      return
    }
    if let error {
      let cancelled = (error as? URLError)?.code == .cancelled
      let message = cancelled ? "Cancelled" : error.localizedDescription
      return transfer.completion(.failure(RuntimeError(message)))
    }
    if let failure = transfer.failure { return transfer.completion(.failure(failure)) }
    transfer.completion(
      .success((Self.status(task), String(decoding: transfer.body, as: UTF8.self))))
  }

  private static func status(_ task: URLSessionTask) -> Int {
    (task.response as? HTTPURLResponse)?.statusCode ?? 0
  }
}
