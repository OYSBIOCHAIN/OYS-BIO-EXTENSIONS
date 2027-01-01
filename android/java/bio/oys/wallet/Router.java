package bio.oys.wallet;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Carries the messages between the three kinds of page: the background (core.html), the wallet's own pages and the site in the browser.
 * It says who sent a message; a page never does. No Android class is used here, so test/ runs this same code on a computer.
 * Everything happens on one thread (the main thread of the app).
 */
final class Router {
    /** One document that listens. What is sent to a document that is gone is dropped. */
    interface Port { void send(String json); }

    /** What the app does for the pages. An answer comes later through Answer, on the same thread. */
    interface Host {
        void openApproval(int id);
        void showApproval();
        void closeApproval();
        void localLoad(Answer a);
        void localWrite(JSONObject set, JSONArray del, Answer a);
        void http(String key, JSONObject request, Answer a);
        void abort(String key);
        void copy(String text, boolean secret);
        void save(String name, String text, Answer a);
        void badge(String text);
        void backAnswered(int id, boolean handled);
    }

    interface Answer { void done(Object result, String error); }

    static final String ORIGIN = "https://oysbio-wallet.invalid"; // never a host of the internet: every file of it comes from the APK
    static final String ID = "bio.oys.wallet";
    static final int MAX_PAGE_MESSAGE = 2_000_000;
    static final int MAX_WAITING_PER_PAGE = 200;

    private static final class Waiting {
        final Port port; final Object n; final String doc;
        Waiting(Port port, Object n, String doc) { this.port = port; this.n = n; this.doc = doc; }
    }

    private final Host host;
    private Port core;
    private boolean coreReady;
    private final List<JSONObject> early = new ArrayList<>();
    private final Map<Long, Waiting> waiting = new HashMap<>();
    private long refs;
    private final Map<String, Port> pages = new HashMap<>(); // the wallet's own pages by view: "main", "approve"
    private int windows, openWindow;
    // the page in the browser
    private int tabs, tab;
    private Port tabPort;
    private String tabDoc, tabOrigin;

    Router(Host host) { this.host = host; }

    // ---- the background ----
    void fromCore(Port p, String json) {
        try {
            JSONObject m = new JSONObject(json);
            Object n = m.opt("n");
            switch (m.optString("t")) {
                case "hello": core = p; break;
                case "ready": {
                    coreReady = true;
                    List<JSONObject> list = new ArrayList<>(early);
                    early.clear();
                    for (JSONObject x : list) core.send(x.toString());
                    break;
                }
                case "reply": {
                    Waiting w = waiting.remove(m.getLong("ref"));
                    if (w != null) answer(w.port, w.n, m.opt("r"), m.has("error") ? m.getString("error") : null);
                    break;
                }
                case "changed": for (Port x : new ArrayList<>(pages.values())) x.send(json); break;
                case "local.load": host.localLoad((r, e) -> answer(p, n, r, e)); break;
                case "local.write": host.localWrite(m.getJSONObject("set"), m.getJSONArray("del"), (r, e) -> answer(p, n, r, e)); break;
                case "window.create": {
                    if (!(ORIGIN + "/popup.html?approve=1").equals(m.optString("url"))) { answer(p, n, null, "Unknown window."); break; }
                    openWindow = ++windows;
                    host.openApproval(openWindow);
                    answer(p, n, new JSONObject().put("id", openWindow), null);
                    break;
                }
                case "window.update": {
                    if (openWindow == 0 || m.optInt("id") != openWindow) { answer(p, n, null, "No window with this id."); break; }
                    host.showApproval();
                    answer(p, n, new JSONObject().put("id", openWindow), null);
                    break;
                }
                case "tabs": {
                    JSONArray list = new JSONArray();
                    if (tab != 0) list.put(new JSONObject().put("id", tab));
                    answer(p, n, list, null);
                    break;
                }
                case "tab.send": {
                    // to the document that asked, or to nobody
                    String doc = m.isNull("doc") ? null : m.getString("doc");
                    if (tab == 0 || m.optInt("tab") != tab || tabPort == null || (doc != null && !doc.equals(tabDoc))) { answer(p, n, null, "No page with this id."); break; }
                    tabPort.send(new JSONObject().put("m", m.getJSONObject("msg")).toString());
                    answer(p, n, null, null);
                    break;
                }
                case "badge": host.badge(m.optString("text")); break;
                default: service("core", p, m, n);
            }
        } catch (JSONException e) { /* not a message of this app */ }
    }

