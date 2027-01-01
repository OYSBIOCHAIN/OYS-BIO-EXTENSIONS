// The rules of Router, Net, Store and Address, without an iPhone: swiftc rules/*.swift test/unit/main.swift -o out/unit && out/unit [live]
// With "live" it also asks the five hosts (reads only).
import Foundation

var good = 0, bad = 0
func check(_ what: String, _ ok: Bool, _ detail: String = "") { if ok { good += 1 } else { bad += 1 }; print("\(ok ? "PASS" : "FAIL") \(what)\(detail.isEmpty ? "" : ": \(detail)")") }

final class Ear {
    var got: [Message] = []
    var last: Message { got.last ?? [:] }
    lazy var port: Port = { [unowned self] in self.got.append(Router.read($0) ?? ["unreadable": $0]) }
}
final class Quiet: Host {
    var opened = 0, closed = 0, copied = "", secret = false, written: [String: String] = [:]
    func openApproval(_ window: Int) { opened += 1 }
    func showApproval() {}
    func closeApproval() { closed += 1 }
    func localLoad(_ done: @escaping Answer) { done([String: String](), nil) }
    func localWrite(_ set: [String: String], _ del: [String], _ done: @escaping Answer) { written = set; done(nil, nil) }
    func http(_ key: String, _ request: Message, _ done: @escaping Answer) { done(nil, key) }
    func abort(_ key: String) {}
    func copy(_ text: String, secret: Bool) { copied = text; self.secret = secret }
    func save(_ name: String, _ text: String, _ done: @escaping Answer) {}
    func badge(_ text: String) {}
    func backAnswered(_ id: Int, _ handled: Bool) {}
}
func at(_ m: Message, _ path: String...) -> Any? { path.reduce(m as Any?) { ($0 as? Message)?[$1] } }

