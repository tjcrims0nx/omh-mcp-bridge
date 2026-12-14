import XCTest
@testable import OMHMCP

/// Simple response record for scripted transport.
struct MockResponse {
    let body: Data
    let status: Int
    let headers: [String: String]
}

/// Scripted transport that returns pre-defined responses for testing.
final class ScriptedTransport: MCPSending, @unchecked Sendable {
    var responses: [MockResponse] = []
    var callIndex = 0
    var sentBodies: [Data] = []
    var sentSessionIDs: [String?] = []

    func post(_ body: Data, sessionID: String?, protocolVersion: String?) async throws -> (Data, Int, [String: String]) {
        sentBodies.append(body)
        sentSessionIDs.append(sessionID)
        guard callIndex < responses.count else {
            throw MCPTransportError.invalidResponse
        }
        let r = responses[callIndex]
        callIndex += 1
        return (r.body, r.status, r.headers)
    }
}

/// Holds a response at an actual suspension point until the test releases it.
private actor GatedResponseTransport: MCPSending {
    let started: XCTestExpectation
    private var continuation: CheckedContinuation<(Data, Int, [String: String]), Error>?
    init(started: XCTestExpectation) { self.started = started }

    func post(_ body: Data, sessionID: String?, protocolVersion: String?) async throws -> (Data, Int, [String: String]) {
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            started.fulfill()
        }
    }

    func release() {
        continuation?.resume(returning: (makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]), 200, ["mcp-session-id": "late"]))
        continuation = nil
    }
}

func makeJSON(_ obj: [String: Any]) -> Data {
    return try! JSONSerialization.data(withJSONObject: obj)
}

