<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./studio/brand/lockup-dark.png">
    <img src="./studio/brand/lockup.png" width="420" alt="PyMO Studio">
  </picture>
</p>

<p align="center">
  <strong>在 Windows 上创作、试玩和发布 PyMO 与 CPyMO 视觉小说</strong><br>
  Windows 10 / 11 · x64 · 简体中文 · 27.0（270102）
</p>

<p align="center">
  <a href="https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Setup-x64.exe"><strong>下载安装版</strong></a> ·
  <a href="https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Portable-x64.zip"><strong>下载便携版</strong></a> ·
  <a href="https://github.com/Azure-Production/PyMO-Studio/releases">全部版本与校验文件</a>
</p>

<p align="center">
  <a href="https://pymostudio.pages.dev/">官网</a> ·
  <a href="./manual/guide.md">使用手册</a> ·
  <a href="./CHANGELOG.md">更新记录</a> ·
  <a href="https://github.com/Strrationalism/CPyMO">上游 CPyMO</a> ·
  <a href="https://github.com/Azure-Production/PyMO-Studio/tree/fork-cpymo">CPyMO Fork 分支</a>
</p>

**PyMO Studio** 把剧本、分镜和场景预览放在同一个窗口里。把光标移到一句对白，就能看到这一刻的背景、立绘和文字。想知道玩家选了另一条路会发生什么，按 **F5** 就能从头试玩。

![PyMO Studio 工作台：左侧是工程素材，中间正在编辑 start.ykm，右侧实时预览光标所在行的画面。](./docs/images/workbench.png)

## 第一次使用

**安装版**适合日常使用和升级。安装时可勾选文件关联和右键菜单，之后就能在资源管理器里新建或打开工程。**便携版**请先完整解压，再运行 `PyMO Studio.exe`。

已有工程？按 **Ctrl+O**，选择包含 `gameconfig.txt` 的文件夹。只有编译后 `.txt` 剧本的游戏按 PyMO 工程打开，即使它可以在 CPyMO 播放器中运行。

| 选择工程 | 编辑的文件 | 写作方式 |
| :-- | :-- | :-- |
| [PyMO](./manual/reference.md) | `script/*.txt` | 用 `#say` 写对白，也可以在「插入」里选择旁白、立绘和选项。 |
| [CPyMO · YukimiScript](./manual/yukimi.md) | `src/*.ykm` | 直接写旁白，用 `@` 补全指令。工作台在试玩前自动编译。 |

### 试写第一幕

按 **Ctrl+N**，选择「PyMO 工程 → 空白剧本」，填好游戏名称并创建工程。打开 `script/start.txt`，把内容换成这三行：

```text
#title 末班车
#say 站台上的灯一盏接一盏地灭了。
#say 小夏,等一下，那辆车上好像有人。
```

按 **Ctrl+S** 保存，按 **F7** 检查，再按 **F5** 试玩。按空格从旁白推进到小夏的对白，按 **Esc** 回到编辑器。角色名后用半角逗号 `,` 分隔，正文里用中文逗号 `，`。

<details>
<summary>用 CPyMO 写同一幕，并让玩家做一次选择</summary>

新建「CPyMO · YukimiScript」入门示例，把 `src/start.ykm` 换成以下内容。这里的 `#` 表示注释，所以不能直接粘贴上面的 `#say`。

```text
- scene "start"
@__define_character x "小夏"
@bg "canvas" BG_NOFADE 0
站台上的灯一盏接一盏地灭了。
x:等一下，那辆车上好像有人。
@sel "跑过去"
@sel "留在站台"
@sel_do
@if_sel 0
  车门开了。司机递给我一张昨天的车票。
@else
  车开走了。玻璃上映出我身后多出来的一个人。
@endif
```

按 **F5** 分别走两条路线。右侧预览按剧本顺序推算画面，实际选项结果以试玩为准。按 **F1** 可随时查阅当前工程的语法。

</details>

## Debug 平台

按 **F6** 打开 Debug 平台，点击「开始」从工程入口创建调试会话。在行号左侧点击或按 **F9** 设置断点，按 **F8** 运行到断点，按 **F10** 执行下一条指令。遇到分支时在平台中选择路线，也可随时暂停、重启或停止调试。

![Debug 平台：编辑器标记断点和执行位置，下方面板显示会话变量、调用栈、分支选项与执行日志。](./docs/images/debug-pymo.png)

平台显示暂停位置、断点、会话变量、调用栈与执行日志，点击位置可回到剧本。PyMO 从工程入口执行当前编辑内容；CPyMO 先编译当前工程，再把执行位置和断点映射回 `.ykm` 源行。两种工程都支持未保存的编辑，另见 [CPyMO 调试界面](./docs/images/debug-cpymo.png)。

| 快捷键 | 操作 |
| :-- | :-- |
| **F6** | 打开 Debug 平台 |
| **F9** | 添加或取消当前行断点 |
| **F8** | 开始或继续调试 |
| **F10** | 执行下一条指令 |
| **Shift+F5** | 停止调试；没有调试会话时从当前行试玩 |

