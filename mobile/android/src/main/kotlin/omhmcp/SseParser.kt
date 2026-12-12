package omhmcp

/**
 * Minimal Server-Sent Events (SSE) frame parser for MCP's
 * `text/event-stream` responses.
 *
 * Implements only what the MCP streamable HTTP transport needs, at parity
 * with the Swift and JS clients:
 * - Frames are separated by blank lines (LF, CRLF, or CR).
 * - Lines starting with `:` are comments and are ignored.
 * - `data:` lines carry the payload; multiple `data:` lines within one
 *   frame are joined with `\n`.
 * - Other fields (`event:`, `id:`, `retry:`) are ignored.
 */
object SseParser {

    /** Returns the payload of every `data` frame in [text], in order. */
    fun parseFrames(text: String): List<String> {
        val normalized = text.replace("\r\n", "\n").replace("\r", "\n")
        val frames = mutableListOf<String>()
        val current = mutableListOf<String>()
        for (line in normalized.split("\n")) {
            when {
                line.isEmpty() -> {
                    if (current.isNotEmpty()) {
                        frames.add(current.joinToString("\n"))
                        current.clear()
                    }
                }
                line.startsWith(":") -> { /* comment — ignore */ }
                line.startsWith("data:") -> {
                    var value = line.substring("data:".length)
                    if (value.startsWith(" ")) value = value.substring(1)
                    current.add(value)
                }
                line == "data" -> current.add("")
                // event:, id:, retry:, and unknown fields are ignored.
            }
        }
        // Include a trailing frame that was not terminated by a blank line.
        if (current.isNotEmpty()) frames.add(current.joinToString("\n"))
        return frames
    }
}