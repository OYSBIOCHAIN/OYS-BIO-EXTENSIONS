package bio.oys.wallet;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** The rules of Router and Net without a browser. With "live" as argument Net also asks the five hosts (reads only). */
final class UnitTest {
    static int good, bad;
    static void check(String what, boolean ok) { if (ok) good++; else bad++; System.out.println((ok ? "PASS " : "FAIL ") + what); }

    static final class Ear implements Router.Port {
        final List<JSONObject> got = new ArrayList<>();
        @Override public void send(String json) { got.add(new JSONObject(json)); }
        JSONObject last() { return got.isEmpty() ? new JSONObject() : got.get(got.size() - 1); }
    }
    static final class Quiet implements Router.Host {
        int opened, closed; String copied;
        @Override public void openApproval(int id) { opened++; }
        @Override public void showApproval() { }
        @Override public void closeApproval() { closed++; }
        @Override public void localLoad(Router.Answer a) { a.done(new JSONObject(), null); }
        @Override public void localWrite(JSONObject s, JSONArray d, Router.Answer a) { a.done(null, null); }
        @Override public void http(String k, JSONObject q, Router.Answer a) { a.done(null, k); }
        @Override public void abort(String k) { }
        @Override public void copy(String t, boolean s) { copied = t; }
        @Override public void save(String n, String t, Router.Answer a) { }
        @Override public void badge(String t) { }
        @Override public void backAnswered(int id, boolean h) { }
    }

