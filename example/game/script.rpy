define config.name = _("导入练习")
define r = Character("向导", color="#78e5f2")
image bg canvas = "images/canvas.png"
image guide = "images/guide.png"
default opened = False

label start:
    scene bg canvas with dissolve
    show guide at center
    r "欢迎！要看看另一个脚本中的对白吗？"
    menu:
        "查看对白":
            $ opened = True
            call dialogue
        "跳过对白":
            r "我们直接回到主线。"
    if opened:
        "已从另一个脚本返回。"
    else:
        "这条路线没有调用其他脚本。"
    jump finish
