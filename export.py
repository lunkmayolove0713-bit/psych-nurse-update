"""評価済み論文を静的JSONに書き出す（static/data/）"""
import json, os, shutil, datetime as dt
import collector

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "static", "data")
LIST = ["titleJa", "category", "theme", "studyDesign", "overall", "nursingUtility", "evidenceStrength", "novelty", "takeHomeMessage"]
DETAIL = ["sampleSize", "followUp", "background", "objective", "methods", "participants", "primaryOutcome",
          "results", "conclusion", "nursingImplication", "japanNote", "summary3lines", "model"]

def main():
    con = collector.db()
    rows = con.execute("SELECT * FROM papers WHERE eval_status='done' ORDER BY edat DESC").fetchall()
    shutil.rmtree(os.path.join(OUT, "p"), ignore_errors=True)
    os.makedirs(os.path.join(OUT, "p"), exist_ok=True)
    items = []
    for r in rows:
        ev = json.loads(r["eval_json"])
        it = {"id": r["pmid"], "journal": r["journal"], "pubDate": r["pub_date"], "edat": r["edat"],
              "titleEn": r["title_en"], "oa": bool(r["pmcid"])}
        it.update({k: ev.get(k) for k in LIST})
        items.append(it)
        d = {"pmid": r["pmid"], "doi": r["doi"], "pmcid": r["pmcid"], "authors": r["authors"],
             "pubTypes": r["pub_types"], "abstract": r["abstract"]}
        d.update({k: ev.get(k) for k in DETAIL})
        with open(os.path.join(OUT, "p", r["pmid"] + ".json"), "w") as f:
            json.dump(d, f, ensure_ascii=False)
    pending = con.execute("SELECT count(*) c FROM papers WHERE eval_status!='done'").fetchone()["c"]
    meta = {"generated": dt.datetime.now().strftime("%Y/%m/%d %H:%M"),
            "lastCollect": collector.get_meta(con, "last_collect", "") or dt.date.today().isoformat(),
            "pending": pending, "total": len(items)}
    with open(os.path.join(OUT, "papers.json"), "w") as f:
        json.dump({"meta": meta, "papers": items}, f, ensure_ascii=False, separators=(",", ":"))
    print(meta)

if __name__ == "__main__":
    main()