    // ---- the wallet's own pages (the caller has checked the origin and the frame) ----
    void fromPage(String view, Port p, String json) {
        try {
            JSONObject m = new JSONObject(json);
            Object n = m.opt("n");
            switch (m.optString("t")) {
                case "hello": pages.put(view, p); break;
                case "send": {
                    JSONObject msg = m.getJSONObject("msg");
                    if (!"oys-ui".equals(msg.optString("type"))) { answer(p, n, null, "Not allowed."); break; }
                    toCore(new JSONObject().put("t", "msg").put("msg", msg)
                        .put("sender", new JSONObject().put("id", ID).put("origin", ORIGIN).put("url", ORIGIN + "/popup.html")), new Waiting(p, n, null));
                    break;
                }
                case "session": toCore(new JSONObject().put("t", "session").put("op", m.optString("op")).put("arg", m.opt("arg")), new Waiting(p, n, null)); break;
                case "close": if ("approve".equals(view)) closeWindow(); break;
                case "copy": host.copy(m.getString("text"), m.optBoolean("secret", true)); answer(p, n, null, null); break;
                case "save": host.save(m.optString("name"), m.getString("text"), (r, e) -> answer(p, n, r, e)); break;
                case "back": host.backAnswered(m.optInt("id"), m.optBoolean("ok")); break;
                default: service(view, p, m, n);
            }
        } catch (JSONException e) { /* not a message of this app */ }
    }

    private void service(String from, Port p, JSONObject m, Object n) {
        switch (m.optString("t")) {
            case "http": host.http(from + ":" + n, m, (r, e) -> answer(p, n, r, e)); break;
            case "abort": host.abort(from + ":" + m.opt("id")); break;
            default: if (n != null) answer(p, n, null, "Unknown request.");
        }
    }

    // ---- the page in the browser ----
    /** A new page view of the browser. Returns its id, to be given with each message of it. */
    int openTab() {
        closeTab();
        tab = ++tabs;
        return tab;
    }

    void closeTab() {
        if (tab == 0) return;
        int gone = tab;
        tab = 0; tabPort = null; tabDoc = null; tabOrigin = null;
        try { toCore(new JSONObject().put("t", "tab.removed").put("id", gone), null); } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    /**
     * A message of a site. origin and mainFrame come from the WebView. The first message of a document gets a name for it, which only this
     * document knows; its later messages carry the name, so nothing of a page that is gone counts for the page that is there now.
     */
    void fromSite(int id, Port p, String origin, boolean mainFrame, String json) {
        if (id == 0 || id != tab || !mainFrame || !isSite(origin) || json == null || json.length() > MAX_PAGE_MESSAGE) return;
        try {
            JSONObject m = new JSONObject(json);
            if (m.has("hello")) {
                tabDoc = UUID.randomUUID().toString(); tabOrigin = origin; tabPort = p;
                p.send(new JSONObject().put("doc", tabDoc).toString());
                return;
            }
            if (tabDoc == null || !tabDoc.equals(m.optString("doc")) || !origin.equals(tabOrigin)) return;
            tabPort = p;
            int open = 0;
            for (Waiting w : waiting.values()) if (tabDoc.equals(w.doc)) open++;
            if (open >= MAX_WAITING_PER_PAGE) { answer(p, m.opt("n"), null, "Too many requests at once."); return; }
            JSONObject msg = new JSONObject().put("type", "oys-rpc").put("id", m.optString("id")).put("method", m.optString("method"));
            JSONObject q = new JSONObject().put("t", "msg").put("msg", msg);
            if (m.has("params")) q.put("params", m.getString("params")); // JSON text, read by the background page alone
            toCore(q.put("sender", new JSONObject().put("id", ID).put("origin", origin).put("url", origin + "/")
                .put("frameId", 0).put("documentId", tabDoc).put("tab", new JSONObject().put("id", tab).put("url", origin + "/"))), new Waiting(p, m.opt("n"), tabDoc));
        } catch (JSONException e) { /* a page can send anything */ } catch (StackOverflowError e) { /* ... also thousands of brackets */ }
    }

    static boolean isSite(String origin) {
        return origin != null && origin.startsWith("https://") && origin.length() > 8 && !origin.equalsIgnoreCase(ORIGIN) && origin.indexOf('/', 8) < 0;
    }

    // ---- the app ----
    /** The approval screen is gone: closed by its page, by Back, or with the app. What waits is answered "rejected" by the background. */
    void closeWindow() {
        if (openWindow == 0) return;
        int gone = openWindow;
        openWindow = 0;
        pages.remove("approve");
        host.closeApproval();
        try { toCore(new JSONObject().put("t", "window.removed").put("id", gone), null); } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    boolean windowOpen() { return openWindow != 0; }

    void wake() { try { if (coreReady) toCore(new JSONObject().put("t", "wake"), null); } catch (JSONException e) { throw new IllegalStateException(e); } }

    /** Asks the main page whether it can go back; the answer comes through Host.backAnswered. false: there is no page to ask. */
    boolean askBack(int id) {
        Port p = pages.get("main");
        if (p == null) return false;
        try { p.send(new JSONObject().put("t", "back").put("id", id).toString()); } catch (JSONException e) { return false; }
        return true;
    }

    private void toCore(JSONObject m, Waiting w) throws JSONException {
        if (w != null) { long ref = ++refs; waiting.put(ref, w); m.put("ref", ref); }
        if (coreReady) core.send(m.toString()); else early.add(m);
    }

    private static void answer(Port p, Object n, Object r, String error) {
        try {
            JSONObject m = new JSONObject().put("t", "answer").put("n", n);
            if (error != null) m.put("error", error); else m.put("r", r == null ? JSONObject.NULL : r);
            p.send(m.toString());
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }
}
