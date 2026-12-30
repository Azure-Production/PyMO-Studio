using System;
using System.Collections.Generic;
using System.IO;

// Exercise the same registration plan as setup, without touching the registry.
internal sealed class ExplorerRegistrationTest : ExplorerRegistration.IStore {
    readonly Dictionary<string,string> data = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    public object Read(string key, string name) {
        string result;
        return data.TryGetValue(key + "|" + name, out result) ? result : null;
    }
    public void Write(string key, string name, string value) {
        if (value == null) data.Remove(key + "|" + name);
        else data[key + "|" + name] = value;
    }
    static void Check(bool valid) { if (!valid) throw new Exception("Explorer registration check failed"); }
    static void Main() {
        const string folder = @"D:\程序\PyMO Studio";
        const string open = "\"D:\\程序\\PyMO Studio\\PyMO Studio.exe\" --studio-open \"%1\"";
        var registry = new ExplorerRegistrationTest();
        var undo = new Stack<Action>();
        registry.Write(".txt", "", "Other.App");
        ExplorerRegistration.Change(registry, folder, true, undo);
        foreach (string type in new [] {"PyMO", "CPyMO"}) {
            string ext = "." + type;
            string id = (string)registry.Read(ext, "");
            Check((string)registry.Read(id, "") == type + " 工程");
            Check((string)registry.Read(ext + @"\ShellNew", "NullFile") == "");
            Check((string)registry.Read(id + @"\shell\open\command", "") == open);
            Check(((string)registry.Read(id + @"\DefaultIcon", "")).Contains(type.ToLowerInvariant() + ".ico"));
        }
        foreach (string root in new [] {"*", "Directory"}) {
            string key = root + @"\shell\PyMOStudio.Open";
            Check((string)registry.Read(key, "") == "用 PyMO Studio 打开");
            Check((string)registry.Read(key + @"\command", "") == open);
        }
        undo.Clear();
        ExplorerRegistration.Change(registry, folder, true, undo);
        Check(undo.Count == 0);
        ExplorerRegistration.Change(registry, folder, false, undo);
        Check(registry.data.Count == 1 && (string)registry.Read(".txt", "") == "Other.App");
        undo.Clear();
        registry.Write(".cpymo", "", "Foreign.App");
        try { ExplorerRegistration.Change(registry, folder, true, undo); Check(false); }
        catch (IOException) { while (undo.Count > 0) undo.Pop()(); }
        Check(registry.data.Count == 2 && (string)registry.Read(".cpymo", "") == "Foreign.App");
        Console.WriteLine("Passed: isolated ShellNew, open commands, icons, upgrade, removal, conflict rollback.");
    }
}
