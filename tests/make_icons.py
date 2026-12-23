# Draws the app icon (own artwork, not Cloudflare's logo) at the sizes fnOS needs.
import os
from PIL import Image, ImageDraw, ImageFont
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cfdns")
S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
grad = Image.new("RGBA", (S, S))
g = ImageDraw.Draw(grad)
for y in range(S):
    t = y / S
    g.line([(0, y), (S, y)], fill=(int(70 - 38 * t), int(126 - 52 * t), int(240 - 52 * t), 255))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), 220, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
w = (255, 255, 255, 255)
d.ellipse((330, 230, 690, 590), fill=w)
d.ellipse((180, 400, 460, 680), fill=w)
d.ellipse((590, 370, 850, 680), fill=w)
d.rounded_rectangle((200, 480, 840, 680), 100, fill=w)
font = ImageFont.truetype("arialbd.ttf", 190)
d.text((515, 550), "DNS", font=font, fill=(36, 86, 199, 255), anchor="mm")
d.rounded_rectangle((300, 770, 724, 810), 20, fill=(255, 255, 255, 200))
for size, paths in {64: ["ICON.PNG", "app/ui/images/icon_64.png"], 256: ["ICON_256.PNG", "app/ui/images/icon_256.png"]}.items():
    out = img.resize((size, size), Image.LANCZOS)
    for p in paths:
        out.save(os.path.join(root, p), "PNG")
