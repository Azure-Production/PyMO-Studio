using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using Microsoft.Win32;

internal static class InstallEngine {
    const string Product = "PyMO Studio";
    const string App = Product + ".exe";
    const string Remove = "Uninstall.exe";
    const string RegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\PyMOStudio";
    static readonly Assembly Self = Assembly.GetExecutingAssembly();
    internal static readonly string DisplayVersion = ((AssemblyInformationalVersionAttribute)
        Attribute.GetCustomAttribute(Self, typeof(AssemblyInformationalVersionAttribute))).InformationalVersion;
    static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;

    internal static string Existing() {
#if !SMOKE
        using (var key = Registry.CurrentUser.OpenSubKey(RegPath)) {
            if (key != null) return key.GetValue("InstallLocation") as string ?? "";
        }
#endif
        return "";
    }

    internal static bool ExplorerEnabled() {
#if !SMOKE
        using (var key = Registry.CurrentUser.OpenSubKey(RegPath)) {
            if (key != null) return !Object.Equals(key.GetValue("ExplorerIntegration"), 0);
        }
#endif
        return true;
    }

    internal static void Install(string dir, bool desktop, bool menu, bool explorer, Action<int, string> progress) {
        Change(dir, false, desktop, menu, explorer, progress);
    }

    internal static void Uninstall(string dir, Action<int, string> progress) {
        Change(dir, true, false, false, false, progress);
    }

    static Stream Resource(string name) {
        var stream = Self.GetManifestResourceStream(name);
        if (stream == null) throw new InvalidDataException("安装程序缺少文件：" + name);
        return stream;
    }

    // The list comes from the build, never from the writable installation folder.
    static HashSet<string> Manifest() {
        var files = new HashSet<string>(Names);
        using (var reader = new StreamReader(Resource("files.txt"))) {
            string line;
            while ((line = reader.ReadLine()) != null) {
                if (line.Length == 0) continue;
                string file = line.Replace('/', '\\');
                if (file.Split('\\').Any(part => part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ") ||
                    part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) || !files.Add(file))
                    throw new InvalidDataException("安装文件清单不正确。");
            }
        }
        if (!files.Contains(App) || !files.Contains(Remove)) throw new InvalidDataException("安装文件清单不完整。");
        return files;
    }

    // Check every component; File.Exists alone can miss broken junctions.
    static FileAttributes? Attributes(string path) {
        try {
            var attrs = File.GetAttributes(path);
            if ((attrs & FileAttributes.ReparsePoint) != 0)
                throw new IOException("安装路径包含链接或目录联接，请改用普通文件夹：" + path);
            return attrs;
        } catch (FileNotFoundException) { return null; }
          catch (DirectoryNotFoundException) { return null; }
    }

    static void CheckFolder(string path) {
        for (var d = new DirectoryInfo(path); d != null; d = d.Parent) {
            var attrs = Attributes(d.FullName);
            if (attrs.HasValue && (attrs.Value & FileAttributes.Directory) == 0)
                throw new IOException("安装路径与已有文件冲突：" + d.FullName);
        }
    }

    static string DirectoryName(string path) {
        path = (path ?? "").Trim().Replace('/', '\\');
        if (path.Length < 4 || path[1] != ':' || path[2] != '\\' || path.IndexOf(':', 2) != -1 ||
            path.Substring(3).Split('\\').Any(p => p.EndsWith(".") || p.EndsWith(" ")))
            throw new IOException(@"请选择本地磁盘中的文件夹，例如 D:\PyMO Studio。");
        string dir = Path.GetFullPath(path).TrimEnd('\\');
        if (dir.Length <= 3) throw new IOException("请选择独立的安装文件夹。");
        CheckFolder(dir);
        return dir;
    }