断点按工程保留。标签、注释、空白和选项文字上的断点会对应到后续可执行行，未绑定的断点会明确标记。修改变量只影响当前会话；修改剧本或工程设置后需重新开始调试。Debug 使用 Studio 内置预览运行时，实际目标平台的媒体、系统界面和时序仍需用对应播放器核对。详见[断点调试手册](./manual/guide.md#debug-平台与断点调试)。

## 下载 27.0（270102）

| 文件 | 用途 |
| :-- | :-- |
| [安装版 · Setup-x64.exe](https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Setup-x64.exe) | 在 Windows 10 / 11 x64 上安装或升级。 |
| [便携版 · Portable-x64.zip](https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Portable-x64.zip) | 完整解压后运行 `PyMO Studio/PyMO Studio.exe`。 |
| [完整源码 · Source.zip](https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Source.zip) | 包含构建脚本、测试和手册源码。 |
| [SHA-256 校验值](https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/SHA256SUMS-27.0-270102.txt) | 核对上述三个文件的完整性。 |

本版新增功能与验证结果见[27.0 更新提要](./docs/releases/27.0-270102.md)，历史版本见[更新记录](./CHANGELOG.md)。

## 从剧本到发布

- **调整画面**：在分镜中选择对白，试排字体、字号和姓名颜色。在场景预览中拖动选项，检查按钮的实际点击范围。
- **整理素材**：按 **Ctrl+Shift+F** 查找引用某张背景、某个标签或某位角色的剧本。用「素材 → 压缩素材」生成压缩副本，保留原文件。
- **迁移旧作**：「转译 → 转为 CPyMO 工程」会新建工程，逐章编译并核对台词和普通选项。未通过核对的章节保留为完整的 `.txt`，仍可参与试玩和发布。
- **协作修改**：「帮助 → AI Agent」可接入 Codex、Claude Code、腾讯 WorkBuddy 和其他 MCP 客户端。可先审阅修改、模拟分支，再决定是否保存。详见 [Agent 接入指南](./Agent-Guide.md)。

| 想把作品交给谁？ | 在「发布」中选择 | 交付内容 |
| :-- | :-- | :-- |
| Windows 玩家 | Windows 游戏 · x64 | 发送整个游戏目录或其压缩包，播放器和依赖已包含在内。 |
| 共同创作的人 | 可编辑工程 / PyMO 工程 ZIP | 对方解压后可继续编辑剧本和素材。 |
| PyMO 安卓版玩家 | PyMO 1.2 安卓工程 | 把导出的目录复制到手机上的 PyMO 游戏目录。 |
| 其他平台的玩家 | CPyMO 工程 → 平台转换 | 可生成 PC / Android、S60v3、S60v5、3DS、PSP、Wii 的游戏数据，需另备对应播放器。 |

**导入其他引擎的作品**仍是实验性功能。通过「转译 → 自动导入」处理 ONScripter、KRKR / KAG 或 Ren’Py 工程后，请对照导入报告检查缺失素材、脚本跳转和特殊效果。参阅 [混合转译](./混合转译说明.md) · [ONS 导入](./ONS导入说明.md) · [Ren’Py 导入](./RenPy导入说明.md)。

## 从源码运行

在 Windows x64 上安装 Node.js 22.16 或更高版本和 npm。使用仓库源码或[发行版源码包](https://github.com/Azure-Production/PyMO-Studio/releases/download/v27.0-270102/PyMO-Studio-27.0-270102-Source.zip)，在 `package.json` 所在目录执行：

```powershell
npm ci
npm run prepareAssets
npm start
```

<details>
<summary>运行测试、构建安装包和更新手册</summary>

准备 Gyan 的 Windows x64 静态完整版 FFmpeg，保留 `bin` 上一级的 `LICENSE` 和 `README.txt`。将 `bin` 加入 `PATH`，或通过 `PYMO_FFMPEG` 指定 `ffmpeg.exe` 的绝对路径。打包还会用到 .NET Framework 4 的 64 位 `csc.exe`。请保留 `vendor-cpymo` 和 `vendor-yukimi` 中的工具、源码与许可。

| 命令 | 用途 |
| :-- | :-- |
| `npm test` | 运行单元测试。 |
| `node build.cjs --smoke` | 在独立目录验证安装、启动和卸载。 |
| `npm run build` | 在 `../outputs/` 生成安装程序与便携目录。 |
| `npm run help -- --html-only` | 根据 `manual/` 重建网页手册。生成 CHM 时将 `PYMO_HHC` 指向 `hhc.exe`，再运行 `npm run help`。 |

完整检查流程见 [Windows CI](./.github/workflows/ci.yml)。

</details>

## 项目来源与许可

本项目的 [**fork-cpymo 分支**](https://github.com/Azure-Production/PyMO-Studio/tree/fork-cpymo) **Fork 自 [Strrationalism/CPyMO](https://github.com/Strrationalism/CPyMO)**。该分支从上游提交 [5a746bc](https://github.com/Strrationalism/CPyMO/commit/5a746bc72a4a8c127e0aee7deb20bf415c385ae2) 分出，[合入了 PyMO Studio 的独立开发历史](https://github.com/Azure-Production/PyMO-Studio/commit/055b0e90782492f6a42cd3cc00120dac62f9e506)。

CPyMO 由许兴逸（Seng-Jik）用 C 语言重写经典 PyMO 引擎。Studio 使用上游的 `libpymo.ykm` 编译剧本，并独立调用 `cpymo-tool` 完成平台转换、资源精简和相册缓存生成。

- **PyMO** © 2011 chen_xin_ming · [原版许可](./studio/PYMO-LICENSE.txt)
- **CPyMO** © 2020 Seng-Jik 许兴逸及贡献者 · [工具与对应源码](./vendor-cpymo/CPyMO-README.txt) · [AGPL-3.0](./vendor-cpymo/CPyMO-AGPL-3.0.txt)
- **YukimiScript** · [编译器与脚本库说明](./vendor-yukimi/YukimiScript-NOTICES.txt)
- **PyMO Studio** © 2026–2027 Azure Production By KonataLover · [MIT](./LICENSE) · [第三方许可](./studio/NOTICES.txt) · [示例作品署名](./studio/eden/CREDITS.txt)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/azure-production-dark.png">
    <img src="./studio/brand/azure.png" width="260" alt="Azure Production">
  </picture>
  <br>创始开发者：蓝色柳丁（KonataLover）
</p>
