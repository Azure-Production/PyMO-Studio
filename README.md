# PyMO Studio 26.0（261230）

[下载发行包](https://github.com/Azure-Production/PyMO-Studio/releases) · [更新记录](CHANGELOG.md) · [官网](https://pymostudio.pages.dev/) · [上游 CPyMO](https://github.com/Strrationalism/CPyMO)

PyMO Studio 是面向 Windows 10 和 Windows 11（x64）的简体中文视觉小说编辑器。可编辑经典 PyMO 剧本或 CPyMO 的 YukimiScript 源剧本，在工作台预览、试玩、管理素材并导出游戏。


| 发行文件 | 用途 |
| --- | --- |
| `PyMO-Studio-26.0-261230-Setup-x64.exe` | 安装或升级，可选添加资源管理器菜单和工程文件关联。 |
| `PyMO-Studio-26.0-261230-Portable-x64.zip` | 便携版。完整解压后运行 `PyMO Studio.exe`。 |
| `PyMO-Studio-26.0-261230-Source.zip` | 源码包。构建步骤见下文。 |

启动时先显示居中的 552 × 368 小窗。首次进入工作台可点击「开始向导」，按高亮位置体验从剧本、字体试排到试玩的七步操作。按 Esc 或点击「跳过向导」退出。完成或跳过后可在「帮助 → 新手向导」重新打开。

「插入」功能区按文字、画面、声音与视频、剧情流程分组。点「插入 → 字体编辑」或右击剧本、对白正文，可按中文或英文名搜索 Windows 已安装字体，也可选预设或导入 TTF，并试排字号、对白和姓名颜色。字体应用于整个工程。Nintendo 3DS 转换会提示默认使用思源黑体，并从转换副本中排除工程字体。

## PyMO 和 CPyMO（YukimiScript）工程

安装或升级时可选择添加资源管理器右键菜单与工程文件关联。右击桌面或文件夹空白处，在「新建」里选 PyMO 工程（.pymo）或 CPyMO 工程（.cpymo）。命名后双击入口，首次打开会在旁边创建工程目录，移动时保留两者。已有工程可右击文件或文件夹选「用 PyMO Studio 打开」。Windows 11 可在「显示更多选项」中找到该命令。便携版不注册菜单。

- **PyMO 工程**：直接编辑 script/*.txt，使用经典指令，例如 #say。
- **CPyMO（YukimiScript）工程**：编辑 src/*.ykm 源剧本，使用 YukimiScript 写作；试玩前由内置编译器生成 PyMO 剧本。

「文件 → 新建工程」先选格式。「文件 → 打开工程」按已有剧本识别格式并显示在工作台；只含已编译 .txt 的游戏数据可以按 PyMO 格式打开，CPyMO 也能运行这种数据。对于解压后带一层外壳的旧游戏，Studio 可以打开唯一的直接子工程；有多个工程时请选中对应子目录。

「转译 → 编译 YukimiScript」使用内置 ykmc 0.8.3 和 libpymo.ykm，将 src 目录下的 .ykm 文件编译为同名剧本。编译结果可以另存为新副本；请确认 startscript 指向实际存在的剧本，并避免 src 和 script 中的文件同名。

内置编译支持模板默认的剧本编译和标准游戏素材复制。使用自定义 .pipe、额外脚本库或特殊媒体处理时，请用原项目的构建方式生成游戏目录后再打开。

「转译 → 转为 CPyMO 工程」按 [上游 pymo2ykm](https://github.com/Strrationalism/CPyMO/blob/5a746bc72a4a8c127e0aee7deb20bf415c385ae2/pymo2ykm.ps1) 的转换思路生成新工程。Studio 独立解析原剧本并逐章编译回查，保留清单和不兼容的完整 .txt。检查转换日志，再用 F5 实测各条路线。

编辑 .ykm 时右侧自动显示光标所在场景。F1 打开语法示例，@ 或 Ctrl+空格补全。F7 检查全工程。AI Agent 支持 .ykm 试改、编译、审阅、提交、回退与导出，见 Agent-Guide.md。CPyMO 工程「帮助」含上游 GitHub 入口。

## CPyMO 平台转换和试玩

平台转换、精简、相册缓存和外部播放器入口只在 CPyMO 工程中显示。

「发布 → 平台转换」使用内置 cpymo-tool 1.1.9。选择 PyMO（PC / Android）、S60v3、S60v5、3DS、PSP 或 Wii，按需勾选 PAK。转换会按目标尺寸和画面比例调整素材，生成游戏数据目录，需要目标平台的播放器。请复查坐标、转场、音视频与分支。原生工具对文件名有限制：建议剧本与素材名使用简短英文字母、数字和下划线，中文标题、路径和对白可以保留。

- **精简工程**：只保留从入口可追踪到的资源。包含单行条件指令的引用。动态加载的文件请手动核对。
- **生成相册缓存副本**：根据 #album 和对应的剧本清单重建缓存。原工程的旧缓存不变。
- **CPyMO 试玩**：在「发布」选项卡选择本机的 cpymo.exe，再选择试玩副本保存位置。外部播放器由用户另备。F5 仍使用 Studio 内置预览。

转换和试玩包含编辑器当前的未保存内容。结果另存为副本；在完成窗口可查看转换日志。工具说明、许可和 cpymo-tool 对应源码在安装目录 resources/tools 中。

## 工作室与项目来源

PyMO © 2011 chen_xin_ming

[CPyMO](https://github.com/Strrationalism/CPyMO) © 2020 Seng-Jik 许兴逸 · 基于 PyMO 的 C 语言重构版，也是 PyMO Studio 的上游项目。

PyMO Studio © 2026 Azure Production By KonataLover

项目创始开发者：**蓝色柳丁（Konatalover）** · Azure Production。工程制作与转换流程参考 CPyMO-YukimiScript-Template、CPyMO-GUITool。「帮助 → 关于软件」中可访问官网、项目源码、开发者主页和上游项目，或查看开源许可与启动页。


## 压缩素材

「素材 → 压缩素材」使用内置 FFmpeg，把当前工程（含未保存编辑）另存为压缩副本。可选择图片、音频、视频和压缩预设。PNG、FLAC 无损压缩；JPEG 背景、MP3、Ogg Vorbis、MP4 按预设压缩。未变小、压缩失败或不支持的文件，以及原有 PAK 包，保留原内容。结果显示实际节省的空间，可在 Studio 中打开副本检查。

## 安装和使用

新版安装器：双击 Setup，选择安装位置和快捷方式。升级会沿用旧版的安装目录。安装过程会校验文件并显示进度；如遇占用，请先关闭工作台与使用中的 Agent 再重试。可从 Windows 应用列表卸载，保留工程和个人设置。

AI Agent：提供 Codex、Claude Code 和腾讯 WorkBuddy 三种专用配置，其他客户端使用通用 MCP。接入文件导出到工作台用户数据目录，不改游戏工程。

AI 协作：打开自己的工程，选择「帮助 → AI Agent」。接入细节见 [AI Agent 接入指南](Agent-Guide.md)。本机程序 pymo-agent.exe 随安装版与便携版提供，依赖同目录的工作台运行时。构建后可运行 node qa-agent-ui.cjs --packaged 和 node qa-agent-e2e.cjs；若安装了 Codex、Claude Code，还可用 node qa-agent-clients.cjs 在临时配置下测试客户端。

首次使用请按 Shift+F1 打开 Windows 使用手册（帮助 → 使用手册），或通过「帮助 → 网页版手册」在本地全文搜索。F1 打开指令参考。

## 内置示例《Eden樂園》

选择「文件 → 新建工程」，在《Eden樂園》旁点击「使用示例」，再点击「选择位置并创建」。新建的独立副本可以直接编辑。同名工程会自动编号。按 F5，点击封面或按回车进入正文；鼠标单击、空格或回车推进。可通过工具栏存档、读档、回看或快进。

工程用 start 打开标题画面，ch01 至 ch06 依次为初到车站、迎接、重逢、夕阳下的归途、夏夜的焰火、离别。原作：Project EDEN 制作委员会，©Team Eye Mask 2005。简体中文汉化 ©2025，完整名单、特别鸣谢和补丁声明见 [CREDITS.txt](studio/eden/CREDITS.txt) 和入口脚本末尾。示例剧本、美术和音乐由用户提供，权利归原作者所有，不包含在工具代码的 MIT 许可中。

名单根据画外之音-旁白的[发布视频](https://www.bilibili.com/video/BV1QRokYsENQ/)与[发布专栏](https://www.bilibili.com/opus/1047527443914555399)校订。查看入口：「帮助 → 关于软件」、新建工程中的「汉化成员」、示例工程的「游戏信息」及试玩或 Windows 游戏的「设置」。汉化补丁仅供日语学习交流，禁止商用；传播时请保留完整补丁和制作声明。

画布为 960 × 544；透明的 system/message.png 配合 msglr 和 msgtb 将正文放在右侧。工作台和导出的 Windows 游戏支持选填的 msglineheight（像素）和 bgmfade（毫秒），其他引擎可能按默认行距和音频切换方式播放。原包中 m3.ogg 未在剧情中调用，保留在素材库。示例独立打包到 resources/eden.asar，发布其他工程时不会附带整部作品。

## 场景预览和试玩

选中菜单指令，在右侧场景预览点「定位」可查看原始像素、百分比、脚本区域和实际命中框。拖动文字菜单会移动整组，拖动图片菜单只改该按钮；「指令属性」也可输入精确坐标。普通 #sel 使用固定底图 option.png（顶边 40 像素），可用「改为自定区域」转成 #select_text，保留选项与 FSEL 顺序。预览右上角可放大并切换「原始大小」。试玩与导出的 Windows 游戏使用相同坐标，工具栏在画面外。

新建时可选「菜单教程 · 320 × 240」。用自己的 PyMO 工程测试时，选择含 gameconfig.txt 的目录。对白及姓名位置使用工程设定和 system 素材，可在「工程设置」改边距；舞台直接使用图集和灰度遮罩。编辑预览可翻阅长对白。Windows 和 Symbian 的字体可能有不同的字宽；引擎设置、存读档等系统面板仍是工作台自己的界面。线性预览中的变量以当前脚本推算，实际分支用 F5 核对。

## 游戏信息

打开工程后，点击「开始 → 游戏信息」、左侧工程名或按 Ctrl+I。点击、拖入或粘贴封面，填写标题和署名。可选择 PNG、JPG、WebP 和 BMP，最长边缩至 256 像素，保留比例与透明度。选择「应用」仅更新编辑器；「保存全部」会连同其他改动一起写入磁盘。Ctrl+Z 可撤销，Ctrl+Y 可重做。原文件备份在工程下的 .pymo-history 中。

封面对应工程根目录的 icon.png；游戏列表读取 gameconfig.txt 的 gametitle，标题与可选署名之间使用字面量 \n 分隔。旧项目的独立 gameauthor 字段也会读取。使用中文逗号，避免半角逗号分隔字段。章节名由脚本 #title 控制，启动画面由游戏脚本决定。要更改已发布的游戏，请打开原工程并重新发布到新目录。

F5 试玩后点击「设置」可查看封面、标题与署名。发布使用编辑器当前内容，支持工程副本、ZIP、PAK、Windows 和「PyMO 1.2 安卓工程」。安卓导出会补齐 LOGO1、LOGO2 启动图，打包安卓端按 PAK 查找的背景、立绘、音效和语音，并保留 BGM 与 system 图片的散文件路径；导出后把整个目录复制到 PyMO 安卓版的游戏目录。Windows 版会在 EXE 图标中显示封面，文件属性的产品名称和文件说明为标题，公司和版权字段为署名。预览和导出不会写回原图。

更新安装时如原程序仍在运行，请先保存工程，关闭 PyMO Studio，再点击「重试」。点击「取消」可退出本次升级。安装器只检测所选安装路径，不会强制结束进程。

## 转译与导入

ONScripter、KRKR / KAG、Ren’Py 脚本转译和自动导入均为实验性功能，正在开发中，不保证稳定性。请保留原文件，核对导入报告。默认启用混合转译。支持 ONS 子程序和分支素材、KAG 跨文件宏、Ren’Py 动态跳转与插值。选择「混合转译 + Ren’Py 实机记录」可导出可选记录器，补充原引擎试玩时观察到的素材。详见 [混合转译说明](混合转译说明.md)。

ONS：通过「转译 → 自动导入」直接选择普通游戏 ZIP 或游戏目录。针对《Narcissu 2》这类章节表结构的 PONScripter 文本剧本，按所选语言生成连续章节和分页选章。简体中文优先；英文、日文和繁体中文可在“多语言场景 / 章节”中选择。原版图片菜单、解锁条件、CG/音乐鉴赏和自定义存读档不移植，部分文字样式、滤镜和转场会简化，缺失素材列入报告。详见 [ONS 导入说明](ONS导入说明.md)。使用 `node qa-pons.cjs <工程目录> [--en] [--packaged]` 验证各路线和媒体引用；加 --packaged 可验证打包版 F5。

Ren’Py：通过「转译 → 自动导入」选择项目根目录、game、.rpy 或标准 RPA；「转译 → Ren’Py」可对照编辑单个剧本。详见 [Ren’Py 导入说明](RenPy导入说明.md)。新增 node qa-renpy.cjs [--packaged]，验证示例、导入、图片、F5、分支与跨文件返回。

中文视觉小说工作台。工作区包含工程树、脚本与分镜、场景预览、属性编辑、剧情地图和发布工具。原版 PyMO 1.2 的 MIT 许可在 studio/PYMO-LICENSE.txt，依赖许可在 studio/NOTICES.txt 与发行目录中。

## 使用与恢复

安装版双击 Setup EXE，便携版先完整解压，再运行 PyMO Studio.exe。二者默认共用 Windows 当前用户的工作台配置。首次运行会打开可编辑的入门教程。打开旧工程时选择含 gameconfig.txt 的文件夹。Ctrl+S 保存全部，F7 检查，F5 试玩，Ctrl+Shift+S 另存可编辑副本。

- 同一配置只开一个窗口。不同进程同时编辑同一工程时，持有 .pymo-studio.lock 的进程可写，其余显示只读。对方关闭后重新加载可重新获取写入权。旧版编辑器和外部程序不会遵循新锁；保存时仍核对已改文件的磁盘内容。
- 未保存的脚本和工程设置在编辑时写入 userData/autosave，失焦及每 30 秒补写。重启选「恢复」后检查再保存；若检测到冲突，请从「发布 → 可编辑工程」另存副本。选择「放弃快照」或明确不保存并离开会丢弃相应草稿。应用日志在 userData/logs/app.log。正式版 userData 默认位于 %APPDATA%\PyMO Studio。
- 转译 → 自动导入：资源包解包中断会保留目标目录下的 .pymo-… 暂存和 userData/imports 中的任务。重启只有一个任务且无待保存稿时自动继续；多任务可选。若手动选择「取消并清除断点」，将清理该任务。更改来源包会使其原断点失效。断点针对解包，后续转译与 FFmpeg 转换会重新执行。
- 在「开始 → 操作历史」可筛选结构操作、文本编辑和素材操作。Ctrl+Z 撤销，Ctrl+Y 或 Ctrl+Shift+Z 重做，按全局顺序保留最近 250 步。脚本、分镜和工程设置的改动需保存；导入、移除和改名素材即时生效。保存不会清空操作历史；切换或重载工程会清空。
- 拖选文字后右击可复制。右击脚本、标签页、分镜、素材、问题或输出，按对象选择操作；也可用菜单键或 Shift+F10 打开菜单，Esc 关闭。
- Ctrl+Shift+F 或右击素材选择「交叉引用与管理」。可按素材、标签或说话人筛选，双击或 Enter 跳转。被引用的素材请先修改并保存剧本；PAK 条目请先另存为散文件工程。
- 工程标记 .pymo-studio.json 的 formatVersion 为 2；无标记、1 或 1.0 的工程在内存中升级，首次保存后落盘。原生 PAK 发布仍保留默认四类；可读取 video/video.pak，默认扩展名 .mp4，可在 gameconfig.txt 指定 videoformat。

## 源码与测试

游戏信息相关检查：node qa-installer.cjs 进行程序占用、只读和重试测试；打包后执行 node qa-game-exe.cjs 检查图标和文件属性；使用 Electron 运行 qa-game-info.cjs --packaged 检查编辑器及 Windows 游戏导出。

工作台自身按根目录 LICENSE 的 MIT 条款发布。上游与第三方组件分别保留自己的许可。GitHub Actions 配置在 .github/workflows/ci.yml。npm run format 和 npm run format:check 用于格式化及校验渲染层。

新增验证脚本：node qa-recovery.cjs（加 --packaged 可测试构建的 app.asar）、node qa-history.cjs、node qa-pipe.cjs、node qa-resume.cjs（合成 22,203 项，创建数万个临时文件）、.\node_modules\.bin\electron.cmd qa-references.cjs、.\node_modules\.bin\electron.cmd qa-pak-video.cjs。均使用隔离测试目录。

渲染器分为 renderer.js（窗口、共享状态及命令）、renderer-workspace.js（工程树、分镜和检查）、renderer-authoring.js（剧本、配置及插入工具）、renderer-assets.js（素材与发布）。

## 在 Windows 构建

安装版和便携版都包含独立的 PyMO Studio Help.exe。它通过 Windows HTML 帮助查看器打开手册，使用 /web 参数可打开自带的网页版。手册可单独复制到其他电脑。安装程序可选添加开始菜单快捷方式。

源码已含编译好的 studio/help 文件。更新手册时修改 manual 下的 Markdown，设置 PYMO_HHC 指向 Microsoft HTML Help Workshop 的 hhc.exe，再执行 npm run help。仅生成网页版可用 npm run help -- --html-only。Windows 打包脚本使用系统 .NET Framework 4 的 64 位 csc.exe 编译独立手册、Agent 及 WPF 安装和卸载程序。安装器的布局在 tools/Setup.xaml，交互代码在 tools/Setup.cs，安装事务在 tools/InstallEngine.cs。运行 node qa-installer.cjs 验证安装保护。

1. 解压到可写目录。使用 Node.js 22.16 或更高版本和 npm，在 package.json 所在目录执行 npm ci。
2. 保留 vendor-cpymo、vendor-yukimi 目录及对应的许可和源码。准备 Windows x64 的 Gyan 静态 FFmpeg 完整版。将 bin 目录加入 PATH，或把 PYMO_FFMPEG 指向 ffmpeg.exe 的绝对路径。保留 bin 上级目录中的 LICENSE 和 README.txt。运行 ffmpeg -version 确认测试可调用。
3. npm start 启动开发版。npm test 运行单元测试；node build.cjs --smoke 在独立目录验证安装和卸载。
4. npm run build 重建图标、编辑器、示例和 EXE；生成的中文安装程序与便携目录位于项目目录的同级 outputs 文件夹。可将整个 PyMO Studio 文件夹压缩为便携 ZIP。

## 手工验证入口

- electron qa-window.cjs 和 electron preview-qa.cjs 检查主题切换、全屏按钮、快进与素材预览。electron 命令可用 .\node_modules\.bin\electron.cmd 代替。
- 构建后执行 node qa-fixtures.cjs，再运行 electron qa-import.cjs，用自生成测试数据检查 ONS、KAG 导入和试玩，结果在 qa-log.txt。
- qa-project.cjs 用于大型本地样本，需自行指定包含至少 100 章及七类素材的目录或 XP3 路径；--open 可直接打开已导入工程，--packaged 测试打包的 app.asar。源码包不含外部测试游戏。

## 主要模块

studio/main.js 和 preload.js 处理桌面窗口及文件访问；import-worker.js 隔离导入任务。archives.js、discovery.js、scenarios.js、scn.js、stands.js、psb.js 和 convert.js 处理资源、剧本、图层与转译。media.js 调用 FFmpeg 或内置解码器。engine.js 和 stage.js 负责脚本检查与试玩，preview.js 和 preview-media.js 负责素材预览。publish.js 负责发布。
