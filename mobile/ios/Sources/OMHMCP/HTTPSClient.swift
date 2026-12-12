import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum MCPTransportError: Error {
    case invalidConfiguration, invalidResponse, authRequired, httpStatus(Int)
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Explicit ECMAScript WhiteSpace + LineTerminator set for token validation.
/// Matches the shared test-vectors/tokens.json semantics exactly.
/// Does NOT trust Swift's isWhitespace — uses the explicit codepoint set.
public func isValidToken(_ token: String) -> Bool {
    guard !token.isEmpty else { return false }
    let ecmaWhitespace: Set<UInt32> = [
        0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20,
        0xA0, 0x1680,
        0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
        0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A,
        0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF
    ]
    for scalar in token.unicodeScalars {
        let v = scalar.value
        if v < 0x20 { return false }                            // C0 controls (BEL, tab, newline, etc.)
        if v == 0x7F { return false }                           // DEL
        if ecmaWhitespace.contains(v) { return false }          // Unicode whitespace (NBSP, LSEP, etc.)
    }
    return true
}

/// Validate endpoint URL: https only, host present, no userinfo/query/fragment.
public func isValidEndpoint(_ url: URL) -> Bool {
    guard url.scheme == "https",
          url.host != nil,
          url.user == nil, url.password == nil,
          url.query == nil, url.fragment == nil
    else { return false }
    return true
}

public actor HTTPSClient {
    private let endpoint: URL
    private let token: String
    private let session: URLSession

    public init(endpoint: URL, token: String) throws {
        guard isValidEndpoint(endpoint), isValidToken(token) else {
            throw MCPTransportError.invalidConfiguration
        }
        self.endpoint = endpoint
        self.token = token
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 30
        self.session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }

    /// Internal test hook: build the same transport with an injected
    /// URLSessionConfiguration (for example, one carrying URLProtocol stubs).
    /// Endpoint/token validation is identical to the public initializer.
    init(endpoint: URL, token: String, configuration: URLSessionConfiguration) throws {
        guard isValidEndpoint(endpoint), isValidToken(token) else {
            throw MCPTransportError.invalidConfiguration
        }
        self.endpoint = endpoint
        self.token = token
        self.session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
    }

    /// Transport primitive only; trusted host must authorize before sending.
    /// Returns (body, statusCode, lowercase-header-map) for every HTTP status,
    /// including 401/403/404, so the caller can apply protocol semantics.
    /// Only transport-level failures (network errors, non-HTTP responses) throw.
    public func post(_ body: Data, sessionID: String? = nil, protocolVersion: String? = nil) async throws -> (Data, Int, [String: String]) {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        if let sessionID { request.setValue(sessionID, forHTTPHeaderField: "Mcp-Session-Id") }
        if let protocolVersion { request.setValue(protocolVersion, forHTTPHeaderField: "MCP-Protocol-Version") }

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw MCPTransportError.invalidResponse }

        let status = http.statusCode
        var headers: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            if let k = key as? String, let v = value as? String {
                headers[k.lowercased()] = v
            }
        }

        return (data, status, headers)
    }

    public func close() { session.invalidateAndCancel() }
}
