package omhmcp

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class JsonRpcTest {

    private fun scriptedClient(): Pair<McpClient, ScriptedTransport> {
        val t = ScriptedTransport()
        val initResult = JSONObject()
            .put("protocolVersion", "2025-06-18")
            .put("capabilities", JSONObject())
            .put("serverInfo", JSONObject().put("name", "test-server").put("version", "0.0.1"))
        t.enqueue(
            Canned.Ok(initResult, mapOf("Mcp-Session-Id" to "sess-shape")),
            Canned.Raw(202),
        )
        return McpClient(t) to t
    }

    @Test
    fun initializeRequestShape() {
        val (client, t) = scriptedClient()
        val result = client.initialize()

        assertEquals("2025-06-18", result.getString("protocolVersion"))
        assertEquals("sess-shape", client.sessionId)

        assertEquals(2, t.sent.size)
        val req = JSONObject(t.sent[0].body)
        assertEquals("2.0", req.getString("jsonrpc"))
        assertEquals(1, req.getInt("id"))
        assertEquals("initialize", req.getString("method"))

        val params = req.getJSONObject("params")
        assertEquals("2025-06-18", params.getString("protocolVersion"))
        assertEquals(0, params.getJSONObject("capabilities").length())
        val info = params.getJSONObject("clientInfo")
        assertEquals("omh-mcp-android", info.getString("name"))
        assertEquals("0.1.0", info.getString("version"))
    }

    @Test
    fun notificationHasNoId() {
        val (client, t) = scriptedClient()
        client.initialize()
        val notif = JSONObject(t.sent[1].body)
        assertEquals("2.0", notif.getString("jsonrpc"))
        assertEquals("notifications/initialized", notif.getString("method"))
        assertFalse(notif.has("id"), "JSON-RPC notifications must not carry an id")
    }

    @Test
    fun requestIdsAreUniqueAndIncrement() {
        val rpc = JsonRpcSession()
        val (id1, body1) = rpc.beginRequest("tools/list", null)
        val (id2, body2) = rpc.beginRequest("tools/call", JSONObject().put("name", "x"))
        assertNotEquals(id1, id2)
        assertEquals(id1, JSONObject(body1).getInt("id"))
        assertEquals(id2, JSONObject(body2).getInt("id"))
        assertEquals("tools/list", JSONObject(body1).getString("method"))
        assertFalse(JSONObject(body1).has("params"))
        assertEquals("tools/call", JSONObject(body2).getString("method"))
        assertTrue(JSONObject(body2).has("params"))
    }

    @Test
    fun outOfOrderResponsesCorrelateById() {
        val rpc = JsonRpcSession()
        val (id1, _) = rpc.beginRequest("tools/list", null)
        val (id2, _) = rpc.beginRequest("tools/call", JSONObject().put("name", "search"))

        // Deliver responses in the OPPOSITE order to how they were sent.
        assertTrue(rpc.routeResponse("""{"jsonrpc":"2.0","id":$id2,"result":{"which":"second"}}"""))
        assertTrue(rpc.routeResponse("""{"jsonrpc":"2.0","id":$id1,"result":{"which":"first"}}"""))

        assertEquals("second", rpc.awaitResult(id2, 1000).getJSONObject("result").getString("which"))
        assertEquals("first", rpc.awaitResult(id1, 1000).getJSONObject("result").getString("which"))
    }

    @Test
    fun unknownIdDoesNotCompletePending() {
        val rpc = JsonRpcSession()
        val (id1, _) = rpc.beginRequest("ping", null)
        assertFalse(rpc.routeResponse("""{"jsonrpc":"2.0","id":999,"result":{}}"""))
        assertFailsWith<InvalidResponseError> {
            rpc.awaitResult(id1, 200)
        }
    }

    @Test
    fun notificationsAreNotRoutedAsResponses() {
        val rpc = JsonRpcSession()
        val (id1, _) = rpc.beginRequest("ping", null)
        assertFalse(rpc.routeResponse("""{"jsonrpc":"2.0","method":"notes/message"}"""))
        assertFailsWith<InvalidResponseError> { rpc.awaitResult(id1, 150) }
    }
}