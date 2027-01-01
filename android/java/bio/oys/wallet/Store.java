package bio.oys.wallet;

import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

/**
 * storage.local of the wallet: one file in the private folder of the app that is never backed up. The recovery phrase and the keys are in
 * it only inside the box that the wallet sealed with the password (core/vault.js). Each write replaces the whole file or nothing.
 */
final class Store {
    private final AtomicFile file;
    private JSONObject data;

    Store(File dir) { file = new AtomicFile(new File(dir, "wallet.json")); }

    /** key -> the value as JSON text. A file that cannot be read is an error, never an empty wallet. */
    synchronized JSONObject load() throws IOException, JSONException {
        if (data == null) {
            boolean there = file.getBaseFile().exists() || new File(file.getBaseFile().getPath() + ".bak").exists();
            data = there ? new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8)) : new JSONObject();
        }
        return data;
    }

    synchronized void write(JSONObject set, JSONArray del) throws IOException, JSONException {
        JSONObject next = new JSONObject();
        for (Iterator<String> i = load().keys(); i.hasNext();) { String k = i.next(); next.put(k, data.get(k)); }
        for (Iterator<String> i = set.keys(); i.hasNext();) { String k = i.next(); next.put(k, set.getString(k)); }
        for (int i = 0; i < del.length(); i++) next.remove(del.getString(i));
        byte[] bytes = next.toString().getBytes(StandardCharsets.UTF_8);
        FileOutputStream out = file.startWrite();
        try {
            out.write(bytes);
            out.flush();
            out.getFD().sync();
            file.finishWrite(out);
        } catch (IOException e) { file.failWrite(out); throw e; }
        if (file.getBaseFile().length() != bytes.length) throw new IOException("not written");
        data = next;
    }
}