    static string Digest(Stream input) {
        using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "");
    }

    static void CheckTarget(string dir, bool removing) {
        string original = Existing();
        bool registered = original.Length > 0 && Names.Equals(original.TrimEnd('\\', '/'), dir);
        if (removing) {
#if !SMOKE
            if (!registered) throw new IOException("安装位置与系统记录不符。请从 Windows 的应用列表中卸载当前版本。");
#endif
            var exe = Path.Combine(dir, Remove);
            if (!Attributes(exe).HasValue) throw new IOException("找不到原卸载程序，请先重新安装。");
            using (var a = File.OpenRead(exe))
            using (var b = File.OpenRead(Self.Location))
                if (!Names.Equals(Digest(a), Digest(b))) throw new IOException("卸载程序版本不符，请重新启动卸载。");
            return;
        }
        if (!registered && original.Length > 0 && File.Exists(Path.Combine(original, App)))
            throw new IOException("请升级到原安装目录，或先卸载旧版本：" + original);
        if (!Directory.Exists(dir) || !Directory.EnumerateFileSystemEntries(dir).Any()) return;
        bool isStudio = File.Exists(Path.Combine(dir, App));
#if !SMOKE
        isStudio = isStudio && (registered || File.Exists(Path.Combine(dir, @"resources\app.asar")));
#endif
        if (!isStudio || File.Exists(Path.Combine(dir, "gameconfig.txt")) ||
            File.Exists(Path.Combine(dir, @"resources\game\gameconfig.txt")))
            throw new IOException("文件夹内有其他文件或游戏工程。请选择空文件夹或原 PyMO Studio 安装目录。");
    }

    static void CheckFile(string path) {
        CheckFolder(Path.GetDirectoryName(path));
        var attrs = Attributes(path);
        if (!attrs.HasValue) return;
        if ((attrs.Value & (FileAttributes.ReadOnly | FileAttributes.Directory)) != 0)
            throw new UnauthorizedAccessException("无法替换只读文件或同名文件夹：" + path);
        // An image in use may allow renames even though opening for write fails.
        try { using (File.Open(path, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete)) {} }
        catch (IOException ex) {
            int code = ex.HResult & 0xffff;
            if (code != 32 && code != 33 && code != 1224) throw;
            throw new IOException("文件正在使用。请保存工程，关闭 PyMO Studio、使用手册和相关 Agent 连接后重试。", unchecked((int)0x80070020));
        }
    }

    static long Extract(string fresh, HashSet<string> files, Action<int, string> progress) {
        progress(3, "正在校验安装包");
        using (var input = Resource("payload.zip")) {
            using (var reader = new StreamReader(Resource("payload.sha256")))
                if (!Names.Equals(reader.ReadToEnd().Trim(), Digest(input)))
                    throw new InvalidDataException("安装包校验失败，请重新下载安装程序。");
            input.Position = 0;
            using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) {
                var pending = new HashSet<string>(files, Names);
                long bytes = zip.Entries.Sum(e => e.Length);
                if (new DriveInfo(Path.GetPathRoot(fresh)).AvailableFreeSpace < bytes + 1024 * 1024)
                    throw new IOException("磁盘空间不足，请至少预留 " + (bytes / 1048576 + 2) + " MB。");
                long done = 0;
                int last = 0;
                byte[] buffer = new byte[256 * 1024];
                foreach (var entry in zip.Entries) {
                    if (entry.Name.Length == 0 && entry.Length == 0) continue;
                    var name = entry.FullName.Replace('/', '\\');
                    if (!pending.Remove(name)) throw new InvalidDataException("安装包清单与文件不符。");
                    string file = Path.Combine(fresh, name);
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    using (var source = entry.Open())
                    using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                        int n;
                        while ((n = source.Read(buffer, 0, buffer.Length)) > 0) {
                            output.Write(buffer, 0, n);
                            done += n;
                            int percent = 7 + (int)(done * 78 / Math.Max(1, bytes));
                            if (percent > last) {
                                progress(percent, "正在解压 " + Path.GetFileName(name));
                                last = percent;
                            }
                        }
                        if (output.Length != entry.Length) throw new InvalidDataException("安装文件不完整：" + name);
                    }
                }
                if (pending.Count != 0) throw new InvalidDataException("安装包缺少必要文件。");
                return bytes;
            }
        }
    }

    static void CleanEmpty(string dir) {
        try { Directory.Delete(dir, false); }
        catch (IOException) {} catch (UnauthorizedAccessException) {}
    }

    static void Publish(string fresh, string dir, string name, Stack<Action> undo) {
        string target = Path.Combine(dir, name);
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        File.Move(Path.Combine(fresh, name), target);
        undo.Push(() => File.Delete(target));
    }

    static void Change(string path, bool removing, bool desktop, bool menu, bool explorer, Action<int, string> progress) {
        bool created;
        using (var mutex = new Mutex(false, @"Local\PyMOStudio.Setup", out created)) {
            if (!created) throw new IOException("另一个安装或卸载进程正在运行，请稍后再试。");
            progress(1, "正在检查安装目录");
            string dir = DirectoryName(path);
            CheckTarget(dir, removing);
            var files = Manifest();
            foreach (string name in files) CheckFile(Path.Combine(dir, name));
            bool newRoot = !Directory.Exists(dir);
            string temp = Path.Combine(dir, ".pymo-" + Path.GetRandomFileName());
            string fresh = Path.Combine(temp, "new");
            string old = Path.Combine(temp, "old");
            var undo = new Stack<Action>();
            bool keepBackup = false;
            var folders = files.Select(f => Path.GetDirectoryName(Path.Combine(dir, f)))
                .SelectMany(p => Parents(p, dir)).Distinct(Names).OrderByDescending(p => p.Length).ToList();
            var missing = folders.Where(p => !Directory.Exists(p)).ToList();
            if (Attributes(temp).HasValue) throw new IOException("临时目录已被占用，请重试。");
            try {
                Directory.CreateDirectory(temp);
#if SMOKE
                if (!removing) Extract(fresh, files, progress);
#else
                long size = removing ? 0 : Extract(fresh, files, progress);
#endif
                int count = 0;
                // Move aside on the same volume. Each reverse action is recorded
                // immediately, including partial swaps and shell integration.
                foreach (string name in files.OrderBy(n => n == App ? 0 : 1)) {
                    string target = Path.Combine(dir, name);
                    CheckFile(target);
                    if (File.Exists(target)) {
                        string backup = Path.Combine(old, name);
                        Directory.CreateDirectory(Path.GetDirectoryName(backup));
                        File.Move(target, backup);
                        undo.Push(() => File.Move(backup, target));
                    }
                    // Keep Studio unavailable until every dependency is in place.
                    if (!removing && !Names.Equals(name, App)) Publish(fresh, dir, name, undo);
                    count++;
                    progress(removing ? 3 + count * 90 / files.Count : 85 + count * 9 / files.Count,
                        removing ? "正在移除程序文件" : "正在安装程序文件");
                }
                if (!removing) Publish(fresh, dir, App, undo);
                progress(96, removing ? "正在清理快捷方式" : "正在设置快捷方式");
#if !SMOKE
                Shortcut(Environment.SpecialFolder.DesktopDirectory, Product, dir, App, desktop, undo);
                Shortcut(Environment.SpecialFolder.Programs, Product, dir, App, menu, undo);
                Shortcut(Environment.SpecialFolder.Programs, Product + " 使用手册", dir, Product + " Help.exe", menu, undo);
                ExplorerRegistration.Update(dir, explorer, undo);
                Register(dir, size, removing, explorer, undo);
                ExplorerRegistration.Notify();
#endif
            } catch (Exception ex) {
                while (undo.Count > 0) {
                    try { undo.Pop()(); } catch { keepBackup = true; }
                }
                foreach (var folder in missing) CleanEmpty(folder);
                if (keepBackup) throw new IOException("操作失败，部分文件未能还原，备份保留在：" + temp + "。" + ex.Message, ex);
                throw;
            } finally {
                if (!keepBackup) {
                    try { Directory.Delete(temp, true); }
                    catch (IOException) {} catch (UnauthorizedAccessException) {}
                }
                if (newRoot) CleanEmpty(dir);
            }
            if (removing) {
                foreach (var folder in folders) CleanEmpty(folder);
                CleanEmpty(dir);
            }
            progress(100, removing ? "卸载完成" : "安装完成");
        }
    }

    static IEnumerable<string> Parents(string path, string dir) {
        while (path != null && !Names.Equals(path, dir)) {
            yield return path;
            path = Path.GetDirectoryName(path);
        }
    }

