# CPyMO 语法参考 · YukimiScript

## 场景与对白：从 start.ykm 开始

新建「CPyMO · YukimiScript」入门示例，把 src/start.ykm 替换为下面的内容。它使用示例自带的 canvas 和 guide。若使用空白工程，请把背景改为 logo2，并去掉立绘指令。按 F5，选「追上去」和「留在原地」分别检查两次。

```
- scene "start"
@__define_character a "向导"
@bg "canvas" BG_NOFADE 0
@chara 1 "guide" 50 0 300
雪刚停，路上多了一串脚印。
a:要跟我一起去看看吗？
@sel "追上去"
@sel "留在原地"
@sel_do
@if_sel 0
  a:跟紧我。
@else
  我在路边等他回来。
@endif
```

- 每个 .ykm 应有和文件同名的场景。入口由 gameconfig.txt 中的 startscript 决定，不含后缀。场景写成 - scene "名字"。
- 指令以 @ 开头，参数用空格隔开，字符串用半角双引号。# 开始注释；把旧版 #say 直接贴进 .ykm 会变成注释。
- 旁白直接写一行。角色在场景开头用 @__define_character 声明，之后用符号加半角冒号发言。跨场景共享角色时，把声明放在同一文件开头的 - scene "$init" 中。
- 文本本身带有 # 或方括号等特殊符号时，可使用下面的显式文本写法，避免误当成注释或指令。引号和反斜杠在字符串内要转义。

```
@__text_begin
@__text_type "请在 #sel 下写选项。"
@__text_end false
```

## 跳转、变量与选项

@sel 每项一行，@sel_do 显示这些选项，FSEL 从 0 开始。@if_sel 0 相当于 @if FSEL eq 0。用 @elif、@else 处理其他情况，最后写 @endif。比较符 eq、ne、lt、le、gt、ge 依次为等于、不等于、小于、小于等于、大于、大于等于。

```
@set F1 0
@add F1 2
@sub F1 1
@if_goto F1 ge 1 "bridge"
@goto "home"
- scene "bridge"
前面是桥。
@goto "home"
- scene "home"
到家了。
```

@goto 和 @if_goto 使用同一文件中的场景名。用 @change "ending" 转到 ending.ykm；若想回到调用位置，使用 @call "side"，在 side.ykm 中用 @ret 返回。@rand F1 1 6 将 1 至 6 范围内的随机整数写入 F1。以 S 开头的是全局变量。

## 背景、立绘、坐标与颜色

```
@bg "canvas" BG_ALPHA 350
@chara_y cm5 1 "guide" 50 0 0 300
@chara_pos 1 65 0 cm5
@wait 500
@chara_cls a 300
@fade_out 0x000000 500
@fade_in 500
```

@bg 的参数依次是文件名、转场和毫秒数。BG_NOFADE 直接切换，BG_ALPHA 淡入，BG_FADE 淡出再切换。更换背景会清除立绘。文件名不写目录或扩展名。

@chara 的参数为编号、图片名、横向百分比、图层和时长。@chara_y 在最前面加锚点、横坐标后加纵坐标。cm0 至 cm6 依次为左上、顶中、右上、中心、左下、底中、右下。@chara_cls a 清除全部角色，指定编号则清除一人。颜色可写 black、white、red、green、blue 或 0xRRGGBB。

## 音乐、语音、视频与等待

```
@bgm "theme" true
@se "bell" false
@wait_se
@vo "line001"
门铃响了。
@bgm_stop
@movie "opening"
@waitkey
```

把示例中的文件名替换为工程的素材名。@bgm 对应 bgm 文件夹，@se 对应 se，@vo 对应 voice，@movie 对应 video。true 循环播放，false 只播放一次。@se_stop 停止音效，@wait_se 等音效结束。@wait 500 等半秒，@waitkey 等一次输入。

## 如何查错与核对编译结果

旧版 #label 改用场景，#goto 改为 @goto，#change 改为 @change。F1 能搜索常用指令和参数示例。编译器报告未知指令时，先核对大小写、参数类型、字符串引号以及 @if 是否缺少 @endif。工作台使用内置 libpymo.ykm；额外的宏库或自定义构建步骤需要另行处理。

实时预览中，一条源指令可能展开为多条 PyMO 指令。F7 可查看只读编译结果。需要正式输出时用「转译 → 编译 YukimiScript」，需要验证原生效果时用「发布 → CPyMO 试玩」。
