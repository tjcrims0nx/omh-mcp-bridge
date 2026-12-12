package omhmcp

import kotlin.test.Test
import kotlin.test.assertEquals

class SseParserTest {

    @Test
    fun multiFrameExtraction() {
        val input = "event: message\r\n" +
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\r\n" +
            "\r\n" +
            "data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":false}}\r\n" +
            "\r\n" +
            ": heartbeat comment\r\n" +
            "\r\n" +
            "data: first-line\r\n" +
            "data: second-line\r\n" +
            "\r\n"
        val frames = SseParser.parseFrames(input)
        assertEquals(3, frames.size)
        assertEquals("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}", frames[0])
        assertEquals("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":false}}", frames[1])
        assertEquals("first-line\nsecond-line", frames[2])
    }

    @Test
    fun commentOnlyFramesAreDropped() {
        assertEquals(emptyList(), SseParser.parseFrames(": keep-alive\n\n: another\n\n"))
    }

    @Test
    fun dataWithoutSpaceAfterColon() {
        assertEquals(listOf("payload"), SseParser.parseFrames("data:payload\n\n"))
    }

    @Test
    fun singleLeadingSpaceIsStripped() {
        assertEquals(listOf("payload"), SseParser.parseFrames("data: payload\n\n"))
    }

    @Test
    fun bareDataFieldCountsAsEmptyLine() {
        assertEquals(listOf(""), SseParser.parseFrames("data\n\n"))
    }

    @Test
    fun unterminatedTailFrameIsStillReturned() {
        assertEquals(listOf("tail"), SseParser.parseFrames("data: tail\n"))
    }

    @Test
    fun emptyInputYieldsNoFrames() {
        assertEquals(emptyList(), SseParser.parseFrames(""))
    }

    @Test
    fun nonDataFieldsAreIgnored() {
        val input = "event: update\nid: 42\nretry: 1000\ndata: real-payload\n\n"
        assertEquals(listOf("real-payload"), SseParser.parseFrames(input))
    }
}