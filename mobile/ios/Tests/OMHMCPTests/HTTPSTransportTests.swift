import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import OMHMCP

/// URLProtocol stub so the real HTTPSClient.post transport path can be
/// exercised without any network access.
final class StubURLProtocol: URLProtocol {
    static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = StubURLProtocol.requestHandler else {
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

/// Controlled URLSession fixture: leave the request in flight and observe
/// URLSession stopping it when the caller cancels.
final class PendingURLProtocol: URLProtocol {
    static var started: XCTestExpectation?
    static var stopped: XCTestExpectation?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { Self.started?.fulfill() }
    override func stopLoading() { Self.stopped?.fulfill() }
}

final class HTTPSTransportTests: XCTestCase {
    private func makeClient(status: Int, headers: [String: String], body: Data) throws -> HTTPSClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        StubURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.url?.absoluteString, "https://example.com/mcp")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-token")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/json, text/event-stream")
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: status,
                httpVersion: "HTTP/1.1",
                headerFields: headers
            )!
            return (response, body)
        }
        return try HTTPSClient(
            endpoint: URL(string: "https://example.com/mcp")!,
            token: "test-token",
            configuration: config
        )
    }

    func testPostReturns404StatusInsteadOfThrowing() async throws {
        let client = try makeClient(
            status: 404,
            headers: ["Content-Type": "application/json", "Mcp-Session-Id": "stale-session"],
            body: Data("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{}}".utf8)
        )
        let (body, status, headers) = try await client.post(
            Data("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}".utf8),
            sessionID: "stale-session",
            protocolVersion: "2025-06-18"
        )
        await client.close()

        XCTAssertEqual(status, 404)
        XCTAssertTrue(String(data: body, encoding: .utf8)!.contains("\"jsonrpc\""))
        XCTAssertEqual(headers["mcp-session-id"], "stale-session")
    }

    func testPostReturns401StatusInsteadOfThrowingAuthRequired() async throws {
        let client = try makeClient(
            status: 401,
            headers: ["Content-Type": "application/json"],
            body: Data("{\"error\":\"unauthorized\"}".utf8)
        )
        let (_, status, _) = try await client.post(Data("{}".utf8))
        await client.close()

        XCTAssertEqual(status, 401)
    }

    func testInFlightURLSessionCancellationIsClassified() async throws {
        let started = expectation(description: "URLSession request started")
        let stopped = expectation(description: "URLSession request stopped")
        PendingURLProtocol.started = started
        PendingURLProtocol.stopped = stopped
        defer {
            PendingURLProtocol.started = nil
            PendingURLProtocol.stopped = nil
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PendingURLProtocol.self]
        config.timeoutIntervalForRequest = 10
        let transport = try HTTPSClient(
            endpoint: URL(string: "https://example.com/mcp")!,
            token: "test-token",
            configuration: config
        )
        let client = MCPClient(transport: transport)
        let operation = Task { try await client.initialize() }
        await fulfillment(of: [started], timeout: 5)
        operation.cancel()
        do {
            try await operation.value
            XCTFail("Cancelled request completed")
        } catch MCPClientError.cancelled {}
        await fulfillment(of: [stopped], timeout: 5)
        await transport.close()
    }
}