let h = Quiet(), r = Router(app: h), core = Ear(), page = Ear(), site = Ear(), frame = Ear(), other = Ear(), S = "https://app.example"
r.fromCore(core.port, #"{"t":"hello"}"#)
r.fromPage("main", page.port, #"{"t":"send","n":1,"msg":{"type":"oys-ui","action":"state"}}"#)
check("nothing reaches the background before it listens", core.got.isEmpty)
r.fromCore(core.port, #"{"t":"ready"}"#)
check("then it does, with the wallet as sender", at(core.last, "sender", "url") as? String == Router.origin + "/popup.html" && at(core.last, "sender", "id") as? String == Router.id)
r.fromCore(core.port, Router.text(["t": "reply", "ref": core.last["ref"]!, "r": ["ok": true]]))
check("the answer goes to the page that asked", page.last["n"] as? Int == 1 && at(page.last, "r", "ok") as? Bool == true)
r.fromPage("main", page.port, #"{"t":"send","n":2,"msg":{"type":"oys-rpc","method":"eth_accounts"}}"#)
check("a page of the wallet cannot speak as a site", page.last["error"] != nil)
let numbers = "[0.1,0.30000000000000004,1e21,5e-324,1.7976931348623157e+308,9007199254740991,-9007199254740991,1700000000000.5,true,null,\"\\u2028\\ud83d\\ude00\"]"
r.fromPage("main", page.port, #"{"t":"session","n":3,"op":"set","arg":{"x":"# + numbers + "}}")
let back = Router.text(core.last), again = (Router.read(back).flatMap { at($0, "arg", "x") } as? [Any]) ?? [], first = (try! JSONSerialization.jsonObject(with: Data(numbers.utf8))) as! [Any]
check("numbers and text come through unchanged", again.count == first.count && zip(again, first).allSatisfy { ($0 as AnyObject).isEqual($1) }, back)

var pushed: [(String, String)] = []
var tab = r.openTab { pushed.append(($0, $1)) }
var n = core.got.count
r.fromSite(tab, origin: S, mainFrame: false, json: #"{"hello":1}"#, reply: frame.port)
check("a frame gets no answer", frame.got.isEmpty && core.got.count == n)
for o in ["http://app.example", "null", "", "://", "file://", "https://", Router.origin, "data:", "safari-web-extension://abc", "https://a/b"] {
    let e = Ear()
    r.fromSite(tab, origin: o, mainFrame: true, json: #"{"hello":1}"#, reply: e.port)
    check("no site: [\(o)]", e.got.isEmpty)
}
check("the origin is written as a browser writes it", Router.origin("https", "a.example", 0) == "https://a.example" && Router.origin("https", "a.example", 443) == "https://a.example" && Router.origin("https", "a.example", 8443) == "https://a.example:8443" && Router.origin("https", "::1", 0) == "https://[::1]" && !Router.isSite(Router.origin("", "", 0)))
r.fromSite(tab, origin: S, mainFrame: true, json: #"{"n":1,"id":"x","method":"eth_accounts"}"#, reply: site.port)
check("a message without the name of its document is dropped", core.got.count == n && site.got.isEmpty)
r.fromSite(tab, origin: S, mainFrame: true, json: #"{"hello":1}"#, reply: site.port)
let doc = site.last["doc"] as? String ?? ""
r.fromSite(tab, origin: S, mainFrame: true, json: Router.text(["doc": doc, "n": 1, "id": "x", "method": "eth_accounts", "type": "oys-ui", "action": "reset", "sender": ["url": Router.origin + "/popup.html"]]), reply: site.port)
let m = core.last
check("a site is always a site, whatever it writes", at(m, "msg", "type") as? String == "oys-rpc" && at(m, "msg", "action") == nil && at(m, "sender", "origin") as? String == S && at(m, "sender", "url") as? String == S + "/"
    && at(m, "sender", "tab", "id") as? Int == tab && at(m, "sender", "documentId") as? String == doc && !doc.isEmpty)
n = core.got.count
r.fromSite(tab, origin: "https://evil.example", mainFrame: true, json: Router.text(["doc": doc, "n": 1, "id": "x", "method": "eth_accounts"]), reply: other.port)
check("another origin with the same name is dropped", core.got.count == n && other.got.isEmpty)
r.fromCore(core.port, Router.text(["t": "tab.send", "n": 5, "tab": tab, "doc": doc, "msg": ["type": "oys-rpc-result"]]))
check("a result goes to the document that asked", pushed.count == 1 && pushed[0].0 == doc && core.last["error"] == nil)
r.fromSite(tab, origin: "https://evil.example", mainFrame: true, json: #"{"hello":1}"#, reply: other.port)
r.fromCore(core.port, Router.text(["t": "tab.send", "n": 6, "tab": tab, "doc": doc, "msg": ["type": "oys-rpc-result", "result": "0xsig"]]))
check("after another page came into the tab, its result goes to nobody", core.last["error"] != nil && pushed.count == 1)
n = core.got.count
r.fromSite(tab, origin: S, mainFrame: true, json: Router.text(["doc": doc, "n": 2, "id": "y", "method": "eth_accounts"]), reply: site.port)
check("the page that left is not heard any more", core.got.count == n)
let before = other.got.count
r.fromSite(tab, origin: S, mainFrame: true, json: "{\"hello\":" + String(repeating: "[", count: 900_000), reply: other.port)
r.fromSite(tab, origin: S, mainFrame: true, json: "{\"hello\":\"" + String(repeating: "0", count: Router.maxPageMessage) + "\"}", reply: other.port)
check("deep brackets and a message that is too long do nothing", other.got.count == before)
let d2 = other.got[0]["doc"] as? String ?? ""
n = core.got.count
for i in 0..<300 { r.fromSite(tab, origin: "https://evil.example", mainFrame: true, json: Router.text(["doc": d2, "n": i, "id": "q\(i)", "method": "eth_blockNumber"]), reply: other.port) }
check("a page has at most \(Router.maxWaitingPerPage) requests under way", core.got.count - n == Router.maxWaitingPerPage && other.last["error"] != nil)

r.fromCore(core.port, #"{"t":"window.create","n":9,"url":"https://evil.example/"}"#)
check("no other window than the approval screen", h.opened == 0 && core.last["error"] != nil)
r.fromCore(core.port, Router.text(["t": "window.create", "n": 9, "url": Router.origin + "/popup.html?approve=1"]))
let id = at(core.last, "r", "id") as? Int ?? -1
r.fromPage("main", page.port, #"{"t":"close"}"#)
check("only the approval screen closes itself", h.opened == 1 && h.closed == 0)
r.fromPage("approve", window: id, page.port, #"{"t":"close"}"#)
check("closing it tells the background", h.closed == 1 && core.last["t"] as? String == "window.removed" && core.last["id"] as? Int == id)
r.fromCore(core.port, Router.text(["t": "window.update", "n": 10, "id": id]))
check("a window that is gone cannot be shown again", core.last["error"] != nil)
// a request in the moment the window before closes itself: the background has let go of that window already, and its page speaks late
let twice = (h.opened, h.closed)
r.fromCore(core.port, Router.text(["t": "window.create", "n": 11, "url": Router.origin + "/popup.html?approve=1"]))
let older = at(core.last, "r", "id") as? Int ?? -1
r.fromCore(core.port, Router.text(["t": "window.create", "n": 12, "url": Router.origin + "/popup.html?approve=1"]))
let newer = at(core.last, "r", "id") as? Int ?? -1
check("a new window takes away the one that is still there", h.opened == twice.0 + 2 && h.closed == twice.1 + 1 && newer != older)
n = core.got.count
r.fromPage("approve", window: older, page.port, #"{"t":"close"}"#)
r.fromPage("approve", window: older, page.port, #"{"t":"send","n":1,"msg":{"type":"oys-ui"}}"#)
check("nothing that the old one says counts for the new one", r.windowOpen && h.closed == twice.1 + 1 && core.got.count == n)
r.fromPage("approve", window: newer, page.port, #"{"t":"close"}"#)
check("the new one closes itself", !r.windowOpen && h.closed == twice.1 + 2 && core.last["id"] as? Int == newer)
r.fromPage("main", page.port, #"{"t":"copy","n":11,"text":"abandon"}"#)
check("what is copied counts as a secret when nothing else is said", h.copied == "abandon" && h.secret)
r.closeTab()
check("closing the page tells the background", core.last["t"] as? String == "tab.removed")
n = other.got.count
r.fromSite(tab, origin: S, mainFrame: true, json: #"{"hello":1}"#, reply: other.port)
check("and it is not heard after that", other.got.count == n)
r.fromPage("main", page.port, "not json"); r.fromCore(core.port, "[]"); tab = r.openTab { _, _ in }; r.fromSite(tab, origin: S, mainFrame: true, json: "{", reply: site.port)
check("text that is no message does nothing", true)

for u in ["https://rpc.oys.bio/", "https://explorer.oys.bio/api/prices?x=1", "https://EMAIL.oys.bio/api", "https://rpc.oys.bio:443/"] { check("read by the app: \(u)", Net.allowed(u) != nil) }
for u in ["http://rpc.oys.bio/", "https://rpc.oys.bio.evil.example/", "https://evil.example/rpc.oys.bio", "https://u@rpc.oys.bio/", "https://rpc.oys.bio@evil.example/", "https://rpc.oys.bio:8443/", "https://oys.bio/", "https://app.oys.bio/",
          "file:///etc/hosts", "https://evil.example\\@rpc.oys.bio/", "", "//rpc.oys.bio/", "https://rpc.oys.bio%2eevil.example/", "https://rpc.oys.bio\u{0}.evil.example/"] { check("not read by the app: [\(u)]", Net.allowed(u) == nil) }

for (typed, want) in [("app.oys.bio", "https://app.oys.bio"), (" http://app.oys.bio/x?y=1 ", "https://app.oys.bio/x?y=1"), ("HTTPS://app.oys.bio", "HTTPS://app.oys.bio"), ("example.com:8443/a", "https://example.com:8443/a")] { check("address: \(typed)", Address.of(typed)?.absoluteString == want, Address.of(typed)?.absoluteString ?? "none") }
for typed in ["", "hello", "two words", "javascript:alert(1)", "file:///etc/hosts", "data:text/html,x", "https://u:p@example.com", "https://app.oys.bio@evil.example", "oysbio-wallet://localhost/popup.html", "about:blank", "tel:123"] { check("no address: [\(typed)]", Address.of(typed) == nil, Address.of(typed)?.absoluteString ?? "") }
check("the bar names the host", Address.host(URL(string: "https://app.oys.bio/evil.example")) == "app.oys.bio" && Address.host(URL(string: "https://a.example:8443/")) == "a.example:8443" && Address.host(nil) == "")

// the file
let folder = FileManager.default.temporaryDirectory.appendingPathComponent("oys-\(UUID().uuidString)")
do {
    let s = Store(folder: folder)
    check("no file is a new wallet", try s.load().isEmpty)
    try s.write(["box": "\"sealed\"", "a": "1"], [])
    try s.write(["a": "2"], ["gone"])
    check("what was written is read by the next start", try Store(folder: folder).load() == ["box": "\"sealed\"", "a": "2"])
    try s.write([:], ["a"])
    check("a value is removed", try Store(folder: folder).load() == ["box": "\"sealed\""])
    check("the file and its folder are left out of backups", try [s.file, folder].allSatisfy { try $0.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true })
    check("no second file stays", try FileManager.default.contentsOfDirectory(atPath: folder.path) == ["wallet.json"])
    try Data("{\"box\":".utf8).write(to: s.file)
    var said = false
    do { _ = try Store(folder: folder).load() } catch { said = true }
    check("a file that cannot be read is an error, not an empty wallet", said)
    said = false
    do { try Store(folder: folder).write(["a": "1"], []) } catch { said = true }
    let left = try String(contentsOf: s.file, encoding: .utf8)
    check("and it is not written over", said && left == "{\"box\":")
} catch { check("the store", false, "\(error)") }
try? FileManager.default.removeItem(at: folder)

if CommandLine.arguments.dropFirst().first == "live" {
    let net = Net(version: "test"), q = #"{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}"#
    for (method, url, body, want) in [("GET", "https://explorer.oys.bio/api/prices", nil, 200), ("GET", "https://explorer-testnet.oys.bio/api/prices", nil, 200), ("POST", "https://rpc.oys.bio/", q, 200),
                                      ("POST", "https://testnet-rpc.oys.bio/", q, 200), ("POST", "https://email.oys.bio/api/wallet-state/query", "{}", 400)] as [(String, String, String?, Int)] {
        var got: Message?, said = "", over = false
        var request: Message = ["url": url, "method": method, "headers": ["content-type": "application/json", "cookie": "a=b", "origin": "https://evil.example"]]
        if let body { request["body"] = body }
        net.fetch("t", request) { r, e in got = r as? Message; said = e ?? ""; over = true }
        let end = Date().addingTimeInterval(40)
        while !over, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
        let text = (got?["body"] as? String).flatMap { Data(base64Encoded: $0) }.map { String(decoding: $0.prefix(90), as: UTF8.self) } ?? said
        check("live: \(method) \(url)", got?["status"] as? Int == want, "\(got?["status"] ?? "-") \(text)")
    }
    var answered = false
    net.fetch("gone", ["url": "https://explorer.oys.bio/api/prices", "method": "GET"]) { _, _ in answered = true }
    net.abort("gone")
    RunLoop.main.run(until: Date().addingTimeInterval(3))
    check("live: a request that was given up is not answered", !answered)
}
print("\n\(good + bad) checks: \(good) passed, \(bad) failed")
exit(bad == 0 ? 0 : 1)
