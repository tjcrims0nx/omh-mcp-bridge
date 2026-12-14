import Foundation
import CoreFoundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// MARK: - Transport protocol (for test injection)

public protocol MCPSending: Sendable {
    func post(_ body: Data, sessionID: String?, protocolVersion: String?) async throws -> (Data, Int, [String: String])
}

extension HTTPSClient: MCPSending {}

// MARK: - MCP Client Errors

public enum MCPClientError: Error {
    case notInitialized
    case transportError(Error)
    case protocolError(String)
    case cancelled
}

// MARK: - JSON helpers (avoid Codable existential issues in Swift 5.9)

func makeRequestBody(method: String, id: Int? = nil, params: [String: Any]? = nil) throws -> Data {
    var body: [String: Any] = ["jsonrpc": "2.0", "method": method]
    if let id { body["id"] = id }
    if let params { body["params"] = params }
    return try JSONSerialization.data(withJSONObject: body)
}

private func matchesResponseID(_ value: Any?, expected: Int) -> Bool {
    guard let number = value as? NSNumber,
          CFGetTypeID(number) != CFBooleanGetTypeID() else { return false }
    return number.compare(NSNumber(value: expected)) == .orderedSame
}

func parseResponse(_ data: Data, expectedID: Int) throws -> (result: [String: Any]?, error: (code: Int, message: String)?) {
    guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        throw MCPClientError.protocolError("Invalid JSON response")
    }
    guard obj["jsonrpc"] as? String == "2.0",
          matchesResponseID(obj["id"], expected: expectedID),
          obj["method"] == nil,
          (obj["result"] != nil) != (obj["error"] != nil) else {
        throw MCPClientError.protocolError("Invalid or mismatched JSON-RPC response")
    }
    if let err = obj["error"] as? [String: Any] {
        let code = err["code"] as? Int ?? -1
        let message = err["message"] as? String ?? "Unknown error"
        return (nil, (code, message))
    }
    guard let result = obj["result"] as? [String: Any] else {
        throw MCPClientError.protocolError("Invalid JSON-RPC result")
    }
    return (result, nil)
}

/// Case-insensitive header lookup. HTTPSClient lowercases keys, but injected
/// transports may use arbitrary casing (for example "Content-Type").
func headerValue(_ headers: [String: String], _ name: String) -> String? {
    let target = name.lowercased()
    for (key, value) in headers where key.lowercased() == target {
        return value
    }
    return nil
}

// MARK: - MCP Client

