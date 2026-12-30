using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

internal sealed class StudioSetup {
    static readonly Assembly Self = Assembly.GetExecutingAssembly();
    static readonly string Version = InstallEngine.DisplayVersion;
#if UNINSTALL
    static readonly bool Remove = true;
#else
    static readonly bool Remove = false;
#endif
    static int ErrorCode(Exception e) {
        return e is UnauthorizedAccessException ? 5 : (e.HResult & 65535) == 32 ? 32 : 1;
    }
    static void Apply(string dir, bool desktop, bool menu, bool explorer, Action<int,string> report) {
        if (Remove) InstallEngine.Uninstall(dir, report);
        else InstallEngine.Install(dir, desktop, menu, explorer, report);
    }
    static string DefaultPath() {
#if SMOKE
        return Path.Combine(Path.GetDirectoryName(Self.Location), "安装验证");
#else
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "PyMO Studio");
#endif
    }
#if UNINSTALL
    // The child uses its own executable and working directory outside the app.
    static void Relaunch(bool silent) {
        string copy = Path.Combine(Path.GetTempPath(), "PyMO-remove-" + Guid.NewGuid().ToString("N") + ".exe");
        File.Copy(Self.Location, copy, false);
        var info = new ProcessStartInfo(copy, silent ? "/S" : "") { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() };
        info.EnvironmentVariables["PYMO_REMOVE_ORIGINAL"] = Path.GetDirectoryName(Self.Location);
        info.EnvironmentVariables["PYMO_REMOVE_PARENT"] = Process.GetCurrentProcess().Id.ToString();
        try { Process.Start(info).Dispose(); } catch { File.Delete(copy); throw; }
    }
    static void CleanTemp() {
        // Only clean up our own randomly named temporary copy, after it exits.
        string copy = Self.Location;
        if (!String.Equals(Path.GetDirectoryName(copy), Path.GetTempPath().TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) ||
            !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(copy), @"^PyMO-remove-[0-9a-f]{32}\.exe$")) return;
        try {
            var cleaner = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                "-NoProfile -NonInteractive -Command \"Wait-Process -Id $env:PYMO_REMOVE_PID -ErrorAction SilentlyContinue; Remove-Item -LiteralPath $env:PYMO_REMOVE_COPY -Force\"") {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() };
            cleaner.EnvironmentVariables["PYMO_REMOVE_COPY"] = copy;
            cleaner.EnvironmentVariables["PYMO_REMOVE_PID"] = Process.GetCurrentProcess().Id.ToString();
            Process.Start(cleaner).Dispose();
        } catch { }
    }
#endif
    [STAThread]
    static int Main(string[] args) {
        bool silent = Array.Exists(args, a => a.Equals("/S", StringComparison.OrdinalIgnoreCase));
        try {
            string dir;
            bool upgrade = false;
#if UNINSTALL
            dir = Environment.GetEnvironmentVariable("PYMO_REMOVE_ORIGINAL");
            if (String.IsNullOrEmpty(dir)) { Relaunch(silent); return 0; }
            int pid = Int32.Parse(Environment.GetEnvironmentVariable("PYMO_REMOVE_PARENT"));
            try { using (var p = Process.GetProcessById(pid)) p.WaitForExit(5000); } catch (ArgumentException) { }
#else
            dir = InstallEngine.Existing();
            upgrade = !String.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "PyMO Studio.exe"));
            if (!upgrade) dir = DefaultPath();
#endif
            if (silent) { Apply(dir, true, true, InstallEngine.ExplorerEnabled(), delegate {}); return 0; }
            var ui = new StudioSetup(dir, upgrade);
            ui.window.ShowDialog();
            return ui.complete ? 0 : 2;
        } catch (Exception e) {
            if (!silent) MessageBox.Show(e.GetBaseException().Message, "PyMO Studio", MessageBoxButton.OK, MessageBoxImage.Error);
            return ErrorCode(e);
        }
#if UNINSTALL
        finally { CleanTemp(); }
