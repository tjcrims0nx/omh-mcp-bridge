package omhmcp

import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger

/**
 * JSON-RPC 2.0 message layer: id allocation, request/notification building,
 * and response routing BY ID (correlation).
 *
 * Routing is keyed on the JSON-RPC `id` field, never on arrival order, so
 * out-of-order responses correlate correctly.
 */
class JsonRpcSession {

    private val nextId = AtomicInteger(0)
    private val pending = ConcurrentHashMap<Int, CompletableFuture<JSONObject>>()

    /** Allocates a new request id, registers its pending future, and returns
     *  the id together with the request JSON body. */
    fun beginRequest(method: String, params: JSONObject?): Pair<Int, String> {
        val id = nextId.incrementAndGet()
        pending[id] = CompletableFuture()
        val obj = JSONObject()
        obj.put("jsonrpc", "2.0")
        obj.put("id", id)
        obj.put("method", method)
        if (params != null) obj.put("params", params)
        return id to obj.toString()
    }

    /** Builds a notification body. Notifications never carry an `id`. */
    fun buildNotification(method: String, params: JSONObject?): String {
        val obj = JSONObject()
        obj.put("jsonrpc", "2.0")
        obj.put("method", method)
        if (params != null) obj.put("params", params)
        return obj.toString()
    }

    /**
     * Routes one raw text chunk (a JSON body or a single SSE data frame).
     * If it is a JSON-RPC response whose `id` matches a pending request,
     * completes that future. Returns true if it was routed as a response.
     */
    fun routeResponse(text: String): Boolean {
        val trimmed = text.trim()
        if (trimmed.isEmpty() || !trimmed.startsWith("{")) return false
        val obj = try {
            JSONObject(trimmed)
        } catch (e: Exception) {
            return false
        }
        val rawId = obj.opt("id") ?: return false // notifications have no id
        val id = (rawId as? Number)?.toInt() ?: return false
        val future = pending[id] ?: return false // unknown id: ignore
        future.complete(obj)
        return true
    }

    /** Waits up to [timeoutMs] for the response registered under [id]. */
    fun awaitResult(id: Int, timeoutMs: Long): JSONObject {
        val future = pending[id]
            ?: throw InvalidResponseError("No pending request with id $id")
        return try {
            future.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            throw InvalidResponseError("Timed out after ${timeoutMs}ms waiting for response id $id")
        } catch (e: ExecutionException) {
            throw (e.cause ?: e)
        } finally {
            pending.remove(id)
        }
    }

    /** Drops the pending future for [id] (e.g. after a transport error). */
    fun discard(id: Int) {
        pending.remove(id)
    }
}