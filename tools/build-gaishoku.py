"""外食の公式の栄養情報を、1つの JSON にまとめる。

    pip install pdfplumber
    python3 tools/build-gaishoku.py <Cmd の場所>/Data/shokuji-gaishoku.json

各店のサイトの内容は、複製して配ることが断られている。できたファイルは非公開の Cmd にだけ置き、
この公開リポジトリには入れない。数字は1食（1個）分。
"""
import datetime as dt
import html
import io
import json
import re
import subprocess
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin

import pdfplumber

MATSUYA = "https://www.matsuyafoods.co.jp/matsuya/safety/allergen.html"
SHOPS = [
    ("マクドナルド", "https://www.mcdonalds.co.jp/quality/allergy_Nutrition/nutrient/"),
    ("モスバーガー", "https://www.mos.jp/menu/pdf/nutrition.pdf"),
    ("すき家", "https://images.zensho.co.jp/materials/sukiya/allergen/nutrition.pdf"),
    ("吉野家", "https://www.yoshinoya.com/pdf/allergy/"),
    ("松屋", MATSUYA),
]


def get(url):
    return subprocess.run(["curl", "-sSfL", "-m", "60", url], check=True, capture_output=True).stdout


def clean(s):
    s = unicodedata.normalize("NFKC", html.unescape(s or "")).replace("®", "").replace("(", "（").replace(")", "）").replace("~", "〜")
    return re.sub(r"\s+", " ", s).strip()


def number(s):
    s = re.sub(r"[\s,]", "", unicodedata.normalize("NFKC", s or ""))
    return float(s) if re.fullmatch(r"\d+(\.\d+)?", s) else None


def mcdonalds(raw):
    for kind, tr in re.findall(r"<tr[^>]*data-kind='([^']*)'(.*?)</tr>", raw.decode(), re.S):
        td = [clean(re.sub(r"<[^>]+>", " ", x)) for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        # 商品名, エネルギー, たんぱく質, 脂質, 飽和脂肪酸, 炭水化物, 糖質など
        yield td[0], [td[1], td[2], td[3], td[5]], "マックカフェ" if kind == "バリスタ" else kind


def cell(c):
    """「※」で始まる行からあとは、注意書き"""
    return clean(re.split(r"(?:^|\n)\s*※", c or "")[0].replace("\n", ""))


def pdf(raw, name_col, sized=False):
    """表の「kcal」の列から4つ（熱量・たんぱく質・脂質・炭水化物）を読む。
    None は、上のセルと結合されているという意味なので、上の値を引きつぐ。sized は、kcal の左が大きさの列"""
    section = ""
    with pdfplumber.open(io.BytesIO(raw)) as doc:
        for page in doc.pages:
            for rows in page.extract_tables():
                head = "".join(c or "" for r in rows[:5] for c in r)
                if not re.search("メニュー|商品名", head):
                    continue  # 英語・中国語・韓国語のページ
                k = next((i for r in rows[:5] for i, c in enumerate(r) if re.search(r"kca[lｌ]", c or "", re.I)), None)
                if k is None:
                    continue
                name = part = size = ""
                for r in rows:
                    values = r[k:k + 4]
                    if r[0] and r[0].startswith("【"):
                        section = clean(re.sub(r"】.*|【|専用メニュー", "", r[0], flags=re.S))
                    if r[name_col] is not None:
                        name, part = cell(r[name_col]), ""
                    if sized:
                        # 商品名が「まとめ・中身」の2つに分かれる所（吉野家の朝食・から揚げ）
                        if k - 1 > name_col + 1 and r[name_col + 1] is not None:
                            part = cell(r[name_col + 1])
                        if r[k - 1] is not None:
                            size = cell(r[k - 1])
                    if number(values[0]) is None:
                        continue
                    full = part if part and name in ("丼", "定食", "単品") else f"{name} {part}".strip()
                    yield (f"{full}（{size}）" if size else full), values, section


def read(shop):
    name, url = shop
    raw = get(url)
    if name == "マクドナルド":
        rows = mcdonalds(raw)
    elif name == "モスバーガー":
        rows = pdf(raw, 0)
    elif name == "すき家":
        rows = pdf(raw, 1, True)
    elif name == "吉野家":
        rows = pdf(raw, 2, True)
    else:
        links = re.findall(r'href="([^"]*_nutritional_matsuya\.pdf)"', raw.decode())
        rows = pdf(get(urljoin(url, links[0])), 1)
    out, seen = [], {}
    for item, values, section in rows:
        v = [number(x) for x in values]
        if not item or None in v:
            print(f"  読めない行：{name} {item} {values}")
            continue
        if item in seen and seen[item] != v and section and f"{item}（{section}）" not in seen:
            item = f"{item}（{section}）"
        if item in seen:
            if seen[item] != v:
                print(f"  同じ名前で数字が違う（先のものを使う）：{name} {item} {seen[item]} {v}")
            continue
        seen[item] = v
        off = abs(v[0] - (4 * v[1] + 9 * v[2] + 4 * v[3]))
        if off > max(40, v[0] * 0.15):
            print(f"  計算と合わない：{name} {item} {v}")
        out.append([name, item, *(int(x) if x == int(x) else x for x in v)])
    if len(out) < 50:
        raise SystemExit(f"{name} が {len(out)} 件しか読めません。ページの形が変わったかもしれません")
    return out


if __name__ == "__main__":
    with ThreadPoolExecutor(5) as pool:
        got = list(pool.map(read, SHOPS))
    doc = {"version": 1, "date": dt.date.today().isoformat(), "sources": dict(SHOPS), "foods": [f for g in got for f in g]}
    with open(sys.argv[1], "w", encoding="utf-8") as f:
        head = json.dumps({k: v for k, v in doc.items() if k != "foods"}, ensure_ascii=False)[:-1]
        f.write(head + ', "foods": [\n' + ",\n".join(json.dumps(x, ensure_ascii=False) for x in doc["foods"]) + "\n]}\n")
    print(" / ".join(f"{s[0]} {len(g)}件" for s, g in zip(SHOPS, got)))
