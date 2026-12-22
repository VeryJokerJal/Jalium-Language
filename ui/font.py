"""Optional offline atlas rebuild. Use Source Han Sans SC Medium and Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import struct, sys

# Slot 0 is opaque white. Slot 1 is the replacement glyph.
chars = '□' + ''.join(map(chr,range(32,127)))
for c in '光景晨暮色海湾山月湖岛夜天空日落朝阳星河大地你好世界绘制文字矩形窗口启动点击关闭大小缩放显示按钮切换选择确认取消返回完成测试语言系统基础界面渲染苹果设备平台自研软件主题中文亮暗浅深编辑器文件打开保存新建复制粘贴撤销重做帮助关于，。！？：·—（）':
    if c not in chars:
        chars += c
assert len(chars) <= 255
font=ImageFont.truetype(sys.argv[1],26)
atlas=Image.new('L',(512,512))
draw=ImageDraw.Draw(atlas)
draw.rectangle((0,0,3,3),fill=255)
metrics=bytearray(256*8)
for slot,c in enumerate(chars,1):
    x,y=(slot%16)*32,(slot//16)*32
    draw.text((x+3,y+25),c,fill=255,font=font,anchor='ls')
    struct.pack_into('<II',metrics,8*slot,ord(c),round(font.getlength(c)*64))
Path(__file__).with_name('resources').joinpath('atlas.bin').write_bytes(metrics+atlas.tobytes())
