using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;

[assembly: AssemblyTitle("PyMO Studio Agent")]
[assembly: AssemblyProduct("PyMO Studio")]
[assembly: AssemblyCompany("Azure Production")]

internal static class StudioAgent {
    // Escape for CommandLineToArgvW, including JSON and paths ending in a slash.
    static string Quote(string arg) {
        var b = new StringBuilder("\"");
        int n = 0;
        foreach (char c in arg) {
            if (c == '\\') { n++; continue; }
            b.Append('\\', c == '"' ? 2 * n + 1 : n).Append(c);
            n = 0;
        }
        return b.Append('\\', 2 * n).Append('"').ToString();
    }

    static int Main(string[] args) {
        try {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string exe = Path.Combine(dir, "PyMO Studio.exe");
            string archive = Path.Combine(dir, "resources", "app.asar");
            if (!File.Exists(exe) || !File.Exists(archive)) throw new FileNotFoundException();
            var command = new StringBuilder(Quote(Path.Combine(archive, "agent-cli.js")));
            foreach (string arg in args) command.Append(' ').Append(Quote(arg));
            var start = new ProcessStartInfo(exe, command.ToString()) { UseShellExecute = false };
            start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            start.EnvironmentVariables.Remove("ELECTRON_NO_ASAR");
            // Keep the original handles for binary-clean MCP pipes and EOF.
            using (var child = Process.Start(start)) {
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch (Exception ex) {
            Console.Error.WriteLine("PyMO Studio Agent: keep the app folder intact. " + ex.Message);
            return 1;
        }
    }
}
