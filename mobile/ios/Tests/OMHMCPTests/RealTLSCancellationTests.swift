#if targetEnvironment(simulator)
import Foundation
import XCTest
@testable import OMHMCP

final class RealTLSCancellationTests: XCTestCase {
    private let token = "instrumentation-fixture"
    private let body = Data("{}".utf8)

    private func client(_ path: String, token: String? = nil) throws -> HTTPSClient {
        try HTTPSClient(endpoint: XCTUnwrap(URL(string: "https://127.0.0.1:18443/" + path)), token: token ?? self.token)
    }

    func testFixtureAcceptsOnlyItsSyntheticCredential() async throws {
        let unauthorized = try await client("check", token: "incorrect-fixture-token").post(body)
        XCTAssertEqual(unauthorized.1, 401)
        let authorized = try await client("check").post(body)
        XCTAssertEqual(authorized.1, 200)
    }

    func testCancelsWhileRealTLSResponseIsPendingThenReconnects() async throws {
        let slow = try client("slow")
        let probe = try client("pending")
        let payload = body
        let request = Task { try await slow.post(payload) }
        defer { request.cancel() }
        var pending = false
        for _ in 0..<80 {
            let response = try await probe.post(payload)
            pending = response.1 == 200
            if pending { break }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertTrue(pending, "TLS fixture must receive the slow request before cancellation")
        let start = ProcessInfo.processInfo.systemUptime
        request.cancel()
        do {
            _ = try await request.value
            XCTFail("Interrupted TLS request unexpectedly returned")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .cancelled)
        } catch is CancellationError {
            // Foundation may use this equivalent error on some runtimes.
        }
        XCTAssertLessThan(ProcessInfo.processInfo.systemUptime - start, 3)
        let stillPending = try await probe.post(payload)
        XCTAssertEqual(stillPending.1, 200, "Server has not yet released the reply")
        let healthy = try await client("check").post(payload)
        XCTAssertEqual(healthy.1, 200)
        _ = try await client("release").post(payload)
    }
}
#endif
