"""PubMedから精神科看護の論文を集め、Geminiで日本語の評価・要約を付けてSQLiteに保存する。

使い方:
  python collector.py --days 14          # 直近14日分（定期実行と同じ）
  python collector.py --days 90 --max 400
Gemini APIキーは、Perplexityの資格情報プロキシ経由で注入される前提（コードにキーを書かない）。
"""
import argparse
import datetime as dt
import json
import os
import re
import sqlite3
import time
import xml.etree.ElementTree as ET

import httpx

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "data.db")
EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"

# 精神看護の専門誌 + 他誌に載った精神看護研究
CORE_JOURNALS = [
    "J Psychiatr Ment Health Nurs", "Int J Ment Health Nurs", "Arch Psychiatr Nurs",
    "Issues Ment Health Nurs", "Perspect Psychiatr Care", "J Am Psychiatr Nurses Assoc",
    "J Psychosoc Nurs Ment Health Serv", "J Child Adolesc Psychiatr Nurs",
]
PUBMED_QUERY = (
    "((" + " OR ".join(f'"{j}"[ta]' for j in CORE_JOURNALS) + ")"
    ' OR ("Psychiatric Nursing"[mh] OR "mental health nurs*"[tiab] OR "psychiatric nurs*"[tiab]))'
    " AND hasabstract"
    ' NOT (letter[pt] OR editorial[pt] OR comment[pt] OR erratum[pt] OR "retracted publication"[pt])'
)

CATEGORIES = ["統合失調症", "双極症", "抑うつ症", "不安症・強迫症", "トラウマ・ストレス関連症",
              "物質関連症・嗜癖", "神経発達症", "摂食症", "認知症・せん妄", "パーソナリティ症",
              "自殺・自傷", "精神疾患全般", "その他"]
THEMES = ["急性期・入院看護", "隔離・身体拘束・行動制限", "暴力・攻撃性への対応", "自殺・自傷予防",
          "リカバリー・ストレングス", "地域・訪問看護", "家族支援", "服薬支援・身体的健康",
          "当事者参加・ピアサポート", "スティグマ", "看護師のメンタルヘルス・燃え尽き",
          "看護教育・人材育成", "看護管理・組織", "デジタルヘルス・AI", "児童思春期",
          "高齢者", "周産期", "司法精神看護", "コミュニケーション・治療的関係", "該当なし"]
