"""Read zero-based pages from the reader's own converted EPUB, never extract to disk."""
import io
import json
import re
import sys
import zipfile
import numpy as np
from PIL import Image, ImageOps
from rapidocr import RapidOCR


def recognize(engine, image):
    w, h = image.size
    result = engine(image)
    lines = []
    for box, text, score in zip(result.boxes if result.boxes is not None else [],
                                result.txts or [], result.scores or []):
        xs, ys = zip(*box)
        x, y = max(0, int(min(xs))), max(0, int(min(ys)))
        r, b = min(w, int(max(xs))+1), min(h, int(max(ys))+1)
        if r <= x or b <= y or not text.strip():
            continue
        vertical = b-y > 1.65*(r-x)
        # 竖排的方块字仍是正的。把单列按字间白缝切开横拼，和原识别结果择优。
        if vertical and 2 <= (b-y)/(r-x) <= 32:
            alt = vertical_strip(image.crop((x, y, r, b)))
            if alt:
                trial = engine(alt, use_det=False, use_cls=False)
                if trial.txts and trial.scores[0] > score and len(trial.txts[0]) >= 2:
                    text, score = trial.txts[0], trial.scores[0]
        lines.append(dict(t=text, b=[round(v, 5) for v in (x/w, y/h, r/w, b/h)],
                          s=round(float(score), 3), vertical=vertical))
    return join_columns(lines)


def join_columns(lines):
    # 同一竖列有时被拆成一个字一框，按横向中心和行距合并。
    groups = []
    for line in sorted(lines, key=lambda item: item["b"][1]):
        l, t, r, b = line["b"]
        if re.fullmatch(r"[ぁ-ヿ一-鿿々ー。、！？]+", line["t"]) and (line["vertical"] or len(line["t"]) == 1):
            for g in reversed(groups):
                a, y, c, d = g["b"]
                if not g["vertical"] and len(g["t"]) != 1:
                    continue
                if not re.fullmatch(r"[ぁ-ヿ一-鿿々ー。、！？]+", g["t"]):
                    continue
                pitch = (d-y)/len(g["t"])
                if abs(a+c-l-r) < .5*min(r-l,c-a) and -.4*pitch <= t-d <= .45*pitch:
                    g.update(t=g["t"]+line["t"], b=[min(a,l),y,max(r,c),max(d,b)],
                             s=min(g["s"],line["s"]), vertical=True)
                    break
            else:
                groups.append(line)
        else:
            groups.append(line)
    return groups


def vertical_strip(crop):
    w, h = crop.size
    ink = np.asarray(crop.convert('L')) < 150
    if ink.mean() > .55:
        return None
    rows = np.flatnonzero(ink.any(axis=1))
    if not len(rows):
        return None
    runs = np.split(rows, np.where(np.diff(rows) > 1)[0]+1)
    if not 2 <= len(runs) <= 32 or any(not .42*w <= len(run) <= 1.6*w for run in runs):
        return None
    side = max(w, max(map(len, runs)))
    strip = Image.new('RGB', (side*len(runs), side), 'white')
    for i, run in enumerate(runs):
        strip.paste(crop.crop((0, int(run[0]), w, int(run[-1])+1)),
                    (side*i+(side-w)//2, (side-len(run))//2))
    return strip


def main():
    sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)
    with zipfile.ZipFile(sys.argv[1]) as archive:
        names = sorted((n for n in archive.namelist() if re.fullmatch(
            r'OEBPS/img/p\d+\.(?:png|jpg|jpeg|gif|webp)', n)), key=lambda n: int(n.split('/')[-1][1:].split('.')[0]))
        engine = RapidOCR()
        for line in sys.stdin:
            page = int(line)
            with Image.open(io.BytesIO(archive.read(names[page]))) as raw:
                if raw.width * raw.height > 48000000:
                    raise ValueError("Image too large")
                image = ImageOps.exif_transpose(raw).convert('RGB')
                image.thumbnail((2600, 3600))
                print(json.dumps(dict(page=page, lines=recognize(engine, image)), ensure_ascii=False))


if __name__ == '__main__':
    main()
