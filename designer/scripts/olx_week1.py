# OLXIK week 1: covers + "what you get" cards for MK1, FC 27, co-op, Call of Duty, PS Plus Deluxe, each in ru and uz. 1200x900.
# Art: covers from the owner's channel @psshopgo (posts 766, 1117, 1103, 332).
import sys; sys.path.insert(0, "scripts")
from psfx import *
W, H = 1200, 900; OUT = "output/olx/week1/"; GOLD, TXT, CARD = (255, 205, 120), (242, 239, 255), (22, 18, 52)
C = "assets/covers/"

def save(bg, n): grain(bg, 3, seed=2).convert("RGB").save(OUT + n + ".jpg", quality=92, optimize=True, progressive=True)
def mark(bg):
    bg.alpha_composite(logo(96), (44, 34)); spaced(ImageDraw.Draw(bg), (W - 40, H - 44), "PS SHOP", font("unbounded", 22, "Bold"), TXT, 5, "r")
def blurred(path, dark=.62):
    a = Image.open(path).convert("RGB"); k = W / a.width; a = a.resize((W, int(a.height * k)), Image.LANCZOS).crop((0, 100, W, 1000))
    bg = a.filter(ImageFilter.GaussianBlur(40)).convert("RGBA"); s = np.zeros((H, W, 4)); s[..., :3] = (12, 6, 34)
    s[..., 3] = np.clip(dark + .3 * (1 - np.linspace(0, 1, W) / .7), 0, .93)[None, :] * 255
    bg.alpha_composite(Image.fromarray(s.astype("uint8"))); return bg
def put(bg, path, w, cx, cy, edge, yaw=-14, roll=-3, depth=18):
    c = card3d(Image.open(path), w, Cam(cx, cy, yaw=yaw, pitch=5, roll=roll, focal=1900), (W, H), depth=depth, rad=28, edge=edge)
    shadow(bg, c, (0, 0), (-22, 36), 38, .9); glow(bg, c, (0, 0), 50, 1, edge[1]); bg.alpha_composite(c)
def fit(d, t, mx, size):
    while d.textlength(t, font=font("unbounded", size, "Black")) > mx: size -= 2
    return size
def cover(name, bgart, cards, edge, big, small, mx=540, dark=.62):
    bg = blurred(bgart, dark)
    for a in cards: put(bg, a[0], *a[1:4], edge, *a[4:])
    mark(bg); d = ImageDraw.Draw(bg); sizes = [fit(d, t, mx, s) for t, s, _ in big]
    y = 150 + max(0, (440 - sum(s * 1.16 for s in sizes)) / 2)
    for (t, _, col), s in zip(big, sizes):
        d.text((50, y), t, font=font("unbounded", s, "Black"), fill=col); y += s * 1.16
    d.text((52, 660), small[0], font=font("unbounded", 54, "Bold"), fill=TXT); d.text((52, 735), small[1], font=font("unbounded", 54, "Bold"), fill=GOLD)
    save(bg, name)
def info(name, art, head, rows):
    bg = blurred(art, .7); mark(bg); d = ImageDraw.Draw(bg)
    d.text((170, 82), head, font=font("unbounded", fit(d, head, 960, 50), "Bold"), fill=TXT, anchor="lm")
    for i, (a, b) in enumerate(rows):
        y = 170 + i * 168; l = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(l).rounded_rectangle((50, y, W - 50, y + 148), 28, fill=CARD + (225,), outline=(130, 100, 240), width=2); bg.alpha_composite(l)
        d = ImageDraw.Draw(bg); d.ellipse((82, y + 38, 154, y + 110), fill=GOLD); d.line([(101, y + 75), (114, y + 89), (137, y + 60)], fill=(30, 18, 60), width=9, joint="curve")
        d.text((186, y + 52), a, font=font("unbounded", 40, "Bold"), fill=GOLD, anchor="lm"); d.text((186, y + 104), b, font=font("manrope", 33, "SemiBold"), fill=TXT, anchor="lm")
    save(bg, name)

