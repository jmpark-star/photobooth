package kr.starcuts.photobooth;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbInterface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebChromeClient;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.JavaScriptReplyProxy;
import com.herohan.uvcapp.CameraHelper;
import com.herohan.uvcapp.CameraException;
import com.herohan.uvcapp.ICameraHelper;
import com.serenegiant.usb.Size;
import com.serenegiant.usb.UVCCamera;
import com.serenegiant.utils.UVCUtils;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://jmpark-star.github.io";
    private static final String ROOT = "/photobooth/";
    private static final String PAGE = ORIGIN + ROOT + "?nofs=1&android=2";
    private static final int CAMERA_PERMISSION = 31;
    private static final int WEBCAM_PERMISSION = 32;
    private PermissionRequest pendingWebcam;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService encoder = Executors.newSingleThreadExecutor();
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final AtomicBoolean encoding = new AtomicBoolean(false);
    private final AtomicLong sequence = new AtomicLong();
    private final String token = UUID.randomUUID().toString() + UUID.randomUUID();
    private WebView web;
    private CameraHelper helper;
    private UsbDevice selected;
    private volatile boolean wanted;
    private boolean fallback;
    private volatile int generation;
    private volatile String state = "idle", message = "Canon HDMI 연결 대기 중";
    private volatile Frame latest;
    private long lastEncode;
    private SaveJob saveJob;

    private static final class Frame {
        final long id, at;
        final byte[] jpeg;
        final int width, height;
        Frame(long id, byte[] jpeg, int width, int height) {
            this.id = id; this.jpeg = jpeg; this.width = width; this.height = height;
            this.at = SystemClock.elapsedRealtime();
        }
    }
    private static final class SaveJob {
        final String id = UUID.randomUUID().toString();
        final Uri uri;
        final OutputStream stream;
        final long expected;
        long bytes;
        SaveJob(Uri uri, OutputStream stream, long expected) {
            this.uri = uri; this.stream = stream; this.expected = expected;
        }
    }
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();
        UVCUtils.init(getApplication());
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView t = new TextView(this);
            t.setText("Android System WebView를 업데이트한 뒤 다시 실행하세요.");
            t.setPadding(32, 32, 32, 32); setContentView(t); return;
        }
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && !trustedPage(request.getUrl());
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (!trustedPage(Uri.parse(url))) {
                    view.stopLoading(); stopCamera("허용되지 않은 주소");
                }
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!trustedOrigin(uri) || uri.getPath() == null ||
                    !uri.getPath().startsWith(ROOT + "__native_uvc__/")) return null;
                String supplied = null;
                for (Map.Entry<String,String> h : request.getRequestHeaders().entrySet())
                    if ("X-Photobooth-Session".equalsIgnoreCase(h.getKey())) supplied = h.getValue();
                if (!token.equals(supplied) || !"GET".equals(request.getMethod()) || request.isForMainFrame())
                    return response("text/plain", 403, "Forbidden", new byte[0], null);
                String path = uri.getPath();
                Frame f = latest;
                if (path.equals(ROOT + "__native_uvc__/status")) {
                    JSONObject data = new JSONObject();
                    try {
                        data.put("state", state); data.put("message", message);
                        if (f != null) { data.put("width", f.width); data.put("height", f.height); }
                    } catch (Exception ignored) {}
                    return response("application/json", 200, "OK", data.toString().getBytes(StandardCharsets.UTF_8), null);
                }
                if (path.equals(ROOT + "__native_uvc__/frame")) {
                    long after = 0;
                    try { after = Long.parseLong(uri.getQueryParameter("after")); } catch (Exception ignored) {}
                    if (!wanted || f == null || f.id <= after || SystemClock.elapsedRealtime() - f.at > 1500)
                        return response("image/jpeg", 204, "No Content", new byte[0], null);
                    return response("image/jpeg", 200, "OK", f.jpeg, String.valueOf(f.id));
                }
                return response("text/plain", 404, "Not Found", new byte[0], null);
            }
        });
        // Only our HTTPS booth page may request video capture. Never grant audio or
        // other WebView resources, and respect Android's runtime CAMERA permission.
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!validWebcamRequest(request)) { request.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    return;
                }
                if (pendingWebcam != null) pendingWebcam.deny();
                pendingWebcam = request;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, WEBCAM_PERMISSION);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingWebcam == request) pendingWebcam = null;
            }
        });
        WebViewCompat.addWebMessageListener(web, "PhotoboothNative", Collections.singleton(ORIGIN),
            (view, data, origin, mainFrame, reply) -> {
                if (!mainFrame || !trustedOrigin(origin) || !trustedPage(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) return;
                handleMessage(data.getData(), reply);
            });
        web.loadUrl(PAGE);
    }

    private boolean validWebcamRequest(PermissionRequest req) {
        if (req == null || web == null || !trustedOrigin(req.getOrigin()) ||
            !trustedPage(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) return false;
        for (String resource : req.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return true;
        }
        return false;
    }
    private static boolean trustedOrigin(Uri url) {
        return url != null && "https".equals(url.getScheme()) &&
            "jmpark-star.github.io".equals(url.getHost()) && (url.getPort() == -1 || url.getPort() == 443);
    }
    private static boolean trustedPage(Uri url) {
        return trustedOrigin(url) && (ROOT.equals(url.getPath()) || (ROOT + "index.html").equals(url.getPath()));
    }
    private static WebResourceResponse response(String mime, int code, String reason, byte[] bytes, String id) {
        Map<String,String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store, no-cache, max-age=0");
        headers.put("X-Content-Type-Options", "nosniff");
        if (id != null) headers.put("X-Frame-Id", id);
        return new WebResourceResponse(mime, mime.startsWith("image/") ? null : "UTF-8",
            code, reason, headers, new ByteArrayInputStream(bytes));
    }
    private void reply(JavaScriptReplyProxy proxy, String id, JSONObject fields, Exception failure) {
        try {
            JSONObject out = fields == null ? new JSONObject() : fields;
            out.put("id", id); out.put("ok", failure == null);
            if (failure != null) out.put("error", failure.getMessage() == null ? "앱 오류" : failure.getMessage());
            proxy.postMessage(out.toString());
        } catch (Exception ignored) {}
    }
    private void handleMessage(String raw, JavaScriptReplyProxy proxy) {
        String id = "";
        try {
            JSONObject request = new JSONObject(raw);
            id = request.getString("id");
            String op = request.getString("op");
            JSONObject result = new JSONObject();
            switch (op) {
                case "hello": result.put("token", token); break;
                case "start": startCamera(); break;
                case "stop": stopCamera("Canon HDMI 연결 대기 중"); break;
                case "saveBegin": case "saveChunk": case "saveFinish": case "saveAbort":
                    final String reqId = id;
                    disk.execute(() -> {
                        JSONObject res = null; Exception failure = null;
                        try { res = handleSave(op, request); } catch (Exception e) { failure = e; abortSave(); }
                        final JSONObject finalRes = res; final Exception finalFailure = failure;
                        main.post(() -> reply(proxy, reqId, finalRes, finalFailure));
                    });
                    return;
                default: throw new IllegalArgumentException("지원하지 않는 요청");
            }
            reply(proxy, id, result, null);
        } catch (Exception e) { reply(proxy, id, null, e); }
    }
    private void status(String s, String m) { state = s; message = m; }
    private void startCamera() {
        if (wanted) return;
        wanted = true; fallback = false; latest = null;
        status("opening", "Canon HDMI 연결 중 · 1080p 우선");
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            status("opening", "Android 카메라 권한을 허용해주세요.");
            requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION);
        } else openHelper();
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(requestCode, permissions, grants);
        if (requestCode == WEBCAM_PERMISSION) {
            PermissionRequest pending = pendingWebcam;
            pendingWebcam = null;
            if (pending != null) {
                if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED && validWebcamRequest(pending))
                    pending.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else pending.deny();
            }
            return;
        }
        if (requestCode == CAMERA_PERMISSION && wanted) {
            if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) openHelper();
            else fail("카메라 권한을 허용해야 USB 영상을 읽을 수 있어요.");
        }
    }
    private static boolean isUvc(UsbDevice d) {
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface f = d.getInterface(i);
            if (f.getInterfaceClass() == 14 && f.getInterfaceSubclass() == 2) return true;
        }
        return false;
    }
    private static boolean isMacroSilicon(UsbDevice d) {
        return d.getVendorId() == 0x345f || d.getVendorId() == 0x534d;
    }
    private void openHelper() {
        if (!wanted || helper != null) return;
        final int gen = ++generation;
        final CameraHelper h;
        try { h = new CameraHelper(); } catch (Throwable e) { fail("UVC 라이브러리 초기화 실패: " + e.getMessage()); return; }
        helper = h; selected = null; latest = null;
        status("opening", fallback ? "HDMI 720p 재연결 중…" : "USB 캡처보드 검색 중…");
        h.setStateCallback(new ICameraHelper.StateCallback() {
            private boolean valid(UsbDevice d) { return wanted && gen == generation && helper == h && selected != null && selected.equals(d); }
            @Override public void onAttach(UsbDevice device) { if (wanted && gen == generation) chooseDevice(h); }
            @Override public void onDeviceOpen(UsbDevice device, boolean firstOpen) {
                if (!valid(device)) return;
                status("opening", "HDMI 영상 모드 협상 중…");
                int w = fallback ? 1280 : 1920, ht = fallback ? 720 : 1080;
                h.openCamera(new Size(UVCCamera.UVC_VS_FRAME_MJPEG, w, ht, 30, Arrays.asList(30)));
                main.postDelayed(() -> { if (valid(device) && latest == null) retryOrFail("HDMI 영상 협상 시간이 초과됐어요."); }, 10000);
            }
            @Override public void onCameraOpen(UsbDevice device) {
                if (!valid(device)) return;
                Size size = h.getPreviewSize();
                if (size == null || size.width <= 0 || size.height <= 0 ||
                    size.width > 4096 || size.height > 2160 || (size.width & 1) != 0 || (size.height & 1) != 0) {
                    retryOrFail("지원되는 영상 해상도를 가져오지 못했어요."); return;
                }
                int w = size.width, ht = size.height;
                status("opening", "HDMI " + w + " × " + ht + " 영상 대기 중…");
                h.setFrameCallback(buffer -> onRawFrame(gen, w, ht, buffer), UVCCamera.PIXEL_FORMAT_NV21);
                h.startPreview();
                main.postDelayed(() -> {
                    if (valid(device) && latest == null) retryOrFail("HDMI 영상 신호가 들어오지 않아요. 카메라 HDMI 출력을 확인하세요.");
                }, 7000);
            }
            @Override public void onCameraClose(UsbDevice d) { if (valid(d)) fail("USB 영상이 종료됐어요. 다시 촬영을 눌러주세요."); }
            @Override public void onDeviceClose(UsbDevice d) { if (valid(d)) fail("USB 장치가 닫혔어요. 다시 연결하세요."); }
            @Override public void onDetach(UsbDevice d) { if (valid(d)) fail("캡처보드가 분리됐어요. 연결 후 다시 촬영하세요."); }
            @Override public void onCancel(UsbDevice d) { if (valid(d)) fail("USB 장치 연결을 허용해주세요."); }
            @Override public void onError(UsbDevice d, CameraException e) { if (valid(d)) retryOrFail("UVC 연결 오류: " + e.getMessage()); }
        });
        chooseDevice(h);
        main.postDelayed(() -> {
            if (wanted && helper == h && gen == generation && selected == null)
                fail("USB 영상 캡처보드가 없어요. HDMI 캡처보드를 연결한 뒤 다시 촬영하세요.");
        }, 5000);
    }
    private void chooseDevice(CameraHelper h) {
        if (!wanted || helper != h || selected != null) return;
        List<UsbDevice> devices = h.getDeviceList();
        if (devices == null) return;
        UsbDevice first = null;
        int count = 0;
        for (UsbDevice d : devices) if (isUvc(d)) {
            count++;
            if (isMacroSilicon(d)) { first = d; break; }
            if (first == null) first = d;
        }
        if (first == null) return;
        if (count > 1 && !isMacroSilicon(first)) {
            fail("USB 영상 장치가 여러 개예요. HDMI 캡처보드만 연결해주세요."); return;
        }
        selected = first;
        status("opening", (first.getProductName() == null ? "USB Video" : first.getProductName()) + " 연결 권한 요청 중…");
        h.selectDevice(first);
    }
    private void onRawFrame(int gen, int w, int h, ByteBuffer data) {
        if (!wanted || gen != generation) return;
        long now = SystemClock.elapsedRealtime();
        // Keep full 1080p frames; throttle transfers to about 15 FPS with no backlog.
        if (now - lastEncode < 60 || !encoding.compareAndSet(false, true)) return;
        int len = w * h * 3 / 2;
        ByteBuffer copy = data.duplicate();
        if (copy.remaining() < len) { encoding.set(false); return; }
        byte[] nv21 = new byte[len];
        copy.get(nv21); lastEncode = now;
        try {
            encoder.execute(() -> {
                try {
                    ByteArrayOutputStream output = new ByteArrayOutputStream(len / 6);
                    YuvImage yuv = new YuvImage(nv21, ImageFormat.NV21, w, h, null);
                    if (yuv.compressToJpeg(new Rect(0, 0, w, h), 92, output) && wanted && gen == generation) {
                        latest = new Frame(sequence.incrementAndGet(), output.toByteArray(), w, h);
                        status("ready", "Canon HDMI · " + w + " × " + h);
                    }
                } catch (Exception ignored) {} finally { encoding.set(false); }
            });
        } catch (RuntimeException e) { encoding.set(false); }
    }
    private void retryOrFail(String reason) {
        if (!wanted) return;
        if (fallback) { fail(reason); return; }
        fallback = true;
        releaseHelper();
        status("opening", "1080p 연결 실패 · 720p로 재협상 중…");
        final int gen = generation;
        main.postDelayed(() -> { if (wanted && gen == generation) openHelper(); }, 500);
    }
    private void releaseHelper() {
        ++generation; latest = null; selected = null;
        CameraHelper old = helper; helper = null;
        if (old != null) {
            try { old.stopPreview(); old.release(); } catch (Exception ignored) {}
        }
    }
    private void stopCamera(String msg) {
        wanted = false;
        releaseHelper();
        status("idle", msg);
    }
    private void fail(String reason) {
        wanted = false;
        releaseHelper();
        status("error", reason);
    }
    private JSONObject handleSave(String op, JSONObject request) throws Exception {
        JSONObject res = new JSONObject();
        if ("saveBegin".equals(op)) {
            if (saveJob != null) throw new IllegalStateException("이미 파일을 저장하고 있어요.");
            String name = request.getString("name");
            long size = request.getLong("size");
            if (!name.matches("photobooth\\.(jpg|mp4|webm)") || size <= 0 || size > 100L * 1024 * 1024)
                throw new IllegalArgumentException("지원하지 않는 파일");
            String ext = name.substring(name.lastIndexOf('.') + 1);
            String mime = ext.equals("jpg") ? "image/jpeg" : ext.equals("mp4") ? "video/mp4" : "video/webm";
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, "photobooth_" + System.currentTimeMillis() + "." + ext);
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, "Download/Photo Booth");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IllegalStateException("저장 위치를 만들지 못했어요.");
            try {
                OutputStream stream = getContentResolver().openOutputStream(uri);
                if (stream == null) throw new IllegalStateException("파일을 열지 못했어요.");
                saveJob = new SaveJob(uri, stream, size);
            } catch (Exception e) { getContentResolver().delete(uri, null, null); throw e; }
            res.put("saveId", saveJob.id);
            return res;
        }
        SaveJob job = saveJob;
        if (job == null || !job.id.equals(request.optString("saveId"))) throw new IllegalStateException("저장 요청이 없어요.");
        switch (op) {
            case "saveChunk":
                String encoded = request.getString("data");
                if (encoded.length() > 190000) throw new IllegalArgumentException("데이터 크기 초과");
                byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                if (job.bytes + bytes.length > job.expected) throw new IllegalArgumentException("파일 크기 초과");
                job.stream.write(bytes); job.bytes += bytes.length; break;
            case "saveFinish":
                if (job.bytes != job.expected) throw new IllegalStateException("파일이 완전하지 않아요.");
                job.stream.close();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(job.uri, values, null, null);
                saveJob = null; break;
            case "saveAbort": abortSave(); break;
            default: throw new IllegalArgumentException("지원하지 않는 저장 요청");
        }
        return res;
    }
    private void abortSave() {
        SaveJob job = saveJob; saveJob = null;
        if (job != null) {
            try { job.stream.close(); } catch (Exception ignored) {}
            try { getContentResolver().delete(job.uri, null, null); } catch (Exception ignored) {}
        }
    }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    @Override public void onWindowFocusChanged(boolean focus) { super.onWindowFocusChanged(focus); if (focus) immersive(); }
    @Override public void onStop() { super.onStop(); stopCamera("앱을 다시 열고 촬영하세요."); }
    @Override public void onDestroy() {
        if (pendingWebcam != null) { pendingWebcam.deny(); pendingWebcam = null; }
        stopCamera("앱 종료"); encoder.shutdownNow();
        try { disk.execute(this::abortSave); } catch (Exception ignored) {}
        disk.shutdown();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