    public static void main(String[] a) throws Exception {
        Quiet h = new Quiet();
        Router r = new Router(h);
        Ear core = new Ear(), page = new Ear(), site = new Ear(), frame = new Ear(), other = new Ear();
        String S = "https://app.example";
        r.fromCore(core, "{\"t\":\"hello\"}");
        r.fromPage("main", page, "{\"t\":\"send\",\"n\":1,\"msg\":{\"type\":\"oys-ui\",\"action\":\"state\"}}");
        check("nothing reaches the background before it listens", core.got.isEmpty());
        r.fromCore(core, "{\"t\":\"ready\"}");
        check("then it does, with the wallet as sender", core.last().getJSONObject("sender").getString("url").equals(Router.ORIGIN + "/popup.html") && core.last().getJSONObject("sender").getString("id").equals(Router.ID));
        r.fromCore(core, "{\"t\":\"reply\",\"ref\":" + core.last().getLong("ref") + ",\"r\":{\"ok\":true}}");
        check("the answer goes to the page that asked", page.last().getInt("n") == 1 && page.last().getJSONObject("r").getBoolean("ok"));
        r.fromPage("main", page, "{\"t\":\"send\",\"n\":2,\"msg\":{\"type\":\"oys-rpc\",\"method\":\"eth_accounts\"}}");
        check("a page of the wallet cannot speak as a site", page.last().has("error"));

        int tab = r.openTab(), n = core.got.size();
        r.fromSite(tab, frame, S, false, "{\"hello\":1}");
        check("a frame gets no answer", frame.got.isEmpty() && core.got.size() == n);
        for (String o : new String[] { "http://app.example", "null", "", "file://", "://", "https://", Router.ORIGIN, "HTTPS://OYSBIO-WALLET.INVALID", "data:", "chrome-extension://abc", "https://a/b" }) {
            Ear e = new Ear();
            r.fromSite(tab, e, o, true, "{\"hello\":1}");
            check("no site: [" + o + "]", e.got.isEmpty());
        }
        r.fromSite(tab, site, S, true, "{\"n\":1,\"id\":\"x\",\"method\":\"eth_accounts\"}");
        check("a message without the name of its document is dropped", core.got.size() == n && site.got.isEmpty());
        r.fromSite(tab, site, S, true, "{\"hello\":1}");
        String doc = site.last().getString("doc");
        r.fromSite(tab, site, S, true, new JSONObject().put("doc", doc).put("n", 1).put("id", "x").put("method", "eth_accounts").put("type", "oys-ui").put("action", "reset").put("sender", new JSONObject().put("url", Router.ORIGIN + "/popup.html")).toString());
        JSONObject m = core.last(), s = m.getJSONObject("sender");
        check("a site is always a site, whatever it writes", m.getJSONObject("msg").getString("type").equals("oys-rpc") && !m.getJSONObject("msg").has("action") && s.getString("origin").equals(S) && s.getString("url").equals(S + "/") && s.getJSONObject("tab").getInt("id") == tab && s.getString("documentId").equals(doc));
        r.fromSite(tab, other, "https://evil.example", true, new JSONObject().put("doc", doc).put("n", 1).put("id", "x").put("method", "eth_accounts").toString());
        check("another origin with the same name is dropped", core.last() == m && other.got.isEmpty());
        r.fromCore(core, new JSONObject().put("t", "tab.send").put("n", 5).put("tab", tab).put("doc", doc).put("msg", new JSONObject().put("type", "oys-rpc-result")).toString());
        check("a result goes to the document that asked", site.last().has("m") && !core.last().has("error"));
        r.fromSite(tab, other, "https://evil.example", true, "{\"hello\":1}");
        int before = other.got.size(), was = site.got.size();
        r.fromCore(core, new JSONObject().put("t", "tab.send").put("n", 6).put("tab", tab).put("doc", doc).put("msg", new JSONObject().put("type", "oys-rpc-result").put("result", "0xsig")).toString());
        check("after another page came into the tab, its result goes to nobody", core.last().has("error") && other.got.size() == before && site.got.size() == was);
        r.fromSite(tab, site, S, true, new JSONObject().put("doc", doc).put("n", 2).put("id", "y").put("method", "eth_accounts").toString());
        check("the page that left is not heard any more", core.last().has("error"));
        StringBuilder deep = new StringBuilder("{\"hello\":");
        for (int i = 0; i < 900_000; i++) deep.append('[');
        r.fromSite(tab, other, S, true, deep.toString());
        StringBuilder big = new StringBuilder("{\"hello\":\"");
        while (big.length() <= Router.MAX_PAGE_MESSAGE) big.append("0123456789012345678901234567890123456789");
        r.fromSite(tab, other, S, true, big.append("\"}").toString());
        check("deep brackets and a message that is too long do nothing", other.got.size() == before);
        String d2 = other.got.get(0).getString("doc");
        n = core.got.size();
        for (int i = 0; i < 300; i++) r.fromSite(tab, other, "https://evil.example", true, new JSONObject().put("doc", d2).put("n", i).put("id", "q" + i).put("method", "eth_blockNumber").toString());
        check("a page has at most " + Router.MAX_WAITING_PER_PAGE + " requests under way", core.got.size() - n == Router.MAX_WAITING_PER_PAGE && other.last().has("error"));

        r.fromCore(core, "{\"t\":\"window.create\",\"n\":9,\"url\":\"https://evil.example/\"}");
        check("no other window than the approval screen", h.opened == 0 && core.last().has("error"));
        r.fromCore(core, "{\"t\":\"window.create\",\"n\":9,\"url\":\"" + Router.ORIGIN + "/popup.html?approve=1\"}");
        int id = core.last().getJSONObject("r").getInt("id");
        r.fromPage("main", page, "{\"t\":\"close\"}");
        check("only the approval screen closes itself", h.opened == 1 && h.closed == 0);
        r.fromPage("approve", page, "{\"t\":\"close\"}");
        check("closing it tells the background", h.closed == 1 && core.last().getString("t").equals("window.removed") && core.last().getInt("id") == id);
        r.fromCore(core, "{\"t\":\"window.update\",\"n\":10,\"id\":" + id + "}");
        check("a window that is gone cannot be shown again", core.last().has("error"));
        r.closeTab();
        check("closing the page tells the background", core.last().getString("t").equals("tab.removed"));
        r.fromSite(tab, other, S, true, "{\"hello\":1}");
        check("and it is not heard after that", other.last().has("error"));
        r.fromPage("main", page, "not json"); r.fromCore(core, "[]"); r.fromSite(tab, site, S, true, "{");
        check("text that is no message does nothing", true);

        for (String u : new String[] { "https://rpc.oys.bio/", "https://explorer.oys.bio/api/prices?x=1", "https://EMAIL.oys.bio/api", "https://rpc.oys.bio:443/" }) check("read by the app: " + u, Net.allowed(u) != null);
        for (String u : new String[] { "http://rpc.oys.bio/", "https://rpc.oys.bio.evil.example/", "https://evil.example/rpc.oys.bio", "https://u@rpc.oys.bio/", "https://rpc.oys.bio@evil.example/", "https://rpc.oys.bio:8443/", "https://oys.bio/", "https://app.oys.bio/", "file:///etc/hosts", "https://evil.example\\@rpc.oys.bio/", "", "//rpc.oys.bio/" }) check("not read by the app: [" + u + "]", Net.allowed(u) == null);

        if (a.length > 0 && a[0].equals("live")) {
            Net net = new Net("test");
            live(net, "GET", "https://explorer.oys.bio/api/prices", null, 200);
            live(net, "GET", "https://explorer-testnet.oys.bio/api/prices", null, 200);
            String q = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\",\"params\":[]}";
            live(net, "POST", "https://rpc.oys.bio/", q, 200);
            live(net, "POST", "https://testnet-rpc.oys.bio/", q, 200);
            live(net, "POST", "https://email.oys.bio/api/wallet-state/query", "{}", 400);
            live(net, "POST", "https://explorer.oys.bio/api/chat/relay", "{}", 400);
            net.stop();
        }
        System.out.println("\n" + (good + bad) + " checks: " + good + " passed, " + bad + " failed");
        System.exit(bad == 0 ? 0 : 1);
    }

    static void live(Net net, String method, String url, String body, int want) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        int[] got = { 0 };
        String[] text = { "" };
        JSONObject q = new JSONObject().put("url", url).put("method", method).put("headers", new JSONObject().put("content-type", "application/json"));
        if (body != null) q.put("body", body);
        net.fetch("t" + url, q, (r, e) -> { if (r != null) { got[0] = r.getInt("status"); text[0] = new String(java.util.Base64.getDecoder().decode(r.getString("body"))); } else text[0] = e; done.countDown(); });
        done.await(40, TimeUnit.SECONDS);
        check("live: " + method + " " + url + " -> " + got[0] + " " + text[0].substring(0, Math.min(90, text[0].length())), got[0] == want);
    }
}
