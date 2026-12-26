package app.ccreader.phone;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.util.function.Consumer;

/** 应用内更新：从电脑取新安装包，交给系统安装。系统要求签名和现在这个一样，换不成别的应用 */
class Updater {
    private static boolean running = false;
    static volatile Consumer<JSONObject> emit = o -> { };
    static volatile String apk = "";

    static synchronized void run(Context c, String base, Consumer<JSONObject> to) {
        if (running) return;
        running = true;
        emit = to;
        apk = base + "/app.apk";
        Context app = c.getApplicationContext();
        new Thread(() -> {
            try { install(app); } catch (Exception e) { failed(app); } finally { synchronized (Updater.class) { running = false; } }
        }).start();
    }

    static void tell(String state, int n) {
        JSONObject o = new JSONObject();
        try { o.put("type", "update").put("state", state).put("n", n); } catch (JSONException ignored) { }
        emit.accept(o);
    }

    /** 有的手机不让应用自己装：改用浏览器下载，用户点开安装 */
    static void failed(Context c) {
        tell("error", 0);
        try { c.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(apk)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (RuntimeException ignored) { }
    }

    private static void install(Context c) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(apk).openConnection(Proxy.NO_PROXY);
        h.setConnectTimeout(15000);
        h.setReadTimeout(30000);
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        int id = -1;
        try {
            if (h.getResponseCode() != 200) throw new IOException("HTTP " + h.getResponseCode());
            long size = h.getContentLengthLong(), n = 0;
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(c.getPackageName());
            id = pi.createSession(p);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = h.getInputStream(); OutputStream out = s.openWrite("app", 0, size)) {
                    byte[] b = new byte[65536];
                    int last = -1;
                    for (int k; (k = in.read(b)) > 0; ) {
                        out.write(b, 0, k);
                        n += k;
                        int pct = size > 0 ? (int) (n * 100 / size) : 0;
                        if (pct != last) { last = pct; tell("progress", pct); }
                    }
                    if (size > 0 && n != size) throw new IOException("short");
                    s.fsync(out);
                }
                // 系统要往里面填结果，所以得是可变的；指明了接收者，别的应用收不到也发不进来
                PendingIntent done = PendingIntent.getBroadcast(c, id, new Intent(c, InstallReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                s.commit(done.getIntentSender());
                id = -1;
            }
        } finally {
            h.disconnect();
            if (id >= 0) try { pi.abandonSession(id); } catch (RuntimeException ignored) { }
        }
    }
}
