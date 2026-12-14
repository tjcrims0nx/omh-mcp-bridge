// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "OMHMCP",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "OMHMCP", targets: ["OMHMCP"])],
    targets: [
        .target(name: "OMHMCP"),
        .testTarget(name: "OMHMCPTests", dependencies: ["OMHMCP"], resources: [.copy("Resources/tokens.json")])
    ]
)
