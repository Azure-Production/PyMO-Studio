using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("PyMO Studio 使用手册")]
[assembly: AssemblyProduct("PyMO Studio")]
[assembly: AssemblyCompany("Azure Production")]

internal static class StudioHelp {
    // Keep a standalone copy usable from a USB drive or a read-only directory.
    static string Materialize(string name) {
        Assembly assembly = Assembly.GetExecutingAssembly();
        string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PyMO Studio", "Help", assembly.ManifestModule.ModuleVersionId.ToString("N"));
        Directory.CreateDirectory(dir);
        string target = Path.Combine(dir, name);
        using (Stream source = assembly.GetManifestResourceStream(name)) {
            if (File.Exists(target) && new FileInfo(target).Length == source.Length) return target;
            using (var output = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None))
                source.CopyTo(output);
        }
        return target;
    }

    [STAThread]
    static int Main(string[] arguments) {
        if (Array.IndexOf(arguments, "/web") == -1) {
            try {
                string hh = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "hh.exe");
                Process.Start(new ProcessStartInfo(hh, "\"" + Materialize("PyMO-Studio.chm") + "\"") { UseShellExecute = false });
                return 0;
            } catch (Exception) { /* A Windows edition without HTML Help can use the browser. */ }
        }
        try {
            Process.Start(new ProcessStartInfo(Materialize("index.html")) { UseShellExecute = true });
            return 0;
        } catch (Exception ex) {
            MessageBox.Show("无法打开手册。请从工作台的「帮助」中选择「网页版手册」。\n" + ex.Message,
                "PyMO Studio 使用手册", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
