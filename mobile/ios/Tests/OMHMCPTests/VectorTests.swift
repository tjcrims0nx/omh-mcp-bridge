import XCTest
@testable import OMHMCP

final class VectorTests: XCTestCase {
    struct Vectors: Decodable {
        struct TokenSection: Decodable { let valid: [String]; let invalid: [String] }
        struct URLSection: Decodable { let valid: [String]; let invalid: [String] }
        let tokens: TokenSection
        let urls: URLSection
    }

    func loadVectors() -> Vectors {
        let testFile = URL(fileURLWithPath: #filePath)
        // Navigate: Tests/OMHMCPTests/ -> Tests/ -> mobile/ios/ -> mobile/ -> root
        let repoRoot = testFile
            .deletingLastPathComponent() // OMHMCPTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // mobile
            .deletingLastPathComponent() // root
        let vectorsURL = repoRoot.appendingPathComponent("test-vectors/tokens.json")
        let data = try! Data(contentsOf: vectorsURL)
        return try! JSONDecoder().decode(Vectors.self, from: data)
    }

    func testValidTokensAccepted() {
        let v = loadVectors()
        for token in v.tokens.valid {
            XCTAssertTrue(isValidToken(token), "Token should be valid: \(token.unicodeScalars.map { String(format: "U+%04X", $0.value) }.joined(separator: " "))")
        }
    }

    func testInvalidTokensRejected() {
        let v = loadVectors()
        for token in v.tokens.invalid {
            XCTAssertFalse(isValidToken(token), "Token should be invalid: \(token.unicodeScalars.map { String(format: "U+%04X", $0.value) }.joined(separator: " "))")
        }
    }

    func testValidURLsAccepted() {
        let v = loadVectors()
        for urlStr in v.urls.valid {
            let url = URL(string: urlStr)!
            XCTAssertTrue(isValidEndpoint(url), "URL should be valid: \(urlStr)")
        }
    }

    func testInvalidURLsRejected() {
        let v = loadVectors()
        for urlStr in v.urls.invalid {
            guard let url = URL(string: urlStr) else { continue } // unparseable = correctly invalid
            XCTAssertFalse(isValidEndpoint(url), "URL should be invalid: \(urlStr)")
        }
    }

    func testHTTPSClientRejectsInvalidConfig() {
        // Valid config should not throw
        XCTAssertNoThrow(try HTTPSClient(endpoint: URL(string: "https://example.com/mcp")!, token: "good-token"))
        // Invalid token (has space)
        XCTAssertThrowsError(try HTTPSClient(endpoint: URL(string: "https://example.com/mcp")!, token: "bad token"))
        // Invalid URL (http)
        XCTAssertThrowsError(try HTTPSClient(endpoint: URL(string: "http://example.com/mcp")!, token: "good-token"))
        // Invalid URL (has query)
        XCTAssertThrowsError(try HTTPSClient(endpoint: URL(string: "https://example.com/mcp?x=1")!, token: "good-token"))
    }
}