DESIGNS = ["RCT", "メタ解析", "システマティックレビュー", "スコーピングレビュー", "コホート研究",
           "横断研究", "質的研究", "混合研究法", "準実験研究", "介入研究（その他）",
           "尺度開発・妥当性検証", "症例報告", "レビュー", "その他"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS papers (
  pmid TEXT PRIMARY KEY,
  doi TEXT, pmcid TEXT, journal TEXT, pub_date TEXT, edat TEXT, fetch_date TEXT,
  title_en TEXT, authors TEXT, pub_types TEXT, abstract TEXT,
  eval_json TEXT, eval_status TEXT DEFAULT 'pending', eval_error TEXT
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS visitors (vid TEXT PRIMARY KEY, data TEXT, updated_at TEXT);
"""


def db():
    con = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    return con


def set_meta(con, k, v):
    con.execute("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, str(v)))
    con.commit()


def get_meta(con, k, default=None):
    r = con.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r["v"] if r else default


# ---------------------------------------------------------------- PubMed
def pubmed_search(days, retmax=1000):
    r = httpx.post(f"{EUTILS}/esearch.fcgi", data={
        "db": "pubmed", "term": PUBMED_QUERY, "retmode": "json", "datetype": "edat",
        "reldate": str(days), "retmax": str(retmax), "sort": "pub_date"}, timeout=60)
    r.raise_for_status()
    return r.json()["esearchresult"]["idlist"]


def _text(node):
    return "".join(node.itertext()).strip() if node is not None else ""


MONTHS = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}


def pubmed_fetch(pmids):
    out = []
    for i in range(0, len(pmids), 100):
        chunk = pmids[i:i + 100]
        r = httpx.post(f"{EUTILS}/efetch.fcgi", data={"db": "pubmed", "id": ",".join(chunk), "retmode": "xml"}, timeout=120)
        r.raise_for_status()
        root = ET.fromstring(r.content)
        for art in root.findall("PubmedArticle"):
            mc = art.find("MedlineCitation")
            a = mc.find("Article")
            pmid = _text(mc.find("PMID"))
            parts = []
            for t in a.findall("Abstract/AbstractText"):
                lab = t.get("Label")
                parts.append((lab + ": " if lab else "") + _text(t))
            authors = []
            for au in a.findall("AuthorList/Author"):
                ln, ini = _text(au.find("LastName")), _text(au.find("Initials"))
                if ln:
                    authors.append(f"{ln} {ini}".strip())
            ids = {x.get("IdType"): _text(x) for x in art.findall("PubmedData/ArticleIdList/ArticleId")}
            # 掲載年月
            pd = a.find("Journal/JournalIssue/PubDate")
            y = _text(pd.find("Year")) if pd is not None else ""
            m = _text(pd.find("Month")) if pd is not None else ""
            if not y and pd is not None:
                md = re.search(r"(\d{4})", _text(pd.find("MedlineDate")))
                y = md.group(1) if md else ""
            mnum = MONTHS.get(m[:3], int(m) if m.isdigit() else 0)
            ed = art.find("PubmedData/History/PubMedPubDate[@PubStatus='entrez']")
            if ed is None:
                ed = art.find("PubmedData/History/PubMedPubDate[@PubStatus='pubmed']")
            edat = ""
            if ed is not None:
                edat = f"{_text(ed.find('Year'))}/{int(_text(ed.find('Month')) or 1):02d}/{int(_text(ed.find('Day')) or 1):02d}"
            if not y and edat:
                y = edat[:4]
            out.append({
                "pmid": pmid, "doi": ids.get("doi", ""), "pmcid": ids.get("pmc", ""),
                "journal": _text(mc.find("MedlineJournalInfo/MedlineTA")) or _text(a.find("Journal/ISOAbbreviation")),
                "pub_date": f"{y}/{mnum:02d}" if mnum else y, "edat": edat,
                "title_en": _text(a.find("ArticleTitle")),
                "authors": ", ".join(authors[:6]) + (" ほか" if len(authors) > 6 else ""),
                "pub_types": "; ".join(_text(p) for p in a.findall("PublicationTypeList/PublicationType")),
                "abstract": "\n".join(parts),
            })
        time.sleep(0.4)
    return out


# ---------------------------------------------------------------- Gemini
GEMINI_MODELS = os.environ.get("GEMINI_MODELS", "gemini-3-flash-preview,gemini-3.5-flash,gemini-3.1-flash-lite").split(",")


def gemini_endpoint():
    """ウェブサイト用の資格情報プロキシ（環境変数）があればそれを使い、無ければ直接（bash用プロキシが注入）"""
    url_var = os.environ.get("GEMINI_URL_ENV", "")
    tok_var = os.environ.get("GEMINI_TOKEN_ENV", "")
    base = os.environ.get(url_var, "") if url_var else ""
    headers = {"content-type": "application/json"}
    if os.environ.get("GEMINI_API_KEY"):  # GitHub Actions など
        headers["x-goog-api-key"] = os.environ["GEMINI_API_KEY"]
    if base:
        headers["x-api-key"] = os.environ.get(tok_var, "")
        return base.rstrip("/"), headers
    return "https://generativelanguage.googleapis.com", headers


PROMPT = """あなたは精神科看護の研究に詳しい看護研究者です。日本の精神科病院・訪問看護で働く看護師が、忙しい合間に論文の要点と実践への意味をつかめるよう、以下の論文を抄録に基づいて評価・要約してください。

規則:
- 抄録と書誌情報だけを根拠にする。抄録に無い数値・結果は書かない。不明な項目は「抄録に記載なし」と書く。
- 専門用語は看護師に通じる日本語にする。略語は初出で日本語を添える。
- 評価は1〜5の整数。下の基準どおりに付け、迷ったら「3に逃げず」どちらの基準により近いかで決める。
  - evidenceStrength（根拠の強さ）
    5=複数RCTのメタ解析／大規模多施設RCT　4=RCT、質の高いシステマティックレビュー、大規模コホート
    3=準実験研究、中規模コホート、全国規模の横断調査、厳密な質的研究のメタ統合
    2=単施設の横断調査、小規模の質的研究、スコーピングレビュー、尺度開発　1=論考、症例報告、ナラティブレビュー
  - nursingUtility（精神科看護の現場での役立ち度）
    5=病棟や訪問看護の具体的なケア手順・判断をすぐ変えうる　4=明確な介入やアセスメント方法を示し応用しやすい
    3=実践のヒントになるが応用には工夫が必要　2=看護師の意識・教育・管理の参考程度　1=看護実践との距離が大きい
  - novelty（新しさ）
    5=これまでにない介入・概念・知見　4=新しい対象や状況への応用　3=既知の知見の確認・拡張　2=類似研究が多い　1=既知の内容の繰り返し
  - overall（総合評価）: 3項目を踏まえ、「日本の精神科看護師が読む価値」を判定する。
    5=必読（全体の5%程度）　4=読む価値が高い（20%程度）　3=関心がある人向け（40%程度）　2=参考程度（25%程度）　1=優先度が低い（10%程度）
    根拠の強さが2以下の論文は、有用性と新しさの両方が5でない限り overall を4以上にしない。
- category は疾患分類から最大2つ、theme は看護テーマから最大2つを選ぶ（該当が無ければ「その他」「該当なし」）。
- studyDesign は研究デザイン一覧から1つ。
- takeHomeMessage は60〜90字の1文で、結論と看護への意味を述べる。
- summary3lines は3要素の配列（各40字前後）。
- nursingImplication は日本の精神科看護での活かし方を具体的に（150字以内）。
- japanNote は海外研究を日本の制度・病棟体制に当てはめる際の注意（100字以内）。

疾患分類: {categories}
看護テーマ: {themes}
研究デザイン: {designs}

論文:
雑誌: {journal}
Publication Type: {pub_types}
タイトル: {title}
抄録:
{abstract}
"""

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "titleJa": {"type": "STRING"},
        "category": {"type": "ARRAY", "items": {"type": "STRING"}},
        "theme": {"type": "ARRAY", "items": {"type": "STRING"}},
        "studyDesign": {"type": "STRING"},
        "sampleSize": {"type": "STRING"},
        "followUp": {"type": "STRING"},
        "background": {"type": "STRING"},
        "objective": {"type": "STRING"},
        "methods": {"type": "STRING"},
        "participants": {"type": "STRING"},
        "primaryOutcome": {"type": "STRING"},
        "results": {"type": "STRING"},
        "conclusion": {"type": "STRING"},
        "nursingImplication": {"type": "STRING"},
        "japanNote": {"type": "STRING"},
        "takeHomeMessage": {"type": "STRING"},
        "summary3lines": {"type": "ARRAY", "items": {"type": "STRING"}},
        "overall": {"type": "INTEGER"},
        "nursingUtility": {"type": "INTEGER"},
        "evidenceStrength": {"type": "INTEGER"},
        "novelty": {"type": "INTEGER"},
    },
    "required": ["titleJa", "category", "theme", "studyDesign", "background", "objective", "methods",
                 "participants", "primaryOutcome", "results", "conclusion", "nursingImplication",
                 "japanNote", "takeHomeMessage", "summary3lines", "overall", "nursingUtility",
                 "evidenceStrength", "novelty"],
}


class RateLimited(Exception):
    pass


def _call(model, body):
    base, headers = gemini_endpoint()
    return httpx.post(f"{base}/v1beta/models/{model}:generateContent", headers=headers, json=body, timeout=150)


def evaluate(paper, model=None):
    prompt = PROMPT.format(categories="、".join(CATEGORIES), themes="、".join(THEMES), designs="、".join(DESIGNS),
                           journal=paper["journal"], pub_types=paper["pub_types"], title=paper["title_en"],
                           abstract=paper["abstract"][:9000])
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "responseSchema": RESPONSE_SCHEMA,
                             "thinkingConfig": {"thinkingLevel": "low"}},
    }
    models = [model] if model else GEMINI_MODELS
    r, limited, last_err = None, 0, ""
    for m in models:
        try:
            r = _call(m, body)
        except httpx.TimeoutException:
            last_err = f"{m}: timeout"
            r = None
            continue
        if r.status_code == 200:
            model = m
            break
        if r.status_code == 429:
            limited += 1
        last_err = f"{m}: {r.status_code} {r.text[:150]}"
        r = None
    if r is None:
        if limited:
            raise RateLimited(last_err)
        raise RuntimeError(last_err)
    data = r.json()
    txt = "".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"] if not p.get("thought"))
    ev = json.loads(txt)
    clamp = lambda v: max(1, min(5, int(v or 1)))
    for k in ("overall", "nursingUtility", "evidenceStrength", "novelty"):
        ev[k] = clamp(ev.get(k))
    ev["category"] = [c for c in ev.get("category", []) if c in CATEGORIES][:2] or ["その他"]
    ev["theme"] = [c for c in ev.get("theme", []) if c in THEMES][:2] or ["該当なし"]
    if ev.get("studyDesign") not in DESIGNS:
        ev["studyDesign"] = "その他"
    ev["model"] = model
    return ev


# ---------------------------------------------------------------- 実行
def collect(days=14, max_new=400, log=print, do_eval=True):
    con = db()
    ids = pubmed_search(days)
    have = {r["pmid"] for r in con.execute("SELECT pmid FROM papers")}
    new = [i for i in ids if i not in have][:max_new]
    log(f"PubMed {len(ids)}件ヒット、新規 {len(new)}件")
    today = dt.date.today().strftime("%Y/%m/%d")
    for p in pubmed_fetch(new):
        con.execute("""INSERT OR IGNORE INTO papers(pmid,doi,pmcid,journal,pub_date,edat,fetch_date,title_en,authors,pub_types,abstract)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (p["pmid"], p["doi"], p["pmcid"], p["journal"], p["pub_date"], p["edat"], today,
                     p["title_en"], p["authors"], p["pub_types"], p["abstract"]))
    con.commit()
    n = evaluate_pending(con, log=log) if do_eval else 0
    set_meta(con, "last_collect", dt.datetime.now().isoformat(timespec="seconds"))
    return {"hits": len(ids), "new": len(new), "evaluated": n}


def _eval_one(p, log):
    for attempt in range(4):
        try:
            return "ok", evaluate(p)
        except RateLimited:
            wait = 30 * (attempt + 1)
            log(f"  回数制限 {p['pmid']} → {wait}秒待機")
            time.sleep(wait)
        except Exception as e:  # noqa: BLE001
            return "error", str(e)[:300]
    return "limited", "rate limited"


def evaluate_pending(con=None, limit=1000, log=print, workers=3):
    from concurrent.futures import ThreadPoolExecutor
    con = con or db()
    rows = [dict(r) for r in con.execute("SELECT * FROM papers WHERE eval_status!='done' ORDER BY edat DESC LIMIT ?", (limit,))]
    done = 0
    stop = False
    with ThreadPoolExecutor(workers) as ex:
        for i in range(0, len(rows), workers):
            if stop:
                break
            batch = rows[i:i + workers]
            for p, (st, val) in zip(batch, ex.map(lambda p: _eval_one(p, log), batch)):
                if st == "ok":
                    con.execute("UPDATE papers SET eval_json=?, eval_status='done', eval_error=NULL WHERE pmid=?",
                                (json.dumps(val, ensure_ascii=False), p["pmid"]))
                    done += 1
                    log(f"  評価 {p['pmid']} ★{val['overall']} {val.get('model')}")
                elif st == "error":
                    con.execute("UPDATE papers SET eval_status='error', eval_error=? WHERE pmid=?", (val, p["pmid"]))
                    log(f"  失敗 {p['pmid']}: {val[:150]}")
                else:
                    stop = True
                    log("  回数制限が続くため中断（次回に続きから評価）")
            con.commit()
    log(f"評価 {done}件")
    return done


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--max", type=int, default=400)
    ap.add_argument("--eval-only", action="store_true")
    ap.add_argument("--no-eval", action="store_true")
    ap.add_argument("--limit", type=int, default=1000)
    a = ap.parse_args()
    if a.eval_only:
        evaluate_pending(limit=a.limit)
    else:
        print(collect(a.days, a.max, do_eval=not a.no_eval))