#if !SMOKE
    // Only change shortcuts that still point at this installation. Do not
    // replace links the user made for a different copy or another application.
    static void Shortcut(Environment.SpecialFolder folder, string label, string dir,
                         string file, bool create, Stack<Action> undo) {
        string location = Environment.GetFolderPath(folder);
        if (location.Length == 0) {
            if (create) throw new IOException("无法访问快捷方式目录，请取消对应选项后重试。");
            return;
        }
        string path = Path.Combine(location, label + ".lnk");
        string target = Path.Combine(dir, file);
        bool exists = File.Exists(path);
        if (!exists && !create) return;
        if (exists && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return;
        Type type = Type.GetTypeFromProgID("WScript.Shell", true);
        object shell = Activator.CreateInstance(type);
        object link = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[]{ path });
        Type t = link.GetType();
        if (exists) {
            string current = (string)t.InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null);
            if (!Names.Equals(current, target)) return;
            if (create) return;
            byte[] original = File.ReadAllBytes(path);
            File.Delete(path);
            undo.Push(() => File.WriteAllBytes(path, original));
        } else {
            t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[]{ target });
            t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link, new object[]{ dir });
            undo.Push(() => File.Delete(path));
            t.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        }
    }

    static void Register(string dir, long bytes, bool removing, bool explorer, Stack<Action> undo) {
        // Registry operations are last. Keep a snapshot of the old NSIS entry
        // until all changes have succeeded, including value types and paths.
        var values = new Dictionary<string, object>(Names);
        var kinds = new Dictionary<string, RegistryValueKind>(Names);
        bool existed;
        using (var key = Registry.CurrentUser.OpenSubKey(RegPath)) {
            existed = key != null;
            if (existed) foreach (string name in key.GetValueNames()) {
                values[name] = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                kinds[name] = key.GetValueKind(name);
            }
        }
        undo.Push(() => {
            if (!existed) { Registry.CurrentUser.DeleteSubKey(RegPath, false); return; }
            using (var k = Registry.CurrentUser.CreateSubKey(RegPath)) {
                foreach (string name in k.GetValueNames()) if (!values.ContainsKey(name)) k.DeleteValue(name);
                foreach (var v in values) k.SetValue(v.Key, v.Value, kinds[v.Key]);
            }
        });
        if (removing) { Registry.CurrentUser.DeleteSubKey(RegPath, false); return; }
        string command = "\"" + Path.Combine(dir, Remove) + "\"";
        using (var key = Registry.CurrentUser.CreateSubKey(RegPath)) {
            key.SetValue("DisplayName", Product);
            key.SetValue("DisplayVersion", DisplayVersion);
            key.SetValue("DisplayIcon", "\"" + Path.Combine(dir, App) + "\",0");
            key.SetValue("Publisher", "Azure Production");
            key.SetValue("InstallLocation", dir);
            key.SetValue("ExplorerIntegration", explorer ? 1 : 0);
            key.SetValue("UninstallString", command);
            key.SetValue("QuietUninstallString", command + " /S");
            key.SetValue("EstimatedSize", (int)((bytes + 1023) / 1024));
            key.SetValue("NoModify", 1);
            key.SetValue("NoRepair", 1);
        }
    }
#endif
}
