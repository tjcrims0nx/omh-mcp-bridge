package omhmcp

import org.json.JSONObject

/** Canned response directives for [ScriptedTransport]. */
sealed class Canned {
    abstract val headers: Map<String, String>

    /** HTTP 200 with a JSON-RPC `result` (id filled from the request). */
    data class Ok(val result: JSONObject, override val headers: Map<String, String> = emptyMap()) : Canned()

    /** HTTP 200 with a JSON-RPC `error` object (id filled from the request). */
    data class Err(val error: JSONObject, override val headers: Map<String, String> = emptyMap()) : Canned()

    /** Raw status + body text (for 4xx/5xx/202 etc). */
    data class Raw(val status: Int, val body: String = "", override val headers: Map<String, String> = emptyMap()) : Canned()

    /** HTTP 200 `text/event-stream` carrying a single result frame. */
    data class SseResult(val result: JSONObject, override val headers: Map<String, String> = emptyMap()) : Canned()
}

/**
 * Test fake for [McpSending]: records every request and pops pre-canned
 * responses in order. Mirrors how the Swift/JS test suites script servers.
 */
class ScriptedTransport : McpSending {

    data class Sent(val body: String, val sessionID: String?, val protocolVersion: String?)

    val sent = mutableListOf<Sent>()
    private val queue = ArrayDeque<Canned>()

    fun enqueue(vararg c: Canned) {
        for (item in c) queue.addLast(item)
    }

    override fun send(body: ByteArray, sessionID: String?, protocolVersion: String?): SendResponse {
        val text = String(body, Charsets.UTF_8)
        sent.add(Sent(text, sessionID, protocolVersion))
        require(queue.isNotEmpty()) { "ScriptedTransport: unexpected extra request: $text" }
        val canned = queue.removeFirst()

        val headers = LinkedHashMap(canned.headers)
        val reqObj = JSONObject(text)
        val id: Any = if (reqObj.has("id")) reqObj.get("id") else JSONObject.NULL
        val bodyText: String
        val status: Int
        when (canned) {
            is Canned.Ok -> {
                status = 200
                bodyText = JSONObject()
                    .put("jsonrpc", "2.0").put("id", id).put("result", canned.result)
                    .toString()
                withContentType(headers, "application/json")
            }
            is Canned.Err -> {
                status = 200
                bodyText = JSONObject()
                    .put("jsonrpc", "2.0").put("id", id).put("error", canned.error)
                    .toString()
                withContentType(headers, "application/json")
            }
            is Canned.Raw -> {
                status = canned.status
                bodyText = canned.body
            }
            is Canned.SseResult -> {
                status = 200
                val payload = JSONObject()
                    .put("jsonrpc", "2.0").put("id", id).put("result", canned.result)
                    .toString()
                bodyText = "data: $payload\n\n"
                withContentType(headers, "text/event-stream")
            }
        }
        return SendResponse(status, bodyText.toByteArray(Charsets.UTF_8), headers)
    }

    private fun withContentType(headers: MutableMap<String, String>, value: String) {
        if (headers.keys.none { it.equals("content-type", ignoreCase = true) }) {
            headers["Content-Type"] = value
        }
    }
}