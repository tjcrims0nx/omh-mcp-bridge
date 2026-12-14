package omhmcp

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AndroidTransportTest {
    private fun send(path: String, token: String = "instrumentation-fixture") =
        HttpsTransport.create("https://127.0.0.1:18443/" + path, token)
            .send("{}".toByteArray(), null, null)

    @Test
    fun realTlsAcceptsOnlyConfiguredFixtureCredential() {
        assertEquals(401, send("check", "incorrect-fixture-token").status)
        assertEquals(200, send("check").status)
    }

    @Test
    fun interruptionReleasesCallerBeforeServerReplies() {
        val outcome = AtomicReference<Throwable>()
        val finished = CountDownLatch(1)
        val caller = Thread {
            try {
                send("slow")
                outcome.set(AssertionError("Slow TLS request returned unexpectedly"))
            } catch (failure: Throwable) {
                outcome.set(failure)
            } finally {
                finished.countDown()
            }
        }.apply { isDaemon = true; start() }
        try {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            var observed = false
            while (!observed && System.nanoTime() < deadline) {
                observed = send("pending").status == 200
                if (!observed) Thread.sleep(50)
            }
            assertTrue("Fixture must see the slow HTTPS request first", observed)
            caller.interrupt()
            assertTrue("Caller must stop while HTTPS reply is pending", finished.await(3, TimeUnit.SECONDS))
            assertTrue(outcome.get() is InterruptedException)
            assertEquals(200, send("pending").status)
            assertEquals(200, send("check").status)
        } finally {
            send("release")
            caller.interrupt()
            caller.join(3000)
        }
    }
}
