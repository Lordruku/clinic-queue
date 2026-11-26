using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace QueueKiosk;
internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        try {
            var config = Path.Combine(AppContext.BaseDirectory, "..", "kiosk-server.txt");
            if (!File.Exists(config)) config = Path.Combine(AppContext.BaseDirectory, "kiosk-server.txt");
            var address = File.ReadAllText(config).Trim();
            if (!address.Contains("://")) address = "http://" + address;
            if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https") || !string.IsNullOrEmpty(uri.UserInfo))
                throw new Exception("Specify the queue server address in kiosk-server.txt, e.g. localhost:3000");
            if (uri.IsDefaultPort && !new Uri(address).Authority.Contains(':')) uri = new UriBuilder(uri) { Port = 3000 }.Uri;
            Application.Run(new Kiosk(new Uri(uri.GetLeftPart(UriPartial.Authority) + "/kiosk")));
        } catch (Exception ex) { MessageBox.Show(ex.Message, "ClinicQueue Kiosk", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}
internal sealed class Kiosk : Form
{
    private const uint KeepZOrderAndActivation = 0x0004 | 0x0010;
    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    private readonly Uri server;
    private readonly Func<Rectangle> screenBounds;
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly WebView2 printer = new() { Size = new Size(400, 600), Visible = false };
    private readonly Label waiting = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Color.White, BackColor = Color.FromArgb(18, 26, 44), Font = new Font("Segoe UI", 24), Text = "Connecting to ClinicQueue server…\nRetrying in 3 seconds\nAlt+F4 to exit · Ctrl+M or F11 to minimize" };
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 3000 };
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(2) };
    private bool checking, online, printing, initialized, changingWindowState, fullscreenPending;
    private DateTime navigatingSince;
    public Kiosk(Uri address) : this(address, null) { }
    internal Kiosk(Uri address, Func<Rectangle>? getScreenBounds)
    {
        server = address;
        screenBounds = getScreenBounds ?? (() => Screen.FromHandle(Handle).Bounds);
        Text = "ClinicQueue Kiosk";
        // A maximized window can follow the work area rather than the whole monitor.
        // Use physical monitor bounds; WebView2 fills the resulting client area.
        FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.Manual;
        WindowState = FormWindowState.Normal; TopMost = true;
        KeyPreview = true;
        KeyDown += (_, e) => {
            if ((e.Control && e.KeyCode == Keys.M) || e.KeyCode == Keys.F11) {
                e.Handled = true; e.SuppressKeyPress = true;
                MinimizeKiosk();
            }
        };
        Resize += (_, _) => QueueFullscreen();
        LocationChanged += (_, _) => QueueFullscreen();
        Activated += (_, _) => QueueFullscreen();
        DpiChanged += (_, _) => QueueFullscreen();
        SystemEvents.DisplaySettingsChanged += DisplaySettingsChanged;
        Controls.Add(browser); Controls.Add(printer); Controls.Add(waiting); waiting.BringToFront();
        Shown += async (_, _) => { RestoreKiosk(); await Initialize(); };
        timer.Tick += async (_, _) => await CheckServer();
        FormClosed += (_, _) => { SystemEvents.DisplaySettingsChanged -= DisplaySettingsChanged; timer.Stop(); timer.Dispose(); http.Dispose(); };
    }
    private void MinimizeKiosk()
    {
        if (InvokeRequired) { Invoke(new Action(MinimizeKiosk)); return; }
        if (IsDisposed || changingWindowState) return;
        changingWindowState = true;
        try { TopMost = false; WindowState = FormWindowState.Minimized; }
        finally { changingWindowState = false; }
    }
    private void RestoreKiosk()
    {
        if (InvokeRequired) { Invoke(new Action(RestoreKiosk)); return; }
        if (IsDisposed || !IsHandleCreated || changingWindowState || WindowState == FormWindowState.Minimized) return;
        changingWindowState = true;
        try {
            WindowState = FormWindowState.Normal;
            var target = screenBounds();
            if (MaximumSize != target.Size) MaximumSize = target.Size;
            // Form.Bounds is limited by the system's maximum tracking size.
            // Set the native window to the current monitor's physical rectangle.
            if (Bounds != target && !SetWindowPos(Handle, IntPtr.Zero, target.X, target.Y, target.Width, target.Height, KeepZOrderAndActivation))
                Bounds = target;
            TopMost = true;
            PerformLayout();
        }
        finally { changingWindowState = false; }
    }
    private void DisplaySettingsChanged(object? sender, EventArgs e) => QueueFullscreen();
    private void QueueFullscreen()
    {
        if (IsDisposed || Disposing || !IsHandleCreated) return;
        if (InvokeRequired) { BeginInvoke(new Action(QueueFullscreen)); return; }
        if (fullscreenPending) return;
        fullscreenPending = true;
        BeginInvoke(new Action(() => { fullscreenPending = false; RestoreKiosk(); }));
    }
    private bool Trusted(string source) => Uri.TryCreate(source, UriKind.Absolute, out var uri) && uri.GetLeftPart(UriPartial.Authority) == server.GetLeftPart(UriPartial.Authority) && uri.AbsolutePath == "/kiosk";
    private void Offline() { online = false; browser.Visible = false; waiting.Visible = true; waiting.BringToFront(); }
    private async Task Initialize()
    {
        try {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClinicQueue", "KioskWebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            await browser.EnsureCoreWebView2Async(env);
            await printer.EnsureCoreWebView2Async(env);
            var core = browser.CoreWebView2;
            var settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = false; settings.AreDevToolsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false; settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false; settings.IsSwipeNavigationEnabled = false;
            settings.IsStatusBarEnabled = false; settings.IsBuiltInErrorPageEnabled = false;
            settings.IsPasswordAutosaveEnabled = false; settings.IsGeneralAutofillEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.DownloadStarting += (_, e) => e.Cancel = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.NavigationStarting += (_, e) => { if (!Trusted(e.Uri)) e.Cancel = true; else navigatingSince = DateTime.UtcNow; };
            core.NavigationCompleted += (_, e) => {
                navigatingSince = default;
                if (!e.IsSuccess || e.HttpStatusCode >= 400) Offline();
                else { online = true; waiting.Visible = false; browser.Visible = true; browser.Focus(); }
            };
            core.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) { Application.Restart(); Close(); }
                else Offline();
            };
            await core.AddScriptToExecuteOnDocumentCreatedAsync("""
                if (window === window.top) {
                  window.queueDesktopPrint = html => new Promise((resolve, reject) => {
                    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
                    const timeout = setTimeout(() => { chrome.webview.removeEventListener('message', receive); reject(new Error('Print timeout')); }, 60000);
                    function receive(event) { if (event.data.id !== id) return; clearTimeout(timeout); chrome.webview.removeEventListener('message', receive); event.data.ok ? resolve() : reject(new Error(event.data.error)); }
                    chrome.webview.addEventListener('message', receive);
                    chrome.webview.postMessage({ type: 'print', id, html });
                  });
                  addEventListener('keydown', e => {
                    if ((e.ctrlKey && e.key.toLowerCase() === 'm') || e.key === 'F11') {
                      e.preventDefault();
                      if (!e.repeat) chrome.webview.postMessage({ type: 'minimize' });
                      return;
                    }
                    if (e.key === 'F5' || e.key === 'F12' || (e.altKey && ['ArrowLeft','ArrowRight'].includes(e.key)) || (e.ctrlKey && ['p','r','+','-','0'].includes(e.key.toLowerCase()))) e.preventDefault(); }, true);
                }
                """);
            core.WebMessageReceived += async (_, e) => {
                if (!Trusted(e.Source)) return;
                string? id = null;
                bool ownsPrint = false;
                try {
                    using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                    var data = doc.RootElement;
                    if (data.GetProperty("type").GetString() == "minimize") { MinimizeKiosk(); return; }
                    if (data.GetProperty("type").GetString() != "print") return;
                    id = data.GetProperty("id").GetString();
                    var html = data.GetProperty("html").GetString() ?? "";
                    if (printing || html.Length > 200000) throw new Exception("Printer busy or receipt payload too large");
                    printing = true; ownsPrint = true;
                    var loaded = new TaskCompletionSource<bool>();
                    void OnLoaded(object? sender, CoreWebView2NavigationCompletedEventArgs args) { loaded.TrySetResult(args.IsSuccess); }
                    printer.CoreWebView2.NavigationCompleted += OnLoaded;
                    try {
                        printer.NavigateToString(html);
                        if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(15))) throw new Exception("Failed to render receipt document");
                        var options = await ReceiptPrinting.PrepareAsync(printer.CoreWebView2, env);
                        var result = await printer.CoreWebView2.PrintAsync(options);
                        if (result != CoreWebView2PrintStatus.Succeeded) throw new Exception("Print failed: " + result);
                    } finally { printer.CoreWebView2.NavigationCompleted -= OnLoaded; }
                    core.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, ok = true }));
                } catch (Exception ex) { core.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message })); }
                finally { if (ownsPrint) printing = false; }
            };
            printer.CoreWebView2.Settings.IsScriptEnabled = true;
            printer.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
            initialized = true; timer.Start(); await CheckServer();
        } catch (Exception ex) {
            waiting.Text = "Unable to start kiosk.\nPlease install Microsoft Edge WebView2 Runtime.\n" + ex.Message + "\nAlt+F4 to exit · Ctrl+M or F11 to minimize";
        }
    }
    private async Task CheckServer()
    {
        if (checking || !initialized || IsDisposed) return;
        checking = true;
        try {
            using var response = await http.GetAsync(new Uri(server, "/health/ready"));
            if (IsDisposed) return;
            if (!response.IsSuccessStatusCode) { Offline(); return; }
            if (!online && (navigatingSince == default || DateTime.UtcNow - navigatingSince > TimeSpan.FromSeconds(15))) browser.CoreWebView2.Navigate(server.ToString());
        } catch { if (!IsDisposed) Offline(); }
        finally { checking = false; }
    }
}
