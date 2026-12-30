# 与 AI Agent 协作

## 连接 AI Agent

1. 打开自己的游戏工程，保存编辑内容，选择「帮助 → AI Agent」。内置教程要先另存为可编辑的工程。
2. 第一次用默认只读配置。Codex、Claude Code、WorkBuddy 有专用接入，其余客户端选择「通用 / CLI」。MCP 在 Windows 本机通过标准输入和输出通信。
3. 「导出接入文件」把配置、说明和技能放在工作台的用户数据目录，不在工程里创建配置。也可以单独复制配置、程序路径、参数或 PowerShell 检查命令。
4. 在客户端将 MCP 服务绑定到同一个工程。调用 pymo_inspect 核对 root，再用 pymo_check 检查、pymo_simulate_branch 模拟选项。

- **Codex**：将面板中的 TOML 片段合并到用户配置，然后重新连接。
- **Claude Code**：复制本地注册命令，在 PowerShell 运行；用 /mcp 检查服务是否已连接。
- **WorkBuddy**：在本地任务中使用自定义 MCP 连接器。可复制 JSON，或分别填入程序路径和参数，每行一个参数。需要技能时，面板可定位 pymo-studio-skill.zip。
- **通用 / CLI**：使用标准 MCP stdio；也可直接在 PowerShell 运行 pymo-agent.exe。移动工程或便携版后，须更新客户端中的路径。

## CPyMO 与 YukimiScript