final class MCPClientTests: XCTestCase {
    func testInitializeHandshake() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18", "capabilities": [:], "serverInfo": ["name": "test", "version": "0.1"]]]),
            status: 200,
            headers: ["mcp-session-id": "sess-abc-123"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))

        let client = MCPClient(transport: transport)
        try await client.initialize()

        let firstBody = try JSONSerialization.jsonObject(with: transport.sentBodies[0]) as! [String: Any]
        XCTAssertEqual(firstBody["method"] as? String, "initialize")
        XCTAssertEqual(firstBody["jsonrpc"] as? String, "2.0")
        XCTAssertNotNil(firstBody["id"])

        let secondBody = try JSONSerialization.jsonObject(with: transport.sentBodies[1]) as! [String: Any]
        XCTAssertEqual(secondBody["method"] as? String, "notifications/initialized")
        XCTAssertNil(secondBody["id"], "Notification should have no id")
    }

    func testSessionIdCapturedAndReused() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "sess-xyz-789"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": []]]),
            status: 200, headers: [:]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        _ = try await client.listTools()
        XCTAssertEqual(transport.sentBodies.count, 3)
    }

    func testListToolsConsumesSDKStyleSSEResponse() async throws {
        // A Streamable HTTP SDK server answers POSTs with text/event-stream,
        // including parameters such as charset and CRLF line endings.
        let initJSON = String(data: makeJSON([
            "jsonrpc": "2.0", "id": 1,
            "result": ["protocolVersion": "2025-06-18"]
        ]), encoding: .utf8)!
        let initSSE = "event: message\r\ndata: \(initJSON)\r\n\r\n"

        let toolsJSON = String(data: makeJSON([
            "jsonrpc": "2.0", "id": 2,
            "result": ["tools": [["name": "sse-tool", "description": "from SSE"]]]
        ]), encoding: .utf8)!
        let toolsSSE = "event: message\r\ndata: \(toolsJSON)\r\n\r\n"

        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: Data(initSSE.utf8), status: 200,
            headers: ["Content-Type": "text/event-stream; charset=utf-8", "Mcp-Session-Id": "sse-sess"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: Data(toolsSSE.utf8), status: 200,
            headers: ["Content-Type": "text/event-stream; charset=utf-8"]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        let tools = try await client.listTools()

        XCTAssertEqual(tools.count, 1)
        XCTAssertEqual(tools.first?["name"] as? String, "sse-tool")
        XCTAssertEqual(transport.sentSessionIDs[2], "sse-sess")
    }

    func testListToolsPaginatesNextCursor() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "s1"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": [["name": "tool1", "description": "d1"]], "nextCursor": "page2"]]),
            status: 200, headers: [:]
        ))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 3, "result": ["tools": [["name": "tool2", "description": "d2"]]]]),
            status: 200, headers: [:]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        let tools = try await client.listTools()
        XCTAssertEqual(tools.count, 2)
    }

    func test401ThrowsAuthRequired() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 401, headers: [:]))

        let client = MCPClient(transport: transport)
        do {
            try await client.initialize()
            XCTFail("Should have thrown")
        } catch let e as MCPClientError {
            if case .transportError = e { /* expected */ }
            else { XCTFail("Wrong error type: \(e)") }
        }
    }

    func test404WithSessionTriggersReinit() async throws {
        let transport = ScriptedTransport()
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "old-sess"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 404, headers: [:]))
        // Fresh initialize after the stale session is dropped.
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 3, "result": ["protocolVersion": "2025-06-18"]]),
            status: 200, headers: ["mcp-session-id": "new-sess"]
        ))
        transport.responses.append(MockResponse(body: Data("{}".utf8), status: 200, headers: [:]))
        transport.responses.append(MockResponse(
            body: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": [["name": "tool-after-retry", "description": "ok"]]]]),
            status: 200, headers: [:]
        ))

        let client = MCPClient(transport: transport)
        try await client.initialize()
        let tools = try await client.listTools()

        XCTAssertEqual(tools.count, 1)
        XCTAssertEqual(tools.first?["name"] as? String, "tool-after-retry")

        // init, initialized, tools/list(404), init, initialized, tools/list(retry)
        XCTAssertEqual(transport.sentBodies.count, 6)
        XCTAssertEqual(transport.sentSessionIDs[2], "old-sess")
        XCTAssertNil(transport.sentSessionIDs[3], "Fresh initialize must not reuse stale session")
        XCTAssertEqual(transport.sentSessionIDs[5], "new-sess", "Retry must carry the new session")

        let retried = try JSONSerialization.jsonObject(with: transport.sentBodies[5]) as! [String: Any]
        XCTAssertEqual(retried["method"] as? String, "tools/list")
        XCTAssertEqual(retried["id"] as? Int, 2, "Retry must re-send the original request body")
    }

    func testNotInitializedThrows() async throws {
        let transport = ScriptedTransport()
        let client = MCPClient(transport: transport)
        do {
            _ = try await client.listTools()
            XCTFail("Should have thrown")
        } catch let e as MCPClientError {
            if case .notInitialized = e { /* expected */ }
            else { XCTFail("Wrong error: \(e)") }
        }
    }

    func testMismatchedAndMalformedResponseIDsRejected() async throws {
        for id: Any in [999, "1", true, NSNull(), 1.5] {
            let transport = ScriptedTransport()
            transport.responses = [MockResponse(
                body: makeJSON(["jsonrpc": "2.0", "id": id, "result": ["protocolVersion": "2025-06-18"]]),
                status: 200, headers: ["mcp-session-id": "untrusted"])]
            let client = MCPClient(transport: transport)
            do {
                try await client.initialize()
                XCTFail("Accepted invalid response ID")
            } catch MCPClientError.protocolError(_) {}
            XCTAssertEqual(transport.sentBodies.count, 1)
        }
    }

    func testSSESelectsCorrelatedResponseRatherThanLastPayload() async throws {
        let transport = ScriptedTransport()
        let good = String(data: makeJSON(["jsonrpc": "2.0", "id": 2, "result": ["tools": [["name": "expected"]]]]), encoding: .utf8)!
        let other = String(data: makeJSON(["jsonrpc": "2.0", "id": 99, "result": ["tools": [["name": "unrelated"]]]]), encoding: .utf8)!
        transport.responses = [
            MockResponse(body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]), status: 200, headers: [:]),
            MockResponse(body: Data(), status: 202, headers: [:]),
            MockResponse(body: Data("data: \(good)\n\ndata: \(other)\n\n".utf8), status: 200, headers: ["content-type": "text/event-stream"])
        ]
        let client = MCPClient(transport: transport)
        try await client.initialize()
        let tools = try await client.listTools()
        XCTAssertEqual(tools.first?["name"] as? String, "expected")
    }

    func testSSEDuplicateAndMissingCorrelationRejected() async throws {
        for ids in [[2, 2], [98, 99]] {
            let transport = ScriptedTransport()
            let stream = ids.map { id in
                let json = String(data: makeJSON(["jsonrpc": "2.0", "id": id, "result": ["tools": []]]), encoding: .utf8)!
                return "data: \(json)\n\n"
            }.joined()
            transport.responses = [
                MockResponse(body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]), status: 200, headers: [:]),
                MockResponse(body: Data(), status: 202, headers: [:]),
                MockResponse(body: Data(stream.utf8), status: 200, headers: ["content-type": "text/event-stream"])
            ]
            let client = MCPClient(transport: transport)
            try await client.initialize()
            do {
                _ = try await client.listTools()
                XCTFail("Expected correlation failure")
            } catch MCPClientError.protocolError(_) {}
        }
    }

    func testFailedInitializationNotificationLeavesClientUninitialized() async throws {
        for status in [401, 403, 404, 500] {
            let transport = ScriptedTransport()
            transport.responses = [
                MockResponse(body: makeJSON(["jsonrpc": "2.0", "id": 1, "result": ["protocolVersion": "2025-06-18"]]), status: 200, headers: ["mcp-session-id": "initial"]),
                MockResponse(body: Data(), status: status, headers: [:])
            ]
            let client = MCPClient(transport: transport)
            do {
                try await client.initialize()
                XCTFail("Accepted failed initialization notification")
            } catch MCPClientError.transportError(let error) {
                guard let transportError = error as? MCPTransportError else {
                    XCTFail("Unexpected underlying error")
                    continue
                }
                switch transportError {
                case .authRequired: XCTAssertTrue(status == 401 || status == 403)
                case .httpStatus(let actual): XCTAssertEqual(actual, status)
                default: XCTFail("Unexpected error: \(transportError)")
                }
            }
            do {
                _ = try await client.listTools()
                XCTFail("Client must remain uninitialized")
            } catch MCPClientError.notInitialized {}
            XCTAssertEqual(transport.sentBodies.count, 2)
        }
    }

    func testCloseDuringInitializeRejectsLateResponse() async throws {
        let started = expectation(description: "initialize suspended")
        let transport = GatedResponseTransport(started: started)
        let client = MCPClient(transport: transport)
        let operation = Task { try await client.initialize() }
        await fulfillment(of: [started], timeout: 5)
        await client.close()
        await transport.release()
        do {
            try await operation.value
            XCTFail("Closed client accepted a late response")
        } catch MCPClientError.cancelled {}
        do {
            _ = try await client.listTools()
            XCTFail("Closed client became initialized")
        } catch MCPClientError.notInitialized {}
    }

    func testCancelledTaskRejectsLateResponse() async throws {
        let started = expectation(description: "request suspended")
        let transport = GatedResponseTransport(started: started)
        let client = MCPClient(transport: transport)
        let operation = Task { try await client.initialize() }
        await fulfillment(of: [started], timeout: 5)
        operation.cancel()
        await transport.release()
        do {
            try await operation.value
            XCTFail("Cancelled client accepted a response")
        } catch MCPClientError.cancelled {}
    }

}
