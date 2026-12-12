package omhmcp

import org.json.JSONObject

/**
 * Base class for all errors thrown by the OMH MCP client library.
 * Mirrors the error surface of the Swift client (MCPTransportError) and the
 * JS client, extended with JSON-RPC level errors.
 */
sealed class McpException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** Endpoint URL or auth token failed validation. */
class InvalidConfigurationError(message: String) : McpException(message)

/** Server response was not what the protocol expects. */
class InvalidResponseError(message: String) : McpException(message)

/** Non-2xx HTTP status (401/403 map to [AuthError] instead). */
class HttpStatusError(val status: Int) : McpException("Unexpected HTTP status $status")

/** Server rejected credentials (HTTP 401) or refused authorization (HTTP 403). */
class AuthError(val status: Int) : McpException("Authentication or authorization failed (HTTP $status)")

/** JSON-RPC error object returned inside an otherwise valid HTTP response. */
class JsonRpcError(
    val code: Int,
    val errorMessage: String,
    val data: JSONObject?,
) : McpException("MCP error $code: $errorMessage")