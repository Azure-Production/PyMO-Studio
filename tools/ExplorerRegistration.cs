using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;

// Only per-user classes. Never change UserChoice, shared .txt associations,
// another application's registered command, or an entire registry subtree.
internal static class ExplorerRegistration {
    internal interface IStore {
        object Read(string key, string name);
        void Write(string key, string name, string value);
    }

    sealed class Classes : IStore {
        const string Prefix = @"Software\Classes\";
        public object Read(string key, string name) {
            using (var item = Registry.CurrentUser.OpenSubKey(Prefix + key)) {
                if (item == null) return null;
                object value = item.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                if (value == null || item.GetValueKind(name) == RegistryValueKind.String) return value;
                return false; // Foreign data, even if expansion yields the same text.
            }
        }
        public void Write(string key, string name, string value) {
            if (value != null) {
                using (var item = Registry.CurrentUser.CreateSubKey(Prefix + key))
                    item.SetValue(name, value, RegistryValueKind.String);
                return;
            }
            using (var item = Registry.CurrentUser.OpenSubKey(Prefix + key, true))
                if (item != null) item.DeleteValue(name, false);
            while (!String.IsNullOrEmpty(key) && key != @"*\shell" && key != @"Directory\shell") {
                using (var item = Registry.CurrentUser.OpenSubKey(Prefix + key))
                    if (item == null || item.ValueCount != 0 || item.SubKeyCount != 0) return;
                Registry.CurrentUser.DeleteSubKey(Prefix + key, false);
                int split = key.LastIndexOf('\\');
                if (split < 0) return;
                key = key.Substring(0, split);
            }
        }
    }

    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int change, uint flags, IntPtr first, IntPtr second);
    internal static void Notify() {
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); // SHCNE_ASSOCCHANGED
    }

    internal static void Update(string dir, bool enable, Stack<Action> undo) {
        Change(new Classes(), dir, enable, undo);
    }

    internal static void Change(IStore store, string dir, bool enable, Stack<Action> undo) {
        string app = "\"" + Path.Combine(dir, "PyMO Studio.exe") + "\"";
        string command = app + " --studio-open \"%1\"";
        Action<string,string,string> change = (key,name,value) => {
            object old = store.Read(key, name);
            if (enable) {
                if (Object.Equals(old, value)) return;
                if (old != null) throw new IOException("已有其他程序注册了 " + key + "，请取消右键菜单选项后重试。");
            } else if (!Object.Equals(old, value)) return;
            undo.Push(() => store.Write(key, name, old as string));
            store.Write(key, name, enable ? value : null);
        };
        foreach (string type in new [] { "PyMO", "CPyMO" }) {
            string id = "PyMOStudio." + type + "Project";
            string ext = "." + type.ToLowerInvariant();
            string icon = "\"" + Path.Combine(dir, "resources", type.ToLowerInvariant() + ".ico") + "\",0";
            string open = id + @"\shell\open\command";
            string create = ext + @"\ShellNew";
            if (!enable && !Object.Equals(store.Read(open, ""), command)) continue;
            if (enable && !Object.Equals(store.Read(open, ""), command)) {
                foreach (string name in new [] { "NullFile", "FileName", "Command", "Data" })
                    if (store.Read(create, name) != null) throw new IOException(ext + " 已有新建菜单。请取消右键菜单选项后重试。");
            }
            if (enable || Object.Equals(store.Read(ext, ""), id)) {
                change(ext, "", id);
                change(create, "NullFile", "");
            }
            change(id, "", type + " 工程");
            change(id + @"\DefaultIcon", "", icon);
            change(open, "", command);
        }
        foreach (string target in new [] { "*", "Directory" }) {
            string key = target + @"\shell\PyMOStudio.Open";
            if (!enable && !Object.Equals(store.Read(key + @"\command", ""), command)) continue;
            change(key, "", "用 PyMO Studio 打开");
            change(key, "Icon", app + ",0");
            change(key, "MultiSelectModel", "Single");
            change(key + @"\command", "", command);
        }
    }
}