#endif
    }
    readonly Window window;
    readonly TextBox folder;
    readonly bool upgrade;
    readonly long size;
    bool busy, complete;
    T Get<T>(string id) where T:FrameworkElement { return (T)window.FindName(id); }
    void Show(string id, bool visible) { Get<FrameworkElement>(id).Visibility = visible ? Visibility.Visible : Visibility.Collapsed; }
    void Text(string id, string value) { Get<TextBlock>(id).Text = value; }
    Button Btn(string id) { return Get<Button>(id); }
    static SolidColorBrush Paint(string color) { return new SolidColorBrush((Color)ColorConverter.ConvertFromString(color)); }
    static Stream Resource(string name) { return Self.GetManifestResourceStream(name); }
    StudioSetup(string dir, bool updating) {
        upgrade = updating;
        using (var xaml = Resource("setup.xaml")) window = (Window)XamlReader.Load(xaml);
        using (var reader = new StreamReader(Resource("size.txt"))) size = Int64.Parse(reader.ReadToEnd());
        double scale = Math.Min(1, Math.Min(SystemParameters.WorkArea.Width / 900, SystemParameters.WorkArea.Height / 568));
        window.Width = Math.Floor(900 * scale); window.Height = Math.Floor(568 * scale);
        SetupArtwork();
        if (!Remove) ConnectSlides();
        window.Title = Remove ? "卸载 PyMO Studio" : upgrade ? "升级 PyMO Studio" : "安装 PyMO Studio";
        Text("Heading", window.Title);
        Text("Subtitle", Remove ? "将移除工作台、快捷方式和右键菜单，保留工程和个人设置。" : upgrade ? "升级前，请先保存工程并关闭 PyMO Studio。" : "仅为当前用户安装，无需管理员权限。");
        Text("Version", "v" + Version + "    ·    Windows x64");
        Btn("Primary").Content = Remove ? "确认卸载" : upgrade ? "立即升级" : "立即安装";
        if (Remove) Btn("Primary").Background = Paint("#C34750");
        if (upgrade) Text("PathLabel", "原安装位置");
        folder = Get<TextBox>("Folder");
        folder.IsReadOnly = Remove || upgrade;
        folder.GotKeyboardFocus += delegate { Get<Border>("PathBox").BorderBrush = Paint("#366AE9"); };
        folder.LostKeyboardFocus += delegate { Get<Border>("PathBox").BorderBrush = Paint("#D6DEED"); };
        folder.TextChanged += delegate { UpdateSpace(); };
        folder.Text = dir;
        Show("Browse", !folder.IsReadOnly); Show("Shortcuts", !Remove);
        if (upgrade) {
            Get<CheckBox>("Explorer").IsChecked = InstallEngine.ExplorerEnabled();
            Get<CheckBox>("Desktop").IsChecked = HasLink(Environment.SpecialFolder.DesktopDirectory);
            Get<CheckBox>("MenuLink").IsChecked = HasLink(Environment.SpecialFolder.Programs);
        }
        Btn("Browse").Click += delegate {
            try { Browse(); } catch (Exception ex) { Text("Problem", ex.Message); Show("ErrorPanel",true); }
        };
        Btn("Exit").Click += delegate { window.Close(); };
        Btn("Cancel").Click += delegate { window.Close(); };
        Btn("Minimize").Click += delegate { window.WindowState = WindowState.Minimized; };
        Btn("Primary").Click += delegate { Begin(); };
        window.Closing += (s,e) => e.Cancel = busy;
        window.KeyDown += (s,e) => { if (e.Key == Key.Escape && !busy) window.Close(); };
        MouseButtonEventHandler drag = delegate { if (Mouse.LeftButton == MouseButtonState.Pressed) window.DragMove(); };
        Get<Border>("Artwork").MouseLeftButtonDown += drag;
        Get<Border>("TitleBar").MouseLeftButtonDown += drag;
    }
    static bool HasLink(Environment.SpecialFolder folder) {
        return File.Exists(Path.Combine(Environment.GetFolderPath(folder), "PyMO Studio.lnk"));
    }
    void Browse() {
        using (var picker = new Forms.FolderBrowserDialog()) {
            picker.Description = "选择安装目录。选择已有文件的普通文件夹时，将自动添加 PyMO Studio 子目录。";
            picker.SelectedPath = folder.Text;
            if (picker.ShowDialog() != Forms.DialogResult.OK) return;
            string target = picker.SelectedPath;
            if (!String.Equals(Path.GetFileName(target), "PyMO Studio", StringComparison.OrdinalIgnoreCase) &&
                !File.Exists(Path.Combine(target,"PyMO Studio.exe")) &&
                (target.Length <= 3 || System.Linq.Enumerable.Any(Directory.EnumerateFileSystemEntries(target))))
                target = Path.Combine(target, "PyMO Studio");
            folder.Text = target;
        }
    }
    void UpdateSpace() {
        folder.ToolTip = folder.Text;
        Show("ErrorPanel",false);
        if (Remove) { Text("Space", "仅移除安装清单中的文件。"); return; }
        string message = "需要 " + Math.Ceiling(size / 1048576.0) + " MB";
        try {
            var disk = new DriveInfo(Path.GetPathRoot(folder.Text));
            if (disk.DriveType == DriveType.Fixed) message += "     ·     可用 " + (disk.AvailableFreeSpace / 1073741824.0).ToString("0.0") + " GB";
        } catch (Exception) { }
        Text("Space", message);
    }
    void Progress(int percent, string step) {
        Text("Percent", percent + "%"); Text("Step", step);
        Get<ProgressBar>("Meter").Value = percent;
    }
    void Failed(Exception e) {
        busy = false;
        EndProgressPage(); Show("Options", !complete); Show("ErrorPanel", true);
        Text("Problem", e.Message); Get<TextBlock>("Problem").ToolTip = e.Message;
        Btn("Primary").IsEnabled = Btn("Exit").IsEnabled = true;
        Show("Cancel",true); Btn("Primary").Content = "重试";
        Text("Heading", complete ? "未能启动工作台" : Remove ? "卸载未完成" : upgrade ? "升级未完成" : "安装未完成");
        Text("Subtitle", "请根据下方提示处理后重试。");
    }
    void Finished() {
        busy = false; complete = true;
        EndProgressPage(); Show("Options",false); Show("Complete",true); Show("Cancel",!Remove);
        Show("Anniversary", !Remove); Show("FinishNote", Remove);
        Show("WelcomeArt", false);
        if (!Remove) {
            if (Get<Image>("CreditsPoster").Source == null) Get<Image>("CreditsPoster").Source = ReadImage("credits.jpg", 600);
            Show("CreditsArt", true);
        }
        Btn("Primary").IsEnabled = Btn("Exit").IsEnabled = true;
        Btn("Primary").Content = Remove ? "完成" : "启动工作台";
        Btn("Primary").Background = Paint("#3065E6");
        Btn("Cancel").Content = "关闭";
        Text("Heading", Remove ? "卸载完成" : upgrade ? "升级完成" : "安装完成");
        Text("Subtitle", Remove ? "已从这台电脑移除 PyMO Studio。" : "PyMO Studio " + Version + " 已准备就绪。");
        if (Remove) Text("FinishNote", "工程和个人设置已保留，可在重新安装后继续使用。");
    }
    void Begin() {
        if (busy) return;
        string dir = folder.Text.Trim();
        if (complete) {
            try {
                if (!Remove) Process.Start(new ProcessStartInfo(Path.Combine(dir, "PyMO Studio.exe")) { WorkingDirectory = dir, UseShellExecute = false }).Dispose();
                window.Close();
            } catch (Exception e) { Failed(e); }
            return;
        }
        bool desktop = Get<CheckBox>("Desktop").IsChecked == true, menu = Get<CheckBox>("MenuLink").IsChecked == true;
        bool explorer = Get<CheckBox>("Explorer").IsChecked == true;
        busy = true;
        Show("ErrorPanel",false); Show("Options",false); Show("Cancel",false);
        StartProgressPage();
        Btn("Primary").IsEnabled = Btn("Exit").IsEnabled = false; Btn("Primary").Content = "处理中…";
        var worker = new Thread(delegate() {
            try {
                Apply(dir,desktop,menu,explorer,(n,s) => window.Dispatcher.BeginInvoke(new Action(() => Progress(n,s))));
                window.Dispatcher.BeginInvoke(new Action(Finished));
            } catch (Exception e) { window.Dispatcher.BeginInvoke(new Action(() => Failed(e))); }
        });
        worker.SetApartmentState(ApartmentState.STA); worker.Start();
    }
    void StartProgressPage() {
        Show("StandardPage", false); Show("StatusArea", true);
        Text("BusyHeading", Remove ? "正在卸载" : upgrade ? "正在升级" : "正在安装");
        Text("BusyVersion", "PyMO Studio  " + Version);
        Show("SlideViewport", !Remove); Show("SlideNav", !Remove); Show("RemovingNote", Remove);
        if (Remove) System.Windows.Automation.AutomationProperties.SetName(Get<ProgressBar>("Meter"), "卸载进度");
        Progress(0, "正在准备");
        if (!Remove) {
            ChangeSlide(0, 0, false);
            slideTimer.Start();
        }
    }
    void EndProgressPage() {
        slideTimer.Stop();
        Show("StatusArea", false); Show("StandardPage", true);
    }
    static readonly string[] SlideButtons = { "SlideOne", "SlideTwo", "SlideThree" };
    static readonly string[] SlideImages = { "studio.png", "platforms.png", "agent.jpg" };
    static readonly int[] SlideImageWidths = { 1050, 880, 650 };
    static readonly string[] SlideLabels = { "01  /  创作工作台", "02  /  跨平台引擎", "03  /  AI Agent 适配" };
    static readonly string[] SlideTitles = { "可观易用", "PyMO 轻量化", "和 AI Agent 一起\n打磨剧本" };
    static readonly string[] SlideBodies = {
        "左边找素材，中间写对白，右边看场景。改好一行，就能从这一行开始试玩。写剧本、排分支和调画面，都在同一个工作台里完成。",
        "从塞班 S60、PSP、Nintendo 3DS 到安卓、Windows 和 macOS，搭配对应平台的 PyMO 或 CPyMO 播放器，你的故事可以在这些设备上继续。",
        "从「帮助」接入 AI Agent，让它检查脚本，找出缺失的素材，或试走一条剧情分支。默认只读；授权后，可以先审阅改动，再让它写入工程。"
    };
    static readonly string[] SlideNotes = {
        "PyMO Studio 工作台实截图",
        "本安装包为 Windows 10 / 11 x64 版。",
        "宣传图仅示意已支持的部分 AI Agent 平台，不代表已构成合作关系。"
    };
    readonly BitmapSource[] slideImages = new BitmapSource[SlideImages.Length];
    readonly DispatcherTimer slideTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
    int slideIndex;
    Point? gestureStart;
    static BitmapSource ReadImage(string name, int width) {
        using (var stream = Resource(name)) {
            var picture = new BitmapImage();
            picture.BeginInit(); picture.CacheOption = BitmapCacheOption.OnLoad; picture.DecodePixelWidth = width;
            picture.StreamSource = stream; picture.EndInit(); picture.Freeze();
            return picture;
        }
    }
    void SetupArtwork() {
        window.Icon = ReadImage("mascot.png", 288);
        Show("WelcomeArt", !Remove); Show("RemoveArt", Remove);
        if (Remove) Get<Image>("Mascot").Source = window.Icon;
        else Get<Image>("WelcomePoster").Source = ReadImage("welcome.jpg", 760);
    }
    void ChangeSlide(int index, int direction, bool manual) {
        if (manual) slideTimer.Stop();
        index = (index + SlideImages.Length) % SlideImages.Length;
        bool changed = index != slideIndex;
        slideIndex = index;
        if (slideImages[index] == null) slideImages[index] = ReadImage(SlideImages[index], SlideImageWidths[index]);
        Get<Image>("SlideArt").Source = slideImages[index];
        System.Windows.Automation.AutomationProperties.SetName(Get<Image>("SlideArt"), SlideLabels[index]);
        Text("FeatureLabel", SlideLabels[index]); Text("FeatureTitle", SlideTitles[index]);
        Text("FeatureBody", SlideBodies[index]); Text("FeatureNote", SlideNotes[index]);
        for (int i = 0; i < SlideButtons.Length; i++) {
            var button = Btn(SlideButtons[i]);
            button.Background = Paint(i == index ? "#3065E6" : "#EFF3FA");
            button.Foreground = Paint(i == index ? "#FFFFFF" : "#354661");
        }
        var slide = Get<Grid>("Slide");
        var transform = (TranslateTransform)slide.RenderTransform;
        transform.BeginAnimation(TranslateTransform.XProperty, null);
        slide.BeginAnimation(UIElement.OpacityProperty, null);
        if (changed && direction != 0 && SystemParameters.ClientAreaAnimation) {
            var duration = TimeSpan.FromMilliseconds(210);
            transform.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(direction * 33, 0, duration) {
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }, FillBehavior = FillBehavior.Stop
            });
            slide.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(.68, 1, duration) { FillBehavior = FillBehavior.Stop });
        }
    }
    void EndGesture(Point position) {
        if (!gestureStart.HasValue) return;
        var offset = position - gestureStart.Value;
        gestureStart = null;
        if (Math.Abs(offset.X) < 38 || Math.Abs(offset.X) < Math.Abs(offset.Y)) return;
        int direction = offset.X < 0 ? 1 : -1;
        ChangeSlide(slideIndex + direction, direction, true);
    }
    void ConnectSlides() {
        slideTimer.Tick += delegate { ChangeSlide(slideIndex + 1, 1, false); };
        Btn("PrevSlide").Click += delegate { ChangeSlide(slideIndex - 1, -1, true); };
        Btn("NextSlide").Click += delegate { ChangeSlide(slideIndex + 1, 1, true); };
        for (int i = 0; i < SlideButtons.Length; i++) {
            int target = i;
            Btn(SlideButtons[i]).Click += delegate { ChangeSlide(target, Math.Sign(target - slideIndex), true); };
        }
        window.PreviewKeyDown += (s,e) => {
            if (!busy || (e.Key != Key.Left && e.Key != Key.Right)) return;
            int direction = e.Key == Key.Right ? 1 : -1;
            ChangeSlide(slideIndex + direction, direction, true);
            e.Handled = true;
        };
        var viewport = Get<Border>("SlideViewport");
        viewport.MouseLeftButtonDown += (s,e) => {
            gestureStart = e.GetPosition(viewport);
            viewport.CaptureMouse();
        };
        viewport.MouseLeftButtonUp += (s,e) => {
            EndGesture(e.GetPosition(viewport));
            viewport.ReleaseMouseCapture();
        };
        viewport.LostMouseCapture += delegate { gestureStart = null; };
        viewport.PreviewTouchDown += (s,e) => {
            if (viewport.AreAnyTouchesCaptured) return;
            gestureStart = e.GetTouchPoint(viewport).Position;
            e.TouchDevice.Capture(viewport);
            e.Handled = true;
        };
        viewport.PreviewTouchUp += (s,e) => {
            if (e.TouchDevice.Captured != viewport) return;
            EndGesture(e.GetTouchPoint(viewport).Position);
            e.TouchDevice.Capture(null);
            e.Handled = true;
        };
        viewport.LostTouchCapture += delegate { gestureStart = null; };
    }
}
