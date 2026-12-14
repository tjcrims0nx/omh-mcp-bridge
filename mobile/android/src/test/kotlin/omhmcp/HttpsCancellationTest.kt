package omhmcp

import com.sun.net.httpserver.HttpsConfigurator
import com.sun.net.httpserver.HttpsServer
import java.net.InetSocketAddress
import java.nio.file.Files
import java.nio.file.Paths
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.test.assertIs

class HttpsCancellationTest {
    @Test
    fun interruptReturnsWhileRealTlsResponseIsPending() {
        val dir = Files.createTempDirectory("omh-kotlin-tls").toFile()
        val received = CountDownLatch(1)
        val release = CountDownLatch(1)
        val finished = CountDownLatch(1)
        val outcome = AtomicReference<Throwable?>()
        var server: HttpsServer? = null
        var caller: Thread? = null
        try {
            val storeFile = dir.resolve("fixture.p12")
            val password = "fixture-only".toCharArray()
            val keytool = Paths.get(System.getProperty("java.home"), "bin", if (System.getProperty("os.name").startsWith("Windows")) "keytool.exe" else "keytool").toString()
            val keygen = ProcessBuilder(keytool, "-genkeypair", "-alias", "fixture",
                "-keyalg", "RSA", "-keysize", "2048", "-validity", "2",
                "-dname", "CN=localhost", "-ext", "SAN=IP:127.0.0.1,DNS:localhost",
                "-storetype", "PKCS12", "-keystore", storeFile.absolutePath,
                "-storepass", String(password), "-keypass", String(password), "-noprompt")
                .redirectErrorStream(true).redirectOutput(dir.resolve("keytool.log")).start()
            if (!keygen.waitFor(30, TimeUnit.SECONDS)) {
                keygen.destroyForcibly()
                error("TLS fixture key generation timed out")
            }
            assertTrue(keygen.exitValue() == 0, "TLS fixture key generation failed")
            val keys = KeyStore.getInstance("PKCS12")
            storeFile.inputStream().use { keys.load(it, password) }
            val km = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
            km.init(keys, password)
            val serverContext = SSLContext.getInstance("TLS")
            serverContext.init(km.keyManagers, null, null)
            val trust = KeyStore.getInstance(KeyStore.getDefaultType())
            trust.load(null, null)
            trust.setCertificateEntry("fixture", keys.getCertificate("fixture"))
            val tm = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            tm.init(trust)
            val clientContext = SSLContext.getInstance("TLS")
            clientContext.init(null, tm.trustManagers, null)
            val local = HttpsServer.create(InetSocketAddress("127.0.0.1", 0), 0)
            server = local
            local.httpsConfigurator = HttpsConfigurator(serverContext)
            local.createContext("/mcp") { exchange ->
                try {
                    exchange.requestBody.use { it.readBytes() }
                    received.countDown()
                    if (release.await(20, TimeUnit.SECONDS)) {
                        val bytes = "{}".toByteArray()
                        exchange.sendResponseHeaders(200, bytes.size.toLong())
                        exchange.responseBody.use { it.write(bytes) }
                    }
                } catch (_: java.io.IOException) {
                    // A disconnected peer may no longer accept the response.
                } finally {
                    exchange.close()
                }
            }
            local.start()
            val transport = HttpsTransport.create("https://127.0.0.1:" + local.address.port + "/mcp", "fixture-token")
                .withConnectionFactory { uri ->
                    (uri.toURL().openConnection() as HttpsURLConnection).apply {
                        sslSocketFactory = clientContext.socketFactory
                    }
                }
            caller = Thread {
                try {
                    transport.send("{}".toByteArray(), null, null)
                    outcome.set(AssertionError("Interrupted call unexpectedly returned"))
                } catch (e: Throwable) {
                    outcome.set(e)
                } finally {
                    finished.countDown()
                }
            }.apply { isDaemon = true; start() }
            assertTrue(received.await(10, TimeUnit.SECONDS), "TLS server did not receive request")
            caller.interrupt()
            assertTrue(finished.await(3, TimeUnit.SECONDS), "Caller remained blocked waiting for HTTPS response")
            assertIs<InterruptedException>(outcome.get())
            // The fixture deliberately has not returned its response yet.
            assertTrue(release.count == 1L)
        } finally {
            release.countDown()
            caller?.interrupt()
            caller?.join(3000)
            server?.stop(0)
            dir.deleteRecursively()
        }
    }
}
