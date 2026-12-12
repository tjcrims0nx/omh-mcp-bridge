package omhmcp

import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class McpClientTest {

    private fun enqueueInit(t: ScriptedTransport, sessionId: String, headerName: String = "Mcp-Session-Id") {
        val initResult = JSONObject()
            .put("protocolVersion", "2025-06-18")
            .put("capabilities", JSONObject())
            .put("serverInfo", JSONObject().put("name", "srv").put("version", "1"))
        t.enqueue(
            Canned.Ok(initResult, mapOf(headerName to sessionId)),
            Canned.Raw(202),
        )
    }

    @Test
    fun handshakeOrderAndSessionReuse() {
        val t = ScriptedTransport()
        enqueueInit(t, "sess-1")
        t.enqueue(Canned.Ok(JSONObject().put("tools", JSONArray().put(JSONObject().put("name", "echo")))))
        val client = McpClient(t)

        client.initialize()
        assertEquals("sess-1", client.sessionId)

        val tools = client.listTools()
        assertEquals(1, tools.size)
        assertEquals("echo", tools[0].getString("name"))

        assertEquals(3, t.sent.size)
        assertEquals("initialize", JSONObject(t.sent[0].body).getString("method"))
        assertEquals("notifications/initialized", JSONObject(t.sent[1].body).getString("method"))
        assertEquals("tools/list", JSONObject(t.sent[2].body).getString("method"))
        // Session reuse: later requests carry the captured session id.
        assertEquals("sess-1", t.sent[1].sessionID)
        assertEquals("sess-1", t.sent[2].sessionID)
        assertEquals("2025-06-18", t.sent[2].protocolVersion)
        // First page has no cursor param.
        val listParams = JSONObject(t.sent[2].body).optJSONObject("params")
        assertTrue(listParams == null || !listParams.has("cursor"))
    }

    @Test
    fun lowercaseSessionHeaderIsCaptured() {
        val t = ScriptedTransport()
        enqueueInit(t, "lower-sess", headerName = "mcp-session-id")
        val client = McpClient(t)
        client.initialize()
        assertEquals("lower-sess", client.sessionId)
    }

    @Test
    fun paginationFollowsNextCursor() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        val page1 = JSONObject()
            .put("tools", JSONArray().put(JSONObject().put("name", "a")))
            .put("nextCursor", "cur-1")
        val page2 = JSONObject()
            .put("tools", JSONArray().put(JSONObject().put("name", "b")))
        t.enqueue(Canned.Ok(page1), Canned.Ok(page2))
        val client = McpClient(t)
        client.initialize()
        val tools = client.listTools()
        assertEquals(listOf("a", "b"), tools.map { it.getString("name") })
        assertEquals(4, t.sent.size)
        // Second tools/list call carried the cursor.
        assertEquals("tools/list", JSONObject(t.sent[3].body).getString("method"))
        assertEquals("cur-1", JSONObject(t.sent[3].body).getJSONObject("params").getString("cursor"))
    }

    @Test
    fun session404DropsSessionReInitializesAndRetries() {
        val t = ScriptedTransport()
        enqueueInit(t, "old-session")
        t.enqueue(Canned.Raw(404))
        enqueueInit(t, "new-session", headerName = "mcp-session-id")
        val toolResult = JSONObject().put(
            "content",
            JSONArray().put(JSONObject().put("type", "text").put("text", "done")),
        )
        t.enqueue(Canned.Ok(toolResult))

        val client = McpClient(t)
        client.initialize()
        val out = client.callTool("echo", JSONObject().put("text", "hi"))
        assertEquals("done", out.getJSONArray("content").getJSONObject(0).getString("text"))
        assertEquals("new-session", client.sessionId)

        assertEquals(6, t.sent.size)
        val methods = t.sent.map { JSONObject(it.body).optString("method", "?") }
        assertEquals(
            listOf(
                "initialize", "notifications/initialized", "tools/call",
                "initialize", "notifications/initialized", "tools/call",
            ),
            methods,
        )
        // The failed call used the stale session; the retry used the fresh one.
        assertEquals("old-session", t.sent[2].sessionID)
        assertEquals("new-session", t.sent[5].sessionID)
    }

    @Test
    fun auth401RaisesAuthError() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.Raw(401))
        val client = McpClient(t)
        client.initialize()
        val e = assertFailsWith<AuthError> { client.callTool("echo", JSONObject()) }
        assertEquals(401, e.status)
    }

    @Test
    fun auth403RaisesAuthError() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.Raw(403))
        val client = McpClient(t)
        client.initialize()
        val e = assertFailsWith<AuthError> { client.callTool("echo", JSONObject()) }
        assertEquals(403, e.status)
    }

    @Test
    fun double404RaisesError() {
        val t = ScriptedTransport()
        enqueueInit(t, "s1")
        t.enqueue(Canned.Raw(404)) // first call -> 404
        enqueueInit(t, "s2") // re-init succeeds...
        t.enqueue(Canned.Raw(404)) // ...but the retry also 404s -> hard error
        val client = McpClient(t)
        client.initialize()
        val e = assertFailsWith<HttpStatusError> { client.callTool("echo", JSONObject()) }
        assertEquals(404, e.status)
    }

    @Test
    fun jsonRpcErrorObjectRaisesJsonRpcError() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.Err(JSONObject().put("code", -32601).put("message", "Method not found")))
        val client = McpClient(t)
        client.initialize()
        val e = assertFailsWith<JsonRpcError> { client.callTool("no_such_tool", JSONObject()) }
        assertEquals(-32601, e.code)
        assertEquals("Method not found", e.errorMessage)
    }

    @Test
    fun cancellationViaThreadInterrupt() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        val client = McpClient(t)
        client.initialize()
        Thread.currentThread().interrupt()
        assertFailsWith<InterruptedException> { client.callTool("echo", JSONObject()) }
    }

    @Test
    fun sseResponseIsParsed() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.SseResult(JSONObject().put("tools", JSONArray().put(JSONObject().put("name", "sse-tool")))))
        val client = McpClient(t)
        client.initialize()
        val tools = client.listTools()
        assertEquals(1, tools.size)
        assertEquals("sse-tool", tools[0].getString("name"))
    }

    @Test
    fun server500RaisesHttpStatusError() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.Raw(500, body = "upstream exploded"))
        val client = McpClient(t)
        client.initialize()
        val e = assertFailsWith<HttpStatusError> { client.callTool("echo", JSONObject()) }
        assertEquals(500, e.status)
    }

    @Test
    fun malformed200BodyRaisesInvalidResponse() {
        val t = ScriptedTransport()
        enqueueInit(t, "s")
        t.enqueue(Canned.Raw(200, body = "this is not json"))
        val client = McpClient(t)
        client.initialize()
        assertFailsWith<InvalidResponseError> { client.callTool("echo", JSONObject()) }
    }
}