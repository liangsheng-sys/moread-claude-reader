package app.ccreader.phone;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * CC伴读 手机应用：外壳只管浏览器做不到的事——音量键翻页、藏掉系统栏、把书和页面存在手机里。
 * 界面全部是电脑上阅读器的手机页面（web/m），改界面不用重装应用。
 */
public class MainActivity extends Activity {
    private static final String DEFAULT_BASE = "http://ccreader";
    static final int VERSION = 5;

    private WebView web;
    private Store store;
    private SharedPreferences prefs;
    private volatile String base;
    private volatile boolean volumeKeys = false;
    private volatile boolean errorPage = false;
    private volatile String insets = "{}";
    private boolean full = false;
    private boolean dropHistory = false;   // 书库打开后，把前面「正在连电脑」那一页从返回记录里去掉
    private long lastKey = 0;

    @Override
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        base = prefs.getString("base", DEFAULT_BASE);
        store = new Store(this, this::emit);
        getWindow().setDecorFitsSystemWindows(false);
        createWeb();
        takeAddress(getIntent());
        openHome();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (takeAddress(i)) openHome();
    }

    // 只收 Tailscale 里的地址：100.64.0.0/10、*.ts.net、不带点的设备名
    private static final String TAILNET = "http://(?:100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.\\d{1,3}\\.\\d{1,3}|[a-z0-9-]+(?:\\.[a-z0-9-]+\\.ts\\.net)?)";

    /** 安装页带来的电脑地址。已经连过别的地址就先问：没补发完的批注是跟着地址存的，别的网页也能打开这种链接 */
    private boolean takeAddress(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"ccreader-phone".equals(u.getScheme()) ) return false;
        String a = u.getQueryParameter("base");
        if (a == null || !a.matches(TAILNET) || a.equals(base)) return false;
        if (store.hasHome(base)) {
            new AlertDialog.Builder(this)
                .setMessage("改连这台电脑吗？\n" + a + "\n\n只在你自己刚换了电脑时选「改连」。没补到原来那台电脑上的批注会留着，连回去才会补上。")
                .setPositiveButton("改连", (d, w) -> { useAddress(a); openHome(); })
                .setNegativeButton("不改", null)
                .show();
            return false;
        }
        useAddress(a);
        return true;
    }

    private void useAddress(String a) {
        base = a;
        prefs.edit().putString("base", a).apply();
    }

    /** 手机里存过书库页就直接打开；没有就先连上电脑 */
    private void openHome() {
        String to = base;
        errorPage = false;
        if (store.hasHome(to)) { dropHistory = true; web.loadUrl(to + "/m/"); return; }
        errorPage = true;   // 这一页也不是书库：返回键直接退到桌面
        note("<div>正在连电脑…<br><small>隔一阵没用时，第一次可能要半分钟</small></div>");
        store.knock(to, true, why -> runOnUiThread(() -> {
            if (!to.equals(base)) return;
            if (why != null) { showError(why); return; }
            errorPage = false;
            dropHistory = true;
            web.loadUrl(to + "/m/");
        }));
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void createWeb() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.paper));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " CCReaderApp/" + VERSION);
        web.addJavascriptInterface(new Bridge(), "CCApp");
        web.setWebChromeClient(new WebChromeClient());   // 有它 confirm() 才会弹出来
        web.setWebViewClient(new Client());
        // 键盘和系统栏占掉的地方不改页面大小（不然正文会重新分页），只告诉页面有多高
        web.setOnApplyWindowInsetsListener((v, in) -> {
            float d = getResources().getDisplayMetrics().density;
            Insets bars = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Insets ime = in.getInsets(WindowInsets.Type.ime());
            JSONObject o = new JSONObject();
            try {
                o.put("type", "insets").put("t", Math.round(bars.top / d)).put("b", Math.round(bars.bottom / d)).put("kb", Math.round(ime.bottom / d));
            } catch (JSONException ignored) { }
            insets = o.toString();
            emit(o);
            return WindowInsets.CONSUMED;
        });
        setContentView(web);
    }

    /** 告诉页面一件事：window.onCCApp(对象) */
    private void emit(JSONObject o) {
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.onCCApp&&window.onCCApp(" + o + ")", null); });
    }

    private boolean onPage(String path) {
        String url = web.getUrl();
        return url != null && url.startsWith(base + "/m/") && path.equals(Uri.parse(url).getPath());
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (volumeKeys && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN) && onPage("/m/reader.html")) {
            long now = SystemClock.uptimeMillis();
            // 按住不放时连续翻，但不能快到看不清
            if (e.getAction() == KeyEvent.ACTION_DOWN && (e.getRepeatCount() == 0 || now - lastKey > 400)) {
                lastKey = now;
                web.evaluateJavascript("window.moreadKey&&window.moreadKey(" + (k == KeyEvent.KEYCODE_VOLUME_DOWN ? 1 : -1) + ")", null);
            }
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    public void onBackPressed() {
        // 书库是最外层：有面板就关面板，没有就退到桌面，不倒回上一本书
        if (errorPage || !web.canGoBack()) { moveTaskToBack(true); return; }
        if (!onPage("/m/")) { web.goBack(); return; }
        web.evaluateJavascript("!!(history.state&&history.state.sheet)", v -> {
            if ("true".equals(v)) web.goBack(); else moveTaskToBack(true);
        });
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) applyBars();
    }

    @Override
    protected void onResume() {
        super.onResume();
        store.retryNow();
        web.onResume();
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    private void applyBars() {
        WindowInsetsController c = getWindow().getInsetsController();
        if (c == null) return;
        if (full) {
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsets.Type.systemBars());
        } else c.show(WindowInsets.Type.systemBars());
    }

    private void showError(String why) {
        errorPage = true;
        full = false;
        applyBars();
        note("<div>连不上电脑。<br><small>" + TextUtils.htmlEncode(why) + "</small><br>看看电脑是不是开着、手机上的 Tailscale 有没有连上。</div><button onclick='CCApp.retry(\"\")'>重试</button>"
            + "<details><summary>换一个地址</summary><input id=a value='" + base.replaceAll("[^\\w:/.\\-\\[\\]]", "") + "'><button onclick='CCApp.retry(a.value)'>用这个地址</button></details>");
    }

    /** 外壳自己的一页（没连上时书库页还拿不到） */
    private void note(String body) {
        String html = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<style>body{font:16px/1.7 sans-serif;background:#f7f4ec;color:#2c2820;margin:0;padding:22vh 28px 0;text-align:center}"
            + "button{font-size:16px;border:0;border-radius:12px;background:#6b4fbb;color:#fff;padding:12px 28px;margin-top:18px}"
            + "details{margin-top:48px;color:#777;font-size:14px}input{font-size:16px;padding:10px;width:90%;box-sizing:border-box;border:1px solid #ccc;border-radius:10px;margin-top:10px}small{color:#777}</style>" + body;
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
    }

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            return store.intercept(base, r);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            // 安装包交给系统浏览器下载，这里面下不了
            if (u.toString().startsWith(base + "/") && !"/app.apk".equals(u.getPath())) return false;
            String scheme = u.getScheme();
            if (r.isForMainFrame() && ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme))) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
            }
            return r.isForMainFrame();
        }

        @Override
        public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
            volumeKeys = false;   // 每个页面自己决定要不要用音量键
        }

        @Override
        public void doUpdateVisitedHistory(WebView v, String url, boolean reload) {
            if (url.startsWith(base + "/")) {
                // 换页真正生效之后才清得掉；在 loadUrl 之前清，会把当前那一页留下来
                if (dropHistory) { dropHistory = false; v.post(v::clearHistory); }
            } else if (!errorPage) {
                v.post(MainActivity.this::openHome);   // 万一还是退回到外壳自己的那一页：它不会动，直接回书库
            }
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) showError(String.valueOf(e.getDescription()));
        }

        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
            if (r.isForMainFrame()) showError("HTTP " + res.getStatusCode());
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            // 系统内存不够时页面进程会被杀：重建一个，回到书库，不让整个应用闪退
            createWeb();
            web.loadUrl(base + "/m/");
            v.destroy();
            return true;
        }
    }

    /** 页面能调用的几样东西。书里的脚本理论上也够得着，所以这里不放危险的操作 */
    private class Bridge {
        @JavascriptInterface
        public String info() {
            JSONObject o = new JSONObject();
            try { o.put("version", VERSION).put("insets", new JSONObject(insets)).put("saved", store.saved()); } catch (JSONException ignored) { }
            return o.toString();
        }

        @JavascriptInterface
        public void volume(boolean on) { volumeKeys = on; }

        /** hide：藏掉状态栏和导航栏；dark：页面是深色，系统栏的字用浅色 */
        @JavascriptInterface
        public void bars(boolean hide, boolean dark) {
            runOnUiThread(() -> {
                full = hide;
                applyBars();
                WindowInsetsController c = getWindow().getInsetsController();
                int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                if (c != null) c.setSystemBarsAppearance(dark ? 0 : light, light);
                web.setBackgroundColor(dark ? Color.rgb(27, 26, 24) : getColor(R.color.paper));
            });
        }

        /** 现在用的是不是按流量计费的网络 */
        @JavascriptInterface
        public boolean metered() {
            return ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).isActiveNetworkMetered();
        }

        @JavascriptInterface
        public void save(String id) { store.save(base, id); }

        /** 下载并安装电脑上附带的新版。系统会核对签名，还会让用户确认 */
        @JavascriptInterface
        public void update() { Updater.run(MainActivity.this, base, MainActivity.this::emit); }

        @JavascriptInterface
        public void unsave(String id) { store.unsave(id); }

        /** 连不上时的那一页用：重试，或者换一个地址 */
        @JavascriptInterface
        public void retry(String address) {
            if (!errorPage) return;
            String a = address.trim().replaceAll("/+$", "");
            if (!a.isEmpty()) {
                if (!a.startsWith("http://") && !a.startsWith("https://")) a = "http://" + a;
                if (a.matches("https?://[\\w.\\-\\[\\]:]+")) { base = a; prefs.edit().putString("base", a).apply(); }
            }
            store.retryNow();
            runOnUiThread(MainActivity.this::openHome);
        }
    }
}