RU, UZ = ("Навсегда", "гарантия 5 лет"), ("Umrbod", "5 yil kafolat")
IRU = [("Навсегда", "Без ежемесячных платежей"), ("Гарантия 5 лет", "Восстановим, заменим или вернём деньги"), ("Удалённо", "Консоль никуда везти не нужно"), ("Поддержка 24/7", "И после покупки тоже")]
IUZ = [("Umrbod", "Oylik to‘lovlarsiz"), ("5 yil kafolat", "Tiklaymiz, almashtiramiz yoki pulni qaytaramiz"), ("Masofadan", "Konsolni olib borish shart emas"), ("24/7 yordam", "Xariddan keyin ham")]
FIRE, GREEN, COD, BLUE = ((255, 190, 90), (255, 90, 40)), ((190, 220, 255), (110, 140, 255)), ((255, 225, 90), (255, 190, 30)), ((90, 170, 255), (255, 120, 30))
mk, fc, m4, b7 = C + "mortal-kombat-1.jpg", C + "ea-sports-fc-27.jpg", C + "cod-mw4.jpg", C + "cod-bo7.jpg"
for lg, SM, INF in (("ru", RU, IRU), ("uz", UZ, IUZ)):
    cover("mk1_cover_" + lg, mk, [(mk, 600, 905, 460)], FIRE, [("MORTAL", 130, TXT), ("KOMBAT", 130, TXT), ("1", 170, GOLD)], SM, 520, .72)
    info("mk1_info_" + lg, mk, "Mortal Kombat 1 · PS5", INF)
    cover("fc27_cover_" + lg, fc, [(fc, 620, 915, 460)], GREEN, [("FC", 200, TXT), ("27", 200, GOLD)], SM)
    info("fc27_info_" + lg, fc, "EA SPORTS FC 27 · PS5", INF)
    cover("cod_cover_" + lg, b7, [(b7, 470, 985, 350, -12, 4), (m4, 500, 850, 545, -12, -4)], COD, [("CALL OF", 130, TXT), ("DUTY", 200, GOLD)], SM, 500)
    cover("cod_mw4_" + lg, m4, [(m4, 620, 915, 460)], COD, [("MODERN", 120, TXT), ("WARFARE", 120, TXT), ("4", 180, GOLD)], SM, 520, .5)
    cover("cod_bo7_" + lg, b7, [(b7, 620, 915, 460)], BLUE, [("BLACK", 125, TXT), ("OPS", 125, TXT), ("7", 150, GOLD)], SM, 520)
    info("cod_info_" + lg, b7, "Call of Duty", INF)

    d3 = "../data/covers-official/"
    cover("duo_cover_" + lg, d3 + "it-takes-two.jpg", [(d3 + "a-way-out.jpg", 330, 1030, 360, -12, 6), (d3 + "split-fiction.jpg", 350, 930, 450, -12, 1), (d3 + "it-takes-two.jpg", 370, 800, 520, -12, -4)], FIRE, [("ИГРЫ", 130, TXT), ("НА ДВОИХ", 130, GOLD)] if lg == "ru" else [("IKKI", 130, TXT), ("KISHILIK", 130, TXT), ("O‘YINLAR", 130, GOLD)], SM, 470)
    info("duo_info_" + lg, d3 + "it-takes-two.jpg", "Игры на двоих" if lg == "ru" else "Ikki kishilik o‘yinlar", INF)
    # PS Plus Deluxe
    def neon(): return neon_bg((W, H), blobs=[((500, -100, 1400, 700), (110, 75, 10), 230), ((-300, 400, 600, 1100), (90, 35, 180), 230)], base=(7, 6, 26))
    bg = neon(); s = 420 * SS; m = Image.new("L", (s, s), 0); d = ImageDraw.Draw(m); t = s * .34
    d.rounded_rectangle(((s - t) / 2, 0, (s + t) / 2, s - 1), s * .08, fill=255); d.rounded_rectangle((0, (s - t) / 2, s - 1, (s + t) / 2), s * .08, fill=255)
    face = grad(Image.new("RGBA", (s, s), (255, 255, 255, 255)), (255, 236, 150), (214, 140, 20), axis=0); face.putalpha(m)
    p = box3d(face, m, Cam(930, 440, yaw=-22, pitch=10, roll=12, focal=1700), (W, H), 60, 420, 420, side=((120, 70, 5), (225, 150, 30)), rim=(255, 245, 200))
    shadow(bg, p, (0, 0), (-20, 40), 36, .9); glow(bg, p, (0, 0), 70, 1, (255, 170, 30)); bg.alpha_composite(p); mark(bg); d = ImageDraw.Draw(bg)
    d.text((50, 225), "PS Plus", font=font("unbounded", 92, "Black"), fill=TXT); d.text((50, 345), "Deluxe", font=font("unbounded", 124, "Black"), fill=GOLD)
    d.text((52, 660), ("от 389 000 сум" if lg == "ru" else "389 000 so‘mdan"), font=font("unbounded", 54, "Bold"), fill=TXT); d.text((52, 735), ("каталог игр" if lg == "ru" else "o‘yinlar katalogi"), font=font("unbounded", 54, "Bold"), fill=GOLD); save(bg, "deluxe_cover_" + lg)
    bg = neon(); mark(bg); d = ImageDraw.Draw(bg); d.text((170, 82), "PS Plus Deluxe", font=font("unbounded", 50, "Bold"), fill=TXT, anchor="lm")
    for i, (a, b, hot) in enumerate([(("1 месяц" if lg == "ru" else "1 oy"), ("389 000 сум" if lg == "ru" else "389 000 so‘m"), 0), (("3 месяца" if lg == "ru" else "3 oy"), ("699 000 сум" if lg == "ru" else "699 000 so‘m"), 0), (("12 месяцев" if lg == "ru" else "12 oy"), ("1 268 000 сум" if lg == "ru" else "1 268 000 so‘m"), 1)]):
        y = 180 + i * 215; l = Image.new("RGBA", (W, H), (0, 0, 0, 0)); ImageDraw.Draw(l).rounded_rectangle((50, y, W - 50, y + 185), 30, fill=CARD + (235,), outline=GOLD if hot else (130, 100, 240), width=4 if hot else 2); bg.alpha_composite(l)
        d = ImageDraw.Draw(bg); d.text((95, y + 92), a, font=font("unbounded", 46, "Bold"), fill=GOLD if hot else TXT, anchor="lm"); d.text((W - 95, y + 92), b, font=font("unbounded", 52, "Bold"), fill=GOLD if hot else TXT, anchor="rm")
    save(bg, "deluxe_price_" + lg)