接入方式和命令名称相同。先用 pymo_inspect 确认 projectType：pymo 对应 script/*.txt，cpymo 对应 src/*.ykm。Agent 读取磁盘上已保存的内容；编辑器里的新改动要先保存。

- pymo_reference 在 CPyMO 工程中读取内置 libpymo.ykm 的宏签名。用 command 指定 @bg、@sel、scene 或 say。每个 .ykm 应有同名场景，旁白直接成行，# 开头的行是注释。
- pymo_search_script 可按 command（如 @bg、scene、say）、label（场景名）或 speaker 检索源文件。即使有编译错误，仍可按宏和场景定位文本。自定义宏展开的对白和跳转请通过模拟核实。
- 检查、试改、提交、回退、模拟与导出都用内置 ykmc 在临时目录编译，混合工程中的 script/*.txt 参与检查，但 Agent 只改 src/*.ykm。不会执行工程自带的 .pipe。编译失败时看 YUKIMI_COMPILE 问题，修好后再检查。诊断和模拟中的 path、line 指向源位置；出现 compiledLine 时，它是生成剧本的行号。宏展开位置按调用推断。
- 导出到 dist 的是可运行剧本及素材，不包含 .ykm 源码。原工程中的 script 和 build 不会被覆盖。新建 CPyMO 时使用 projectType=cpymo，模板选 blank 或 sample。

以下命令在当前目录新建一个示例工程，查询宏并模拟开场。请先把 $agent 设为 pymo-agent.exe 的完整路径。

~~~powershell
$game = Join-Path (Get-Location).Path '初雪示例'
& $agent create --project $game --project-type cpymo --template sample
& $agent reference --project $game --command '@bg'
& $agent search-script --project $game --command '@change'
& $agent check --project $game
& $agent simulate --project $game
~~~

## 把工程交给 Agent 修改

1. 勾选「允许修改和导出」，更新客户端配置并重新连接。点击「保存并交给 Agent」释放工作台写锁。
2. 让 Agent 读取目标脚本的 hash，说明修改原因，用 validate 试改。结果包含修改的文件、行段、统一 diff 和检查统计。确认内容后，用同一份参数、reviewId 和 dryRun=false 提交。
3. 候选工程只要还有一条引擎错误就会拒写。修改期间脚本、设置或素材清单变动，需要重新试改。提交成功后，可在「文件 → 历史版本」看原脚本，或用 pymo_diff 查审阅包。
4. 要撤销脚本改动，请用 pymo_revert 先试回退，再提交返回的 reviewId。回退同样通过引擎检查并另存审阅记录。完成后可在工作台重新载入工程。

PROJECT_LOCKED 表示工作台或其他进程仍持有写锁。HASH_CONFLICT 或 REVIEW_CONFLICT 表示需要重新读取并试改。VALIDATION_ERROR 会附上被拒绝的差异与问题。去掉 MCP 参数中的 --write 并重新连接，可恢复只读。

## 从 PowerShell 检查和模拟

以下示例用默认安装的位置。便携版请用软件目录里的 pymo-agent.exe。保持整个应用目录完整。JSON 输出为 UTF-8；使用旧版 PowerShell 时可先设置控制台编码。

```
$agent = Join-Path $env:LOCALAPPDATA 'Programs\PyMO Studio\pymo-agent.exe'
$game = (Get-Location).Path
& $agent check --json --project $game
& $agent simulate --project $game --choices 0
& $agent simulate --project $game --choices 1
& $agent help
```

CLI 退出码 0 表示操作成功，1 表示参数或操作失败，2 表示检查或指定路线有错误，或候选写入未通过检查。选项序号从 0 开始。模拟只检查已执行的路线；未到结局时，请核对 status 是遇到未选择的菜单还是已达步数上限。

## 工具与参数

CLI 用以下操作名；MCP 加 pymo_ 前缀，preview 保留用于旧客户端。每个 MCP 服务只绑定启动时指定的工程，默认只读；启动时加 --write 才会开放 write、revert、create、export。

| 操作 | 用法 |
| --- | --- |
| inspect / read | 确认工程和脚本；read 用 script 指定不含 .txt 或 .ykm 的名称，按 nextStart 翻页，并获取 hash。 |
| check | 检查整个工程，返回 valid、errors、warnings、issues。问题含工程相对路径 path、行号 line、错误码 code。诊断列表截断时，错误总数仍完整。 |
| resolve_asset | 传 folder（如 bg）和 name（如 station）；返回匹配的文件名、可用的 scriptName，或相近建议。可识别的图片附尺寸。 |
| simulate_branch / simulate | 传 choices（如 0,1）、steps 或 seed，查看所选路线的标签、菜单和问题。选项从 0 开始。 |
| search_script | 按 script、label、command 或 speaker 搜索；可组合筛选，按 nextOffset 翻页。 |
| validate / write | 提供 script、hash、reason，以及唯一的 find 和 replace，或完整 text。新脚本用 hash=new。 |
| diff | 不传 version 列出历史；传 version 读审阅包。工作台快照还需传 script。已应用记录保存在 .pymo-history。 |
| revert | 传 script、当前 hash、历史 version 和 reason，恢复到该版本变更前。实际提交需 dryRun=false 和试改返回的 reviewId。 |
| create / export | 用模板新建工程，或导出到 dist；支持 zip、folder、pak、android、win。 |
| assets / reference | 浏览素材列表和当前工程的指令语法。未绑定工程时用 reference --project-type cpymo 查询 YukimiScript。 |

## 审阅后保存一处对白

将下面的参数保存为 UTF-8 的 edit.json，并替换 hash。find 必须只匹配一次。先查看 diff 中的 reason、files、hunks、patch 和 check。只有确认改动后才提交同一份参数。CLI 的 --input - 也可读标准输入中的 UTF-8 JSON。

~~~json
{"script":"start","hash":"替换为读取到的完整 hash","find":"故事从这里开始。","replace":"窗外刚刚泛起鱼肚白。","reason":"让开场明确发生在清晨"}
~~~

~~~powershell
$trial = & $agent validate --project $game --input edit.json | ConvertFrom-Json
$trial.diff | ConvertTo-Json -Depth 10
# 在审阅并确认后运行下面一行：
& $agent write --project $game --input edit.json --dry-run false --review-id $trial.diff.reviewId
& $agent diff --project $game --script start
~~~

