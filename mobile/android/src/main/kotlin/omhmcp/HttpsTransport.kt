package omhmcp

import java.net.URI
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HttpsURLConnection

/**
 * HTTPS transport for MCP endpoints, using ONLY Android platform APIs
 * (java.net.HttpURLConnection). No OkHttp, no Retrofit, no kotlinx.
 *
 * Validation rules are the shared parity vectors — see
 * test-vectors/tokens.json and the Swift/JS clients.
 */
class HttpsTransport private constructor(
    private val endpoint: URI,
    private val token: String,
    private val openConnection: (URI) -> HttpsURLConnection,
) : McpSending {

    companion object {

        private const val TIMEOUT_MS = 30_000

        // Bounded workers keep blocking platform I/O off the calling thread.
        // Disconnect can itself block on some URLConnection implementations,
        // so cancellation never waits for it on the caller's thread.
        private fun pool(name: String) = ThreadPoolExecutor(
            4, 4, 30L, TimeUnit.SECONDS, ArrayBlockingQueue<Runnable>(32),
            { runnable -> Thread(runnable, name).apply { isDaemon = true } },
        ).apply { allowCoreThreadTimeOut(true) }

        private val requests = pool("omh-mcp-https")
        private val cleanup = pool("omh-mcp-disconnect")

        /**
         * Code points in the ECMAScript `WhiteSpace` + `LineTerminator`
         * class. Enumerated EXPLICITLY — do not trust Kotlin's
         * isWhitespace, which covers a different set.
         */
        private val ECMASCRIPT_WHITESPACE: Set<Int> = setOf(
            0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020,
            0x00A0, 0x1680,
            0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
        ) + (0x2000..0x200A).toSet()

        /**
         * Token validity rule (shared parity vector):
         * non-empty, and every Unicode scalar s satisfies
         *   s >= 0x20 && s != 0x7F && s NOT in ECMASCRIPT_WHITESPACE.
         * Example: "tokén123" (é = U+00E9) is VALID.
         */
        fun isValidToken(token: String): Boolean {
            if (token.isEmpty()) return false
            var i = 0
            while (i < token.length) {
                val cp = Character.codePointAt(token, i)
                if (cp < 0x20 || cp == 0x7F || ECMASCRIPT_WHITESPACE.contains(cp)) return false
                i += Character.charCount(cp)
            }
            return true
        }

        /**
         * Endpoint validity rule: a parseable `https` URL with a host and no
         * userinfo, query, or fragment. Returns the parsed [URI]; throws
         * [InvalidConfigurationError] otherwise.
         */
        fun validateEndpoint(endpoint: String): URI {
            val uri = try {
                URI(endpoint)
            } catch (e: Exception) {
                throw InvalidConfigurationError("Invalid endpoint URL '$endpoint': ${e.message}")
            }
            val scheme = uri.scheme
            if (scheme == null || !scheme.equals("https", ignoreCase = true)) {
                throw InvalidConfigurationError("Endpoint scheme must be https: '$endpoint'")
            }
            if (uri.host.isNullOrEmpty()) {
                throw InvalidConfigurationError("Endpoint must have a host: '$endpoint'")
            }
            if (uri.userInfo != null) {
                throw InvalidConfigurationError("Endpoint must not contain userinfo: '$endpoint'")
            }
            if (uri.query != null) {
                throw InvalidConfigurationError("Endpoint must not contain a query: '$endpoint'")
            }
            if (uri.fragment != null) {
                throw InvalidConfigurationError("Endpoint must not contain a fragment: '$endpoint'")
            }
            return uri
        }

        /** Validates endpoint + token and returns a ready-to-use transport. */
        fun create(endpoint: String, token: String): HttpsTransport {
            val uri = validateEndpoint(endpoint)
            if (!isValidToken(token)) {
                throw InvalidConfigurationError(
                    "Invalid token: must be non-empty with no control chars, DEL, " +
                        "or ECMAScript whitespace (see test-vectors/tokens.json)"
                )
            }
            return HttpsTransport(uri, token) { it.toURL().openConnection() as HttpsURLConnection }
        }
    }

    /** Internal test hook for a dedicated trust store on a real HTTPS connection. */
    internal fun withConnectionFactory(factory: (URI) -> HttpsURLConnection): HttpsTransport =
        HttpsTransport(endpoint, token, factory)

    /**
     * POSTs [body] to the endpoint. Returns the raw status, body bytes, and
     * response headers; interpreting them is the client's job. Redirects are
     * NOT followed (parity with the Swift client's NoRedirect delegate).
     */
    override fun send(body: ByteArray, sessionID: String?, protocolVersion: String?): SendResponse {
        if (Thread.interrupted()) throw InterruptedException("MCP transport cancelled")
        val cancelled = AtomicBoolean(false)
        val active = AtomicReference<HttpsURLConnection?>()
        val task = FutureTask {
            if (cancelled.get()) throw InterruptedException("MCP transport cancelled")
            val connection = openConnection(endpoint)
            active.set(connection)
            try {
                if (cancelled.get()) throw InterruptedException("MCP transport cancelled")
                exchange(connection, body, sessionID, protocolVersion)
            } finally {
                active.compareAndSet(connection, null)
                connection.disconnect()
            }
        }
        requests.execute(task)
        try {
            return task.get()
        } catch (e: InterruptedException) {
            cancelled.set(true)
            task.cancel(true)
            requests.remove(task)
            active.get()?.let { connection ->
                try {
                    cleanup.execute { connection.disconnect() }
                } catch (_: RejectedExecutionException) {
                    // The I/O worker still owns cleanup and has network timeouts.
                }
            }
            throw e
        } catch (e: ExecutionException) {
            throw (e.cause ?: e)
        }
    }

    private fun exchange(connection: HttpsURLConnection, body: ByteArray, sessionID: String?, protocolVersion: String?): SendResponse {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.instanceFollowRedirects = false
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Accept", "application/json, text/event-stream")
            if (sessionID != null) connection.setRequestProperty("Mcp-Session-Id", sessionID)
            if (protocolVersion != null) connection.setRequestProperty("MCP-Protocol-Version", protocolVersion)
            connection.outputStream.use { it.write(body) }

            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseBody = stream?.use { it.readBytes() } ?: ByteArray(0)

            val headers = HashMap<String, String>()
            for ((name, values) in connection.headerFields) {
                if (name != null) headers[name] = values?.joinToString(", ") ?: ""
            }
            return SendResponse(status, responseBody, headers)
    }
}