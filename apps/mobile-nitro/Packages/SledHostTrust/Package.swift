// swift-tools-version: 5.9
import PackageDescription

// One copy for every module that connects to a host, so a key trusted once counts everywhere.
let package = Package(
  name: "SledHostTrust",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [.library(name: "SledHostTrust", targets: ["SledHostTrust"])],
  targets: [.target(name: "SledHostTrust", path: "Sources")]
)
