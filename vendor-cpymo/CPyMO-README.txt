CPyMO © 2020 Seng-Jik 许兴逸 · https://github.com/Strrationalism/CPyMO
cpymo-tool.exe v1.1.9, Windows x64. Independent, unmodified command line utility.
License: GNU Affero General Public License v3 (CPyMO-AGPL-3.0.txt).
No warranty is provided. The license applies to CPyMO, not to user game data.
Binary: https://github.com/Strrationalism/CPyMO/releases/download/v1.1.9/CPyMO.for.Windows.x64.zip
Archive SHA-256: 35a1719b812398ac69249b881a83183e7f858a22753a1dbd21f9827ee026dead
cpymo-tool.exe SHA-256: cbef64284274fec0bfc8fafd0bb12400c9e7d19247c629f9faea889fa74de66e

Corresponding source: CPyMO-tool-source.zip, included beside cpymo-tool.exe.
Extract the source; in a Visual Studio x64 Native Tools Command Prompt:
    cd cpymo-tool
    nmake -f Makefile.Win32 CC=cl
Source tree: https://github.com/Strrationalism/CPyMO/tree/v1.1.9
Includes cpymo/ and cpymo-tool/ plus their required third-party headers:
https://github.com/nothings/stb/tree/af1a5bc352164740c1cc1354942b1c6b72eacb8a (see stb/LICENSE)
https://github.com/rofl0r/endianness.h/tree/7fc56770cb93ed16fee25d3b45e65e49b5e443e8 (see endianness.h/endianness.h)

Studio uses command-line options compatible with CPyMO-GUITool and does not include its code.
https://github.com/PyMO-Ecosphere/CPyMO-GUITool
