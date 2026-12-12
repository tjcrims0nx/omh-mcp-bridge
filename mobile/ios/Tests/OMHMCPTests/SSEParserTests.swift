import XCTest
@testable import OMHMCP

final class SSEParserTests: XCTestCase {
    func testSimpleDataLine() {
        let input = "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 1)
        XCTAssertTrue(result[0].contains("\"jsonrpc\""))
    }

    func testMultiLineData() {
        let input = "data: {\"partial\":\ndata: true}\n\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0], "{\"partial\":\ntrue}")
    }

    func testCommentsIgnored() {
        let input = ":heartbeat\ndata: {\"ok\":true}\n\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0], "{\"ok\":true}")
    }

    func testMultipleEvents() {
        let input = "data: {\"first\":1}\n\ndata: {\"second\":2}\n\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 2)
        XCTAssertTrue(result[0].contains("first"))
        XCTAssertTrue(result[1].contains("second"))
    }

    func testCRLFSeparatesMultipleEvents() {
        let input = "data: {\"first\":1}\r\n\r\ndata: {\"second\":2}\r\n\r\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result, ["{\"first\":1}", "{\"second\":2}"])
    }

    func testBareCRSeparatesMultipleEvents() {
        let input = "data: {\"first\":1}\r\rdata: {\"second\":2}\r\r"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result, ["{\"first\":1}", "{\"second\":2}"])
    }

    func testEventAndIdFieldsIgnored() {
        let input = "event: message\nid: 42\nretry: 1000\ndata: {\"final\":true}\n\n"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0], "{\"final\":true}")
    }

    func testEmptyInput() {
        let result = SSEParser.parse("")
        XCTAssertEqual(result.count, 0)
    }

    func testNoTrailingNewline() {
        let input = "data: {\"last\":true}"
        let result = SSEParser.parse(input)
        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0], "{\"last\":true}")
    }

    func testLastJSONPayload() {
        let input = "data: :ping\n\ndata: {\"result\":\"final\"}\n\n"
        let data = Data(input.utf8)
        let payload = SSEParser.lastJSONPayload(data)
        XCTAssertNotNil(payload)
        if let payload {
            let str = String(data: payload, encoding: .utf8)!
            XCTAssertTrue(str.contains("final"))
        }
    }
}
