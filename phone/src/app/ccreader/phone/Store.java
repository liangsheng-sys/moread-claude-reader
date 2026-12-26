package app.ccreader.phone;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 手机上的存储：
 *  - 页面、程序文件、书目 / 批注等读取类接口：连得上就用电脑上的（没变只回一句 304），连不上就用上次的；
 *  - 书的文件：存下来之后都从手机读。
 * 写操作（进度、批注……）不经过这里，由页面自己排队补发（web/m/outbox.js）。
 */
class Store {
    private static final String TAG = "ccreader";
    private static final Pattern FILE = Pattern.compile("/api/books/([\\w-]+)/file");
    private static final Pattern KEEP = Pattern.compile(
        "/m/[\\w.-]*|/[\\w-]+\\.(?:js|css|svg)|/vendor/[\\w./-]+|/locales/[\\w-]+\\.js"
        + "|/api/books|/api/books/[\\w-]+(?:/(?:cover|annotations|messages|knowledge|lang|ocr|notes|attachments/[\\w.-]+))?|/api/status|/api/m/prefs");
    private static final Pattern COVER = Pattern.compile("/cover\\?v=[1-9]\\d*$");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d+)-(\\d*)");
    private static final int CONNECT_MS = 5000, READ_MS = 25000;

    private final Context ctx;
    private final File pages, books;
    private final Consumer<JSONObject> emit;
    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final Map<String, Boolean> saving = new ConcurrentHashMap<>();   // id → 还要不要（删掉就停）
    private volatile long offlineUntil = 0;   // 刚失败过：这段时间里直接用存着的，不让每个请求都等一遍超时

    Store(Context ctx, Consumer<JSONObject> emit) {
        this.ctx = ctx;
        this.emit = emit;
        pages = new File(ctx.getFilesDir(), "pages");
        books = new File(ctx.getFilesDir(), "books");
        pages.mkdirs();
        books.mkdirs();
    }

    /** 飞行模式之类：Tailscale 的虚拟网络还在，往里发只会白等，所以看除它之外还有没有网 */
    private boolean noNetwork() {
        ConnectivityManager m = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        for (Network n : m.getAllNetworks()) {
            NetworkCapabilities c = m.getNetworkCapabilities(n);
            if (c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return false;
        }
        return true;
    }

    void retryNow() { offlineUntil = 0; }

    /** 手机里有没有书库页（有就不用等连上，先打开） */
    boolean hasHome(String base) { return new File(pages, sha(base + "/m/")).exists(); }

    // Tailscale 隔一阵没联系后，第一次重新接上可能要二十几秒（2026-12-26 实测 21 秒）。每 5 秒重新敲一次门，
    // 一次等很久反而不行：系统重发的间隔越拉越长，路通了还在傻等。
    private static final int KNOCK_MS = 60000;
    private Thread knocking = null;

    /** 一直敲到连上或者超时。done 收到 null = 连上了，否则是原因（给人看的）。已经在敲就不重复，force 时换新的 */
    synchronized void knock(String base, boolean force, Consumer<String> done) {
        if (knocking != null && knocking.isAlive()) { if (!force) return; knocking.interrupt(); }
        knocking = new Thread(() -> {
            long end = SystemClock.elapsedRealtime() + KNOCK_MS;
            String why;
            do {
                long t = SystemClock.elapsedRealtime();
                why = tryOnce(base);
                if (Thread.interrupted()) return;
                if (why == null) { offlineUntil = 0; done.accept(null); return; }
                try { Thread.sleep(Math.max(300, 2500 - (SystemClock.elapsedRealtime() - t))); } catch (InterruptedException e) { return; }
            } while (SystemClock.elapsedRealtime() < end);
            done.accept(why);
        });
        knocking.start();
    }

    private static String tryOnce(String base) {
        HttpURLConnection c = null;
        try {
            c = open(base + "/m/");
            c.setReadTimeout(8000);
            c.setRequestMethod("HEAD");
            int code = c.getResponseCode();
            if (code == 200) return null;
            return code >= 500 ? "电脑连上了，但阅读器没有回应（" + code + "）。" : "电脑拒绝了这次连接（" + code + "）。";
        } catch (UnknownHostException e) {
            return "手机找不到「" + Uri.parse(base).getHost() + "」：Tailscale 没连上，或者里面的 DNS 开关关着。";
        } catch (SocketTimeoutException e) {
            return "等了一分钟，电脑没有回应。";
        } catch (IOException e) {
            return String.valueOf(e.getMessage());
        } finally { if (c != null) c.disconnect(); }
    }

    private void reconnect(String base) {
        knock(base, false, why -> {
            if (why != null) return;
            JSONObject o = new JSONObject();
            try { o.put("type", "online"); } catch (JSONException ignored) { }
            emit.accept(o);
        });
    }

    // ---------- 拦下页面的读取请求 ----------

    WebResourceResponse intercept(String base, WebResourceRequest r) {
        String url = r.getUrl().toString(), method = r.getMethod();
        if (!url.startsWith(base + "/") || !(method.equals("GET") || method.equals("HEAD"))) return null;
        String path = r.getUrl().getPath();
        if (path == null) return null;
        try {
            Matcher m = FILE.matcher(path);
            if (m.matches()) {
                File f = bookFile(m.group(1));
                return f.exists() ? serveFile(f, r, method.equals("HEAD")) : null;
            }
            if (!method.equals("GET") || !KEEP.matcher(path).matches()) return null;
            return page(base, url, path);
        } catch (Exception e) {
            Log.w(TAG, "intercept " + path, e);
            return null;
        }
    }

    private WebResourceResponse page(String base, String url, String path) throws IOException {
        // PDF 的字体、编码表随应用带着：没联网时打开从没看过的 PDF 也不缺
        if (path.startsWith("/vendor/pdfjs/cmaps/") || path.startsWith("/vendor/pdfjs/standard_fonts/")) {
            try { return reply(200, "OK", "application/octet-stream", null, new HashMap<>(), ctx.getAssets().open(path.substring(1))); } catch (IOException ignored) { }
        }
        // /m/reader.html?id=… 每本书地址不同，页面是同一份
        if (path.startsWith("/m/") && url.indexOf('?') > 0) url = url.substring(0, url.indexOf('?'));
        String key = sha(url);
        File body = new File(pages, key), meta = new File(pages, key + ".json");
        JSONObject had = body.exists() ? readJson(meta) : null;
        // 封面地址带着版本号（?v=），换了封面地址就变：存过的直接用，不去问电脑
        if (had != null && COVER.matcher(url).find()) {
            WebResourceResponse r = stored(body, had, false);
            Map<String, String> h = new HashMap<>(r.getResponseHeaders());
            h.put("Cache-Control", "max-age=31536000, immutable");
            r.setResponseHeaders(h);
            return r;
        }
        if (SystemClock.elapsedRealtime() >= offlineUntil && !(had != null && noNetwork())) {
            HttpURLConnection c = null;
            try {
                c = open(url);
                if (had != null) c.setReadTimeout(8000);   // 有存着的可用，不必久等
                if (had != null && had.has("etag")) c.setRequestProperty("If-None-Match", had.optString("etag"));
                int code = c.getResponseCode();
                offlineUntil = 0;
                if (code == 304 && had != null) return stored(body, had, false);
                if (code == 200) {
                    byte[] data = readAll(c.getInputStream());
                    JSONObject info = new JSONObject();
                    try {
                        info.put("type", c.getContentType());
                        if (c.getHeaderField("ETag") != null) info.put("etag", c.getHeaderField("ETag"));
                    } catch (JSONException ignored) { }
                    // 手机存不下了：这次照样给页面，只是没存
                    try {
                        synchronized (this) {
                            write(body, data);
                            write(meta, info.toString().getBytes(StandardCharsets.UTF_8));
                        }
                    } catch (IOException e) { Log.w(TAG, "keep " + path, e); }
                    return typed(200, "OK", info.optString("type"), new HashMap<>(), new ByteArrayInputStream(data));
                }
                // 电脑上的阅读器没开（502 之类）：当作没连上
                if (code >= 500 && had != null) return stored(body, had, true);
                InputStream err = c.getErrorStream();
                return typed(code, "Error", c.getContentType(), new HashMap<>(), new ByteArrayInputStream(err == null ? new byte[0] : readAll(err)));
            } catch (IOException e) {
                if (c != null) c.disconnect();
                offlineUntil = SystemClock.elapsedRealtime() + 15000;
                reconnect(base);   // 先用存着的，后台接着连，连上了告诉页面
            }
        }
        if (had != null) { reconnect(base); return stored(body, had, true); }
        return reply(504, "Offline", "application/json", "utf-8", offlineHeader(), new ByteArrayInputStream("{\"error\":\"offline\"}".getBytes(StandardCharsets.UTF_8)));
    }

    private static Map<String, String> offlineHeader() {
        Map<String, String> h = new HashMap<>();
        h.put("X-CC-Offline", "1");
        return h;
    }

    private WebResourceResponse stored(File body, JSONObject meta, boolean offline) throws IOException {
        byte[] data;
        synchronized (this) { data = readAll(new FileInputStream(body)); }
        return typed(200, "OK", meta.optString("type"), offline ? offlineHeader() : new HashMap<>(), new ByteArrayInputStream(data));
    }

    private WebResourceResponse typed(int code, String reason, String type, Map<String, String> h, InputStream in) {
        String mime = type == null || type.isEmpty() ? "application/octet-stream" : type.split(";")[0].trim();
        boolean text = mime.startsWith("text/") || mime.contains("json") || mime.contains("javascript") || mime.contains("svg");
        return reply(code, reason, mime, text ? "utf-8" : null, h, in);
    }

    private WebResourceResponse reply(int code, String reason, String mime, String charset, Map<String, String> h, InputStream in) {
        h.put("Cache-Control", "no-store");   // 存不存由这里管，浏览器别再存一份
        return new WebResourceResponse(mime, charset, code, reason, h, in);
    }

    /** 存在手机里的书：支持只取一段（PDF 按页取） */
    private WebResourceResponse serveFile(File f, WebResourceRequest r, boolean head) throws IOException {
        long size = f.length(), from = 0, to = size - 1;
        int code = 200;
        String range = null;
        for (Map.Entry<String, String> e : r.getRequestHeaders().entrySet()) if (e.getKey().equalsIgnoreCase("range")) range = e.getValue();
        Map<String, String> h = new HashMap<>();
        h.put("Accept-Ranges", "bytes");
        h.put("ETag", "\"saved-" + size + "\"");
        Matcher m = range == null ? null : RANGE.matcher(range);
        if (m != null && m.matches()) {
            from = Long.parseLong(m.group(1));
            if (!m.group(2).isEmpty()) to = Math.min(to, Long.parseLong(m.group(2)));
            if (from > to) {
                h.put("Content-Range", "bytes */" + size);
                return reply(416, "Range Not Satisfiable", "application/octet-stream", null, h, new ByteArrayInputStream(new byte[0]));
            }
            code = 206;
            h.put("Content-Range", "bytes " + from + "-" + to + "/" + size);
        }
        h.put("Content-Length", String.valueOf(to - from + 1));
        String type = readJson(new File(books, f.getName() + ".json")).optString("type", "application/octet-stream");
        InputStream in = head ? new ByteArrayInputStream(new byte[0]) : new Slice(new FileInputStream(f), from, to - from + 1);
        return reply(code, code == 206 ? "Partial Content" : "OK", type.split(";")[0], null, h, in);
    }

    private static class Slice extends InputStream {
        private final FileInputStream in;
        private long left;
        Slice(FileInputStream in, long from, long len) throws IOException { this.in = in; left = len; in.getChannel().position(from); }
        @Override public int read() throws IOException { if (left <= 0) return -1; int b = in.read(); if (b >= 0) left--; return b; }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = in.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }
        @Override public int available() { return (int) Math.min(left, Integer.MAX_VALUE); }
        @Override public void close() throws IOException { in.close(); }
    }

    // ---------- 把书存到手机 ----------

    private File bookFile(String id) { return new File(books, id); }

    JSONObject saved() {
        JSONObject o = new JSONObject();
        File[] list = books.listFiles();
        if (list != null) for (File f : list) if (!f.getName().contains(".")) try { o.put(f.getName(), f.length()); } catch (JSONException ignored) { }
        return o;
    }

    void save(String base, String id) {
        if (!id.matches("[\\w-]+")) return;
        if (bookFile(id).exists()) { tell(id, "done", bookFile(id).length(), bookFile(id).length(), null); return; }
        if (saving.putIfAbsent(id, true) != null) return;
        pool.execute(() -> {
            try {
                download(base, id);
                if (saving.containsKey(id)) tell(id, "done", bookFile(id).length(), bookFile(id).length(), null);
            } catch (Exception e) {
                Log.w(TAG, "save " + id, e);
                tell(id, "error", 0, 0, String.valueOf(e.getMessage()));
            } finally { saving.remove(id); }
        });
    }

    void unsave(String id) {
        if (!id.matches("[\\w-]+")) return;
        saving.remove(id);
        bookFile(id).delete();
        new File(books, id + ".json").delete();
        new File(books, id + ".part").delete();
        tell(id, "removed", 0, 0, null);
    }

    /** 断了就从断的地方接着下，连着 5 次没有进展才算失败 */
    private void download(String base, String id) throws IOException {
        File part = new File(books, id + ".part"), meta = new File(books, id + ".json");
        long shown = 0;
        for (int fails = 0; ; ) {
            long have = part.length(), start = have;
            HttpURLConnection c = null;
            try {
                c = open(base + "/api/books/" + id + "/file");
                c.setRequestProperty("Accept-Encoding", "identity");
                if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
                int code = c.getResponseCode();
                if (code == 416) { part.delete(); if (++fails >= 5) throw new IOException("HTTP 416"); continue; }
                if (code != 200 && code != 206) throw new Fatal("HTTP " + code);
                JSONObject info = new JSONObject();
                String etag = String.valueOf(c.getHeaderField("ETag"));
                // 上次下到一半之后书换过了：从头来
                if (code == 206 && !etag.equals(readJson(meta).optString("etag"))) { part.delete(); if (++fails >= 5) throw new IOException("changed"); continue; }
                if (code == 200) have = start = 0;
                long size = have + c.getContentLengthLong();
                try { info.put("type", c.getContentType()).put("etag", etag); } catch (JSONException ignored) { }
                write(meta, info.toString().getBytes(StandardCharsets.UTF_8));
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part, code == 206)) {
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        if (!saving.containsKey(id)) return;   // 中途不要了
                        out.write(buf, 0, n);
                        have += n;
                        long now = SystemClock.elapsedRealtime();
                        if (now - shown > 250) { shown = now; tell(id, "progress", have, size, null); }
                    }
                }
                if (size > 0 && have != size) throw new IOException("incomplete");
                if (!saving.containsKey(id)) return;
                if (!part.renameTo(bookFile(id))) throw new Fatal("rename");
                return;
            } catch (Fatal e) {
                throw e;
            } catch (IOException e) {
                fails = part.length() > start ? 1 : fails + 1;
                if (fails >= 5 || !saving.containsKey(id)) throw e;
                SystemClock.sleep(1000L * fails);
            } finally {
                if (c != null) c.disconnect();
                if (!saving.containsKey(id)) { part.delete(); }
            }
        }
    }

    private static class Fatal extends IOException { Fatal(String m) { super(m); } }

    private void tell(String id, String state, long n, long size, String error) {
        JSONObject o = new JSONObject();
        try { o.put("type", "save").put("id", id).put("state", state).put("n", n).put("size", size); if (error != null) o.put("error", error); } catch (JSONException ignored) { }
        emit.accept(o);
    }

    // ---------- 零碎 ----------

    private static HttpURLConnection open(String url) throws IOException {
        // 不走系统代理：地址在 Tailscale 里，代理到不了
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection(Proxy.NO_PROXY);
        c.setConnectTimeout(CONNECT_MS);
        c.setReadTimeout(READ_MS);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        return c;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream i = in) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[32768];
            for (int n; (n = i.read(b)) > 0; ) o.write(b, 0, n);
            return o.toByteArray();
        }
    }

    private static void write(File f, byte[] data) throws IOException {
        File t = new File(f.getPath() + ".tmp" + Thread.currentThread().getId());
        try (FileOutputStream o = new FileOutputStream(t)) { o.write(data); }
        if (!t.renameTo(f)) throw new IOException("rename " + f.getName());
    }

    private static JSONObject readJson(File f) {
        try { return new JSONObject(new String(readAll(new FileInputStream(f)), StandardCharsets.UTF_8)); } catch (IOException | JSONException e) { return new JSONObject(); }
    }

    private static String sha(String s) {
        try {
            StringBuilder o = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8))) o.append(String.format("%02x", b));
            return o.toString();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
