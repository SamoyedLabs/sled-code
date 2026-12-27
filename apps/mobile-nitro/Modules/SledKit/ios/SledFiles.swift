internal import CoreImage
internal import Foundation
internal import ImageIO
internal import NitroModules
internal import UIKit
internal import UniformTypeIdentifiers

/// File work for HybridSledKit. The asynchronous methods run on `queue`, in call order, so an append
/// that JavaScript does not await still lands after the one before it.
enum SledFiles {
  static let queue = DispatchQueue(label: "sled.files", qos: .userInitiated)

  /// NSError's description lists its userInfo, which can hold URLs with tokens; JavaScript gets the
  /// readable sentence only.
  static func readable<T>(_ work: () throws -> T) throws -> T {
    do {
      return try work()
    } catch let error as RuntimeError {
      throw error
    } catch {
      throw RuntimeError(error.localizedDescription)
    }
  }

  static func directory(_ directory: FileManager.SearchPathDirectory) throws -> String {
    try readable {
      try FileManager.default
        .url(for: directory, in: .userDomainMask, appropriateFor: nil, create: true).path
    }
  }

  static func info(_ path: String) -> SledFileInfo {
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory) else {
      return SledFileInfo(exists: false, isDirectory: false, size: 0)
    }
    let attributes = try? FileManager.default.attributesOfItem(atPath: path)
    let size = isDirectory.boolValue ? 0 : (attributes?[.size] as? NSNumber)?.doubleValue ?? 0
    return SledFileInfo(exists: true, isDirectory: isDirectory.boolValue, size: size)
  }

  static func list(_ path: String) throws -> [String] {
    try readable {
      do {
        return try FileManager.default.contentsOfDirectory(atPath: path)
      } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
        return []
      }
    }
  }

  static func createDirectory(_ path: String) throws {
    try readable {
      try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
    }
  }

  static func delete(_ path: String) throws {
    try readable {
      do {
        try FileManager.default.removeItem(atPath: path)
      } catch let error as CocoaError where error.code == .fileNoSuchFile {
      }
    }
  }

  static func createParent(of path: String) throws {
    try createDirectory((path as NSString).deletingLastPathComponent)
  }

  /// Copies beside the destination and renames over it, so a failed copy leaves the old file.
  static func copy(_ from: String, to: String) throws {
    try readable {
      try createParent(of: to)
      let part = "\(to).\(UUID().uuidString).part"
      do {
        try FileManager.default.copyItem(atPath: from, toPath: part)
        try replace(to, with: part)
      } catch {
        try? FileManager.default.removeItem(atPath: part)
        throw error
      }
    }
  }

  static func move(_ from: String, to: String) throws {
    try readable {
      try createParent(of: to)
      if rename(from, to) == 0 { return }
      // Another volume, or an existing directory: both need more than a rename.
      try copy(from, to: to)
      try FileManager.default.removeItem(atPath: from)
    }
  }

  private static func replace(_ path: String, with part: String) throws {
    if rename(part, path) == 0 { return }
    try FileManager.default.removeItem(atPath: path)
    try FileManager.default.moveItem(atPath: part, toPath: path)
  }

  static func read(_ path: String) throws -> Data {
    try readable { try Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe) }
  }

  static func read(_ path: String, offset: Double, length: Double) throws -> Data {
    guard let start = UInt64(exactly: offset), let count = Int(exactly: length), count >= 0 else {
      throw RuntimeError("Invalid file range")
    }
    return try readable {
      let handle = try FileHandle(forReadingFrom: URL(fileURLWithPath: path))
      defer { try? handle.close() }
      try handle.seek(toOffset: start)
      return try handle.read(upToCount: count) ?? Data()
    }
  }

  /// Nil only when the file does not exist, so a file that cannot be read is not taken for a new one.
  static func readText(_ path: String) throws -> String? {
    guard FileManager.default.fileExists(atPath: path) else { return nil }
    return try readable { try String(contentsOfFile: path, encoding: .utf8) }
  }

  static func write(_ data: Data, to path: String) throws {
    try readable {
      try createParent(of: path)
      try data.write(to: URL(fileURLWithPath: path), options: .atomic)
    }
  }

  static func append(_ data: Data, to path: String) throws {
    try readable {
      try createParent(of: path)
      let descriptor = open(path, O_WRONLY | O_APPEND | O_CREAT, 0o644)
      guard descriptor >= 0 else { throw RuntimeError(String(cString: strerror(errno))) }
      let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
      defer { try? handle.close() }
      try handle.write(contentsOf: data)
    }
  }

  static func resizeImage(_ from: String, to: String, maxEdge: Double, quality: Double) throws
    -> String
  {
    guard
      let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: from) as CFURL, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
      let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue
    else { throw RuntimeError("The image could not be read") }
    let edge = max(1, min(maxEdge > 0 ? maxEdge : .infinity, max(width, height)))
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: Int(edge.rounded()),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      throw RuntimeError("The image could not be read")
    }
    // JPEG has no transparency; without a background it turns black.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let size = CGSize(width: image.width, height: image.height)
    let flattened = [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
      ? UIImage(cgImage: image)
      : UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: size))
        UIImage(cgImage: image).draw(in: CGRect(origin: .zero, size: size))
      }
    guard let data = flattened.jpegData(compressionQuality: min(1, max(0, quality))) else {
      throw RuntimeError("The image could not be written")
    }
    try write(data, to: to)
    return try json(["width": image.width, "height": image.height, "sizeBytes": data.count])
  }

  static func readQrCodes(_ path: String) throws -> [String] {
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: path)) else {
      throw RuntimeError("The image could not be read")
    }
    // Vision's barcode request needs hardware the simulator lacks; Core Image's detector runs on both.
    let detector = CIDetector(
      ofType: CIDetectorTypeQRCode, context: nil,
      options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    return (detector?.features(in: image) ?? []).compactMap {
      ($0 as? CIQRCodeFeature)?.messageString
    }
  }

  static func json(_ object: [String: Any]) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
  }
}
