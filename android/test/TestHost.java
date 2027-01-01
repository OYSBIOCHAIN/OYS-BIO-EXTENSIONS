package bio.oys.wallet;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** The app's own Router on a computer: one JSON line in for each message, one out. web.test.mjs is the phone around it. */
final class TestHost implements Router.Host {
    private final PrintStream out = new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), true, StandardCharsets.UTF_8);
    private final Map<Integer, Router.Answer> answers = new HashMap<>();
    private final JSONObject store = new JSONObject();
    private int asked;

    public static void main(String[] a) throws Exception {
        TestHost h = new TestHost();
        Router r = new Router(h);
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null;) {
            JSONObject m = new JSONObject(line);
            String port = m.optString("port"), json = m.optString("json");
            Router.Port p = text -> h.say(new JSONObject().put("port", port).put("json", text));
            switch (m.getString("do")) {
                case "core": r.fromCore(p, json); break;
                case "page": r.fromPage(m.getString("view"), p, json); break;
                case "site": r.fromSite(m.getInt("tab"), p, m.getString("origin"), m.getBoolean("main"), json); break;
                case "openTab": h.say(new JSONObject().put("op", "tab").put("id", r.openTab())); break;
                case "closeTab": r.closeTab(); break;
                case "closeWindow": r.closeWindow(); break;
                case "back": h.say(new JSONObject().put("op", "asked").put("ok", r.askBack(m.getInt("id")))); break;
                case "store": for (String k : m.getJSONObject("all").keySet()) h.store.put(k, m.getJSONObject("all").getString(k)); break; // what an earlier run left on the phone
                case "wake": r.wake(); break;
                case "answer": { Router.Answer x = h.answers.remove(m.getInt("id")); if (x != null) x.done(m.opt("r"), m.has("error") ? m.getString("error") : null); break; }
                default: throw new IllegalArgumentException(line);
            }
        }
    }

    private void say(JSONObject m) { out.println(m); }
    @Override public void openApproval(int id) { say(new JSONObject().put("op", "open").put("id", id)); }
    @Override public void showApproval() { say(new JSONObject().put("op", "show")); }
    @Override public void closeApproval() { say(new JSONObject().put("op", "close")); }
    @Override public void localLoad(Router.Answer a) { a.done(new JSONObject(store.toString()), null); }
    @Override public void localWrite(JSONObject set, JSONArray del, Router.Answer a) {
        for (String k : set.keySet()) store.put(k, set.getString(k));
        for (int i = 0; i < del.length(); i++) store.remove(del.getString(i));
        say(new JSONObject().put("op", "stored").put("all", new JSONObject(store.toString())));
        a.done(null, null);
    }
    @Override public void http(String key, JSONObject q, Router.Answer a) { answers.put(++asked, a); say(new JSONObject().put("op", "http").put("id", asked).put("key", key).put("q", q)); }
    @Override public void abort(String key) { say(new JSONObject().put("op", "abort").put("key", key)); }
    @Override public void copy(String text, boolean secret) { say(new JSONObject().put("op", "copy").put("text", text).put("secret", secret)); }
    @Override public void save(String name, String text, Router.Answer a) { say(new JSONObject().put("op", "save").put("name", name).put("text", text)); a.done(null, null); }
    @Override public void badge(String text) { say(new JSONObject().put("op", "badge").put("text", text)); }
    @Override public void backAnswered(int id, boolean handled) { say(new JSONObject().put("op", "back").put("id", id).put("handled", handled)); }
}
