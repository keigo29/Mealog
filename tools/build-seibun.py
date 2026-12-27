"""文部科学省「日本食品標準成分表（八訂）増補2023年」の Excel（第2章・データ）から data/seibun.json を作る

使い方： python3 -I tools/build-seibun.py <第2章のデータ.xlsx> data/seibun.json
- 1食品は [食品番号, 名前, kcal, たんぱく質, 脂質, 炭水化物]。可食部 100g あたり
- 食品表示やふだんの計算とそろうように、アミノ酸組成などの値ではなく PROT- / FAT- / CHOCDF- を使う
- Tr（微量）は 0、( ) つきの推定値は数だけ、-（測っていない）は null
"""
import json, re, sys
import openpyxl

src, out = sys.argv[1:3]
ws = openpyxl.load_workbook(src, read_only=True, data_only=True).worksheets[0]
rows = list(ws.iter_rows(values_only=True))
head = next(i for i, r in enumerate(rows) if any(str(c).strip() == 'ENERC_KCAL' for c in r))
ids = [str(c).strip() if c is not None else '' for c in rows[head]]
cols = [ids.index(k) for k in ('ENERC_KCAL', 'PROT-', 'FAT-', 'CHOCDF-')]


def num(v):
    s = str(v if v is not None else '').strip().strip('()（）').strip()
    if s in ('', '-', '－'):
        return None
    if s == 'Tr':
        return 0
    f = float(s)
    return int(f) if f == int(f) else f


def clean(s):
    s = re.sub(r'[［］＜＞\[\]<>]', ' ', str(s))
    return re.sub(r'[\s\u3000]+', ' ', s).strip()


foods = [[str(r[1]).strip(), clean(r[3])] + [num(r[c]) for c in cols]
         for r in rows[head + 1:] if re.fullmatch(r'\d{5}', str(r[1]).strip())]
assert len(foods) == 2538, len(foods)
assert all(f[2] is not None for f in foods)
data = {'source': '日本食品標準成分表（八訂）増補2023年（文部科学省）から引用', 'updated': '2026-03-27',
        'fields': ['code', 'name', 'kcal', 'protein', 'fat', 'carbs'], 'per': '可食部100g', 'foods': foods}
with open(out, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print(len(foods), 'foods')
