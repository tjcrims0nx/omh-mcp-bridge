package omhmcp

import org.json.JSONArray
import org.json.JSONObject

/** Result of one HTTP POST from the transport layer. */
class SendResponse(
    val status: Int,
    val body: ByteArray,
    val headers: Map<String, String>,
) {
    /** Case-insensitive header lookup. */
    fun header(name: String): String? {
        val target = name.lowercase()
        for ((key, value) in headers) {
            if (key.lowercase() == target) return value
        }
        return null
    }

    override fun toString(): String =
        "SendResponse(status=$status, body=${body.size}B, headers=$headers)"
}

/**
 * Transport abstraction used by [McpClient]. Swap in fakes for tests; the
 * production implementation is [HttpsTransport].
 */
interface McpSending {
    fun send(body: ByteArray, sessionID: String?, protocolVersion: String?): SendResponse
}

const val MCP_PROTOCOL_VERSION = "2025-06-18"
const val MCP_CLIENT_NAME = "omh-mcp-android"
const val MCP_CLIENT_VERSION = "0.1.0"

/**
 * Minimal MCP client: initialize handshake, tools/list (with pagination),
 * and tools/call. JSON-RPC 2.0 over an [McpSending] transport.
 *
 * Behavior at parity with the Swift/JS clients:
 * - 401/403 -> [AuthError]
 * - 404 while holding a session -> drop session, re-initialize, retry once
 * - cancellation via [Thread.interrupted] checks
 */
class McpClient(private val sending: McpSending) {

    /** Current MCP session id, captured from `Mcp-Session-Id` response
     *  headers (case-insensitive). Reused on subsequent requests. */
    @Volatile
    var sessionId: String? = null
        private set

    private val rpc = JsonRpcSession()

    // ---- public API ----

    /** Performs the `initialize` request + `notifications/initialized`. */
    fun initialize(): JSONObject {
        val params = JSONObject()
        params.put("protocolVersion", MCP_PROTOCOL_VERSION)
        params.put("capabilities", JSONObject())
        val clientInfo = JSONObject()
        clientInfo.put("name", MCP_CLIENT_NAME)
        clientInfo.put("version", MCP_CLIENT_VERSION)
        params.put("clientInfo", clientInfo)

        val result = request("initialize", params)
        sendNotification("notifications/initialized")
        return result
    }

    /** Fetches the full tool list, following `nextCursor` pagination. */
    fun listTools(): MutableList<JSONObject> {
        val tools = mutableListOf<JSONObject>()
        var cursor: String? = null
        while (true) {
            checkCancelled()
            val params = JSONObject()
            if (cursor != null) params.put("cursor", cursor)
            val result = withSessionRetry { request("tools/list", params) }
            val page = result.optJSONArray("tools") ?: JSONArray()
            for (i in 0 until page.length()) {
                val item = page.opt(i)
                if (item is JSONObject) tools.add(item)
            }
            val next = result.opt("nextCursor")
            cursor = if (next is String && next.isNotEmpty()) next else null
            if (cursor == null) return tools
        }
    }

    /** Calls a single tool and returns its `result` object. */
    fun callTool(name: String, arguments: JSONObject): JSONObject {
        checkCancelled()
        val params = JSONObject()
        params.put("name", name)
        params.put("arguments", arguments)
        return withSessionRetry { request("tools/call", params) }
    }

    /** Sends a bare JSON-RPC notification (no `id`). */
    fun sendNotification(method: String, params: JSONObject? = null) {
        checkCancelled()
        val body = rpc.buildNotification(method, params)
        val resp = sending.send(body.toByteArray(Charsets.UTF_8), sessionId, MCP_PROTOCOL_VERSION)
        checkCancelled()
        checkStatus(resp)
    }

    /**
     * Sends a single JSON-RPC request and returns its `result` object.
     * Public so tests can drive correlation directly.
     */
    fun request(method: String, params: JSONObject?): JSONObject {
        checkCancelled()
        val (id, body) = rpc.beginRequest(method, params)
        try {
            val resp = sending.send(body.toByteArray(Charsets.UTF_8), sessionId, MCP_PROTOCOL_VERSION)
            checkCancelled()
            checkStatus(resp)
            captureSessionId(resp)
            if (!routeBody(resp)) {
                throw InvalidResponseError("Response did not contain a JSON-RPC reply with id $id")
            }
            val message = rpc.awaitResult(id, RESULT_TIMEOUT_MS)
            if (message.has("error")) {
                val err = message.getJSONObject("error")
                throw JsonRpcError(
                    err.optInt("code", 0),
                    err.optString("message", ""),
                    err.optJSONObject("data"),
                )
            }
            return message.optJSONObject("result") ?: JSONObject()
        } catch (e: Exception) {
            rpc.discard(id)
            throw e
        }
    }

    // ---- internals ----

    /** 404 with a live session: drop it, re-initialize, retry once. */
    private fun withSessionRetry(block: () -> JSONObject): JSONObject {
        return try {
            block()
        } catch (e: HttpStatusError) {
            if (e.status == 404 && sessionId != null) {
                sessionId = null
                initialize()
                block()
            } else {
                throw e
            }
        }
    }

    private fun checkStatus(resp: SendResponse) {
        when (resp.status) {
            401, 403 -> throw AuthError(resp.status)
            in 200..299 -> Unit
            else -> throw HttpStatusError(resp.status)
        }
    }

    private fun captureSessionId(resp: SendResponse) {
        val sid = resp.header("Mcp-Session-Id")
        if (!sid.isNullOrEmpty()) sessionId = sid
    }

    /** Routes the response body (plain JSON or SSE) into the JSON-RPC session. */
    private fun routeBody(resp: SendResponse): Boolean {
        val text = String(resp.body, Charsets.UTF_8)
        if (text.isBlank()) return false
        val contentType = resp.header("Content-Type")?.lowercase() ?: ""
        return if (contentType.contains("text/event-stream")) {
            SseParser.parseFrames(text).any { frame -> rpc.routeResponse(frame) }
        } else {
            rpc.routeResponse(text)
        }
    }

    private fun checkCancelled() {
        if (Thread.interrupted()) throw InterruptedException("MCP client call cancelled")
    }

    private companion object {
        const val RESULT_TIMEOUT_MS = 30_000L
    }
}