public actor MCPClient {
    private let transport: any MCPSending
    private var nextId: Int = 1
    private var sessionID: String?
    private var protocolVersion: String?
    private var initialized: Bool = false
    private var lifecycle = UUID()

    private func requireCurrent(_ generation: UUID) throws {
        guard lifecycle == generation else { throw MCPClientError.cancelled }
        try Task.checkCancellation()
    }
    private var clientName: String = "omh-mcp-ios"
    private var clientVersion: String = "0.1.0"

    public init(transport: any MCPSending) {
        self.transport = transport
    }

    private func nextRequestId() -> Int {
        let id = nextId
        nextId += 1
        return id
    }

    private func parseTransportBody(_ body: Data, headers: [String: String], expectedID: Int) throws -> (result: [String: Any]?, error: (code: Int, message: String)?) {
        // Streamable HTTP servers may answer with an SSE stream. Only parse
        // it as SSE when the response says so; plain JSON keeps the old path.
        if let contentType = headerValue(headers, "content-type"),
           contentType.lowercased().contains("text/event-stream") {
            let matching = SSEParser.parse(body).compactMap { payload -> Data? in
                let data = Data(payload.utf8)
                guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      obj["method"] == nil, matchesResponseID(obj["id"], expected: expectedID) else { return nil }
                return data
            }
            guard matching.count == 1, let payload = matching.first else {
                throw MCPClientError.protocolError("Missing or duplicate JSON-RPC response")
            }
            return try parseResponse(payload, expectedID: expectedID)
        }
        return try parseResponse(body, expectedID: expectedID)
    }

    /// Sends a request and applies MCP status semantics.
    ///
    /// A 404 for a request that actually carried a session means the server
    /// dropped that session. Clear the stale state, re-initialize, and retry
    /// the original request exactly once. `allowSessionRecovery` is false for
    /// the initialize request itself and for the single retry so recovery can
    /// never recurse.
    private func send(_ data: Data, expectedID: Int, allowSessionRecovery: Bool = true) async throws -> (result: [String: Any]?, error: (code: Int, message: String)?) {
        let generation = lifecycle
        do {
            try requireCurrent(generation)
            let requestSessionID = sessionID
            let (body, status, headers) = try await transport.post(data, sessionID: requestSessionID, protocolVersion: protocolVersion)
            try requireCurrent(generation)
            guard sessionID == requestSessionID else { throw MCPClientError.cancelled }
            if status == 401 || status == 403 { throw MCPClientError.transportError(MCPTransportError.authRequired) }
            if status == 404 && requestSessionID != nil {
                guard allowSessionRecovery else {
                    throw MCPClientError.transportError(MCPTransportError.httpStatus(status))
                }
                sessionID = nil
                protocolVersion = nil
                initialized = false
                try await initializeSession(generation: generation, clientName: clientName, clientVersion: clientVersion)
                try requireCurrent(generation)
                return try await send(data, expectedID: expectedID, allowSessionRecovery: false)
            }
            guard (200..<300).contains(status) else {
                throw MCPClientError.transportError(MCPTransportError.httpStatus(status))
            }
            let response = try parseTransportBody(body, headers: headers, expectedID: expectedID)
            if response.error == nil, let sid = headerValue(headers, "mcp-session-id") { sessionID = sid }
            return response
        } catch let e as MCPClientError {
            throw e
        } catch is CancellationError {
            throw MCPClientError.cancelled
        } catch let error as URLError where error.code == .cancelled {
            throw MCPClientError.cancelled
        } catch {
            if Task.isCancelled || lifecycle != generation { throw MCPClientError.cancelled }
            throw MCPClientError.transportError(error)
        }
    }

    private func sendNotification(_ method: String) async throws {
        let generation = lifecycle
        do {
            try requireCurrent(generation)
            let body = try makeRequestBody(method: method)
            let (_, status, _) = try await transport.post(body, sessionID: sessionID, protocolVersion: protocolVersion)
            try requireCurrent(generation)
            if status == 401 || status == 403 { throw MCPClientError.transportError(MCPTransportError.authRequired) }
            guard (200..<300).contains(status) else {
                throw MCPClientError.transportError(MCPTransportError.httpStatus(status))
            }
        } catch let error as MCPClientError {
            throw error
        } catch is CancellationError {
            throw MCPClientError.cancelled
        } catch let error as URLError where error.code == .cancelled {
            throw MCPClientError.cancelled
        } catch {
            if Task.isCancelled || lifecycle != generation { throw MCPClientError.cancelled }
            throw MCPClientError.transportError(error)
        }
    }

    // MARK: Public API

    public func initialize(clientName: String = "omh-mcp-ios", clientVersion: String = "0.1.0") async throws {
        lifecycle = UUID()
        try await initializeSession(generation: lifecycle, clientName: clientName, clientVersion: clientVersion)
    }

    private func initializeSession(generation: UUID, clientName: String, clientVersion: String) async throws {
        try requireCurrent(generation)
        initialized = false
        sessionID = nil
        protocolVersion = nil
        self.clientName = clientName
        self.clientVersion = clientVersion
        let id = nextRequestId()
        let params: [String: Any] = [
            "protocolVersion": "2025-06-18",
            "capabilities": [String: Any](),
            "clientInfo": ["name": clientName, "version": clientVersion]
        ]
        let data = try makeRequestBody(method: "initialize", id: id, params: params)
        // initialize must not enter the 404 recovery path: if a stale session
        // causes a failure here, recursing would loop forever.
        let (result, error) = try await send(data, expectedID: id, allowSessionRecovery: false)
        try requireCurrent(generation)
        if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
        if let result, let pv = result["protocolVersion"] as? String { protocolVersion = pv }
        do {
            try await sendNotification("notifications/initialized")
            try requireCurrent(generation)
            initialized = true
        } catch {
            if lifecycle == generation {
                sessionID = nil
                protocolVersion = nil
            }
            throw error
        }
    }

    public func listTools() async throws -> [[String: Any]] {
        guard initialized else { throw MCPClientError.notInitialized }
        var allTools: [[String: Any]] = []
        var cursor: String? = nil
        repeat {
            let id = nextRequestId()
            var params: [String: Any] = [:]
            if let cursor { params["cursor"] = cursor }
            let data = try makeRequestBody(method: "tools/list", id: id, params: params.isEmpty ? nil : params)
            let (result, error) = try await send(data, expectedID: id)
            if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
            if let result {
                if let tools = result["tools"] as? [[String: Any]] {
                    allTools.append(contentsOf: tools)
                }
                cursor = result["nextCursor"] as? String
            } else {
                cursor = nil
            }
        } while cursor != nil
        return allTools
    }

    public func callTool(name: String, arguments: [String: Any] = [:]) async throws -> [String: Any] {
        guard initialized else { throw MCPClientError.notInitialized }
        let id = nextRequestId()
        let data = try makeRequestBody(method: "tools/call", id: id, params: ["name": name, "arguments": arguments])
        let (result, error) = try await send(data, expectedID: id)
        if let error { throw MCPClientError.protocolError("RPC error \(error.code): \(error.message)") }
        guard let result else { throw MCPClientError.protocolError("No result in response") }
        return result
    }

    public func close() {
        lifecycle = UUID()
        initialized = false
        protocolVersion = nil
        sessionID = nil
    }
}
