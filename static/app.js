// 精神科看護 最新論文レビュー
(function () {
"use strict";

// ------------------------------------------------------------ データ取得（静的JSON）
// 毎日GitHub Actionsで更新されるデータを優先し、取得できなければ同梱データを使う
const REMOTE = "https://raw.githubusercontent.com/lunkmayolove0713-bit/psych-nurse-update/main/static/";
let useRemote = true;
async function fetchJSON(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
async function getJSON(path) {
  if (useRemote) {
    try { return await fetchJSON(REMOTE + path.replace(/^\.\//, "")); }
    catch (e) { useRemote = false; }
  }
  return fetchJSON(path);
}

// ------------------------------------------------------------ 定数
const CATEGORIES = ["すべて","統合失調症","双極症","抑うつ症","不安症・強迫症","トラウマ・ストレス関連症","物質関連症・嗜癖","神経発達症","摂食症","認知症・せん妄","パーソナリティ症","自殺・自傷","精神疾患全般","その他"];
const THEMES = ["すべて","急性期・入院看護","隔離・身体拘束・行動制限","暴力・攻撃性への対応","自殺・自傷予防","リカバリー・ストレングス","地域・訪問看護","家族支援","服薬支援・身体的健康","当事者参加・ピアサポート","スティグマ","看護師のメンタルヘルス・燃え尽き","看護教育・人材育成","看護管理・組織","デジタルヘルス・AI","児童思春期","高齢者","周産期","司法精神看護","コミュニケーション・治療的関係"];
const DESIGNS = ["すべて","RCT","メタ解析","システマティックレビュー","スコーピングレビュー","コホート研究","横断研究","質的研究","混合研究法","準実験研究","介入研究（その他）","尺度開発・妥当性検証","症例報告","レビュー","その他"];
const SORTS = ["AI総合評価順","看護実践への有用性順","エビデンスの強さ順","革新性順","新着順"];

const LEVELS = [
  {min:0,max:4,label:"看護学生",color:"#7c8583"},
  {min:5,max:9,label:"実習リーダー",color:"#7c8583"},
  {min:10,max:19,label:"新人看護師",color:"#3f7fb5"},
  {min:20,max:29,label:"2年目看護師",color:"#3f7fb5"},
  {min:30,max:44,label:"プリセプター",color:"#26867c"},
  {min:45,max:59,label:"中堅看護師",color:"#26867c"},
  {min:60,max:79,label:"リーダー看護師",color:"#4f8a3a"},
  {min:80,max:99,label:"主任看護師",color:"#4f8a3a"},
  {min:100,max:129,label:"看護師長",color:"#b9821c"},
  {min:130,max:159,label:"精神科認定看護師",color:"#b9821c"},
  {min:160,max:199,label:"精神看護専門看護師",color:"#c4553a"},
  {min:200,max:249,label:"看護部長",color:"#c4553a"},
  {min:250,max:299,label:"看護学教授",color:"#5b4a8a"},
  {min:300,max:349,label:"学会理事",color:"#5b4a8a"},
  {min:350,max:1e9,label:"世界的権威",color:"#0e3d3b"},
];
const lvOf = n => LEVELS.find(l => n >= l.min && n <= l.max) || LEVELS[0];
const nextLv = n => { const i = LEVELS.indexOf(lvOf(n)); return LEVELS[i + 1] || null; };
const stars = n => { n = Math.max(0, Math.min(5, Number(n) || 0)); return "★".repeat(n) + "☆".repeat(5 - n); };
const scoreColor = n => ({5:"#c4553a",4:"#d9822b",3:"#b9921c",2:"#3f7fb5",1:"#8a9391"}[n] || "#8a9391");

// ------------------------------------------------------------ 保存（表示中のみ保持）
const memStore = {};
const local = {
  get(k, fb) { return k in memStore ? memStore[k] : fb; },
  set(k, v) { memStore[k] = v; },
};

let state = {
  view: "list", selected: null, detail: null, detailErr: null,
  papers: [], loading: true, error: null,
  mode: "recent", month: "", months: [], recentRange: null, lastCollect: "", pending: 0, total: 0,
  category: "すべて", theme: "すべて", journal: "すべて", design: "すべて", sort: "AI総合評価順", q: "",
  readIds: local.get("readIds", []), favoriteIds: local.get("favoriteIds", []),
  all: [], archivePick: "",
};
let scrollY = 0;

function set(p) {
  Object.assign(state, p);
  ["readIds","favoriteIds"].forEach(k => { if (k in p) local.set(k, state[k]); });
  render();
}

// ------------------------------------------------------------ DOM
function h(tag, attrs) {
  const e = document.createElement(tag);
  const kids = Array.prototype.slice.call(arguments, 2);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  (function add(list) { list.forEach(c => { if (c == null || c === false) return; if (Array.isArray(c)) add(c); else e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); }); })(kids);
  return e;
}
function toast(msg) {
  let t = document.getElementById("toast");
  if (!t) { t = h("div", { id: "toast", class: "toast", role: "status" }); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove("show"), 1800);
}

// ------------------------------------------------------------ データ
const ymd = d => d.getFullYear() + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + String(d.getDate()).padStart(2, "0");
function shift(ymdStr, days) { const p = ymdStr.split("/").map(Number); return ymd(new Date(p[0], p[1] - 1, p[2] + days)); }
async function init() {
  try {
    const j = await getJSON("./data/papers.json");
    const months = Array.from(new Set(j.papers.map(p => (p.edat || "").slice(0, 7)).filter(Boolean))).sort().reverse().map(m => m.replace("/", "-"));
    const latest = j.papers.reduce((m, p) => p.edat > m ? p.edat : m, "");
    state.all = j.papers;
    state.months = months;
    state.recentRange = latest ? { from: shift(latest, -13), to: latest } : null;
    state.lastCollect = j.meta.lastCollect; state.pending = j.meta.pending; state.total = j.meta.total;
    state.loading = false;
    applyMode();
  } catch (e) {
    set({ loading: false, error: "論文データを読み込めませんでした（" + e.message + "）。少し待って再読み込みしてください。" });
  }
}
function applyMode() {
  const s = state;
  let L = s.all;
  if (s.mode === "month") L = L.filter(p => (p.edat || "").slice(0, 7) === s.month.replace("-", "/"));
  else if (s.mode === "top5") { const since = ymd(new Date(Date.now() - 365 * 864e5)); L = L.filter(p => p.overall === 5 && p.edat >= since); }
  else if (s.recentRange) L = L.filter(p => p.edat >= s.recentRange.from);
  set({ papers: L });
}
function load() { if (state.all.length || !state.error) applyMode(); else init(); }

function filtered() {
  let L = state.papers.slice();
  const s = state;
  if (s.category !== "すべて") L = L.filter(p => (p.category || []).includes(s.category));
  if (s.theme !== "すべて") L = L.filter(p => (p.theme || []).includes(s.theme));
  if (s.journal !== "すべて") L = L.filter(p => p.journal === s.journal);
  if (s.design !== "すべて") L = L.filter(p => p.studyDesign === s.design);
  if (s.q.trim()) {
    const words = s.q.trim().toLowerCase().split(/\s+/);
    L = L.filter(p => { const t = (p.titleJa + " " + p.titleEn + " " + p.takeHomeMessage + " " + p.journal).toLowerCase(); return words.every(w => t.includes(w)); });
  }
  const sub = p => p.nursingUtility + p.evidenceStrength + p.novelty;
  const newer = (a, b) => String(b.edat).localeCompare(String(a.edat));
  const tie = (a, b) => (b.overall - a.overall) || (sub(b) - sub(a)) || newer(a, b);
  const by = { "AI総合評価順": tie, "新着順": newer,
    "看護実践への有用性順": (a, b) => (b.nursingUtility - a.nursingUtility) || tie(a, b),
    "エビデンスの強さ順": (a, b) => (b.evidenceStrength - a.evidenceStrength) || tie(a, b),
    "革新性順": (a, b) => (b.novelty - a.novelty) || tie(a, b) }[s.sort];
  return L.sort(by);
}
function isNew(p) {
  const r = state.recentRange;
  if (state.mode !== "recent" || !r) return false;
  const d = new Date(r.to.replace(/\//g, "-")); d.setDate(d.getDate() - 6);
  const lim = d.toISOString().slice(0, 10).replace(/-/g, "/");
  return p.edat >= lim;
}

// ------------------------------------------------------------ 画面遷移（履歴APIはプレビュー環境で使えない場合がある）
function pushHist(st) { try { history.pushState(st, ""); } catch (e) {} }
window.addEventListener("popstate", e => {
  const st = e.state;
  if (st && st.view === "detail") openDetail(st.id, true);
  else if (st && st.view === "favorites") openFavorites(true);
  else backToList(true);
});
async function openDetail(id, fromHist) {
  if (state.view === "list") scrollY = window.scrollY;
  if (!fromHist) pushHist({ view: "detail", id });
  const readIds = state.readIds.includes(id) ? state.readIds : state.readIds.concat(id);
  const before = lvOf(state.readIds.length);
  set({ view: "detail", selected: id, detail: null, detailErr: null, readIds });
  window.scrollTo(0, 0);
  const after = lvOf(readIds.length);
  if (after !== before) toast("レベルアップ：" + after.label);
  try { const d = await getJSON("./data/p/" + id + ".json"); if (state.selected === id) set({ detail: Object.assign({}, state.all.find(p => p.id === id) || {}, d) }); }
  catch (e) { if (state.selected === id) set({ detailErr: "詳細を読み込めませんでした。通信環境を確認して再度お試しください。" }); }
}
function openFavorites(fromHist) {
  if (state.view === "list") scrollY = window.scrollY;
  if (!fromHist) pushHist({ view: "favorites" });
  set({ view: "favorites" });
  window.scrollTo(0, 0);
}
function backToList(fromHist) {
  if (!fromHist && state.view !== "list") { try { history.back(); return; } catch (e) {} }
  set({ view: "list", selected: null, detail: null });
  requestAnimationFrame(() => window.scrollTo(0, scrollY));
}
function toggleFav(id) {
  const on = state.favoriteIds.includes(id);
  set({ favoriteIds: on ? state.favoriteIds.filter(x => x !== id) : state.favoriteIds.concat(id) });
  toast(on ? "保存を解除しました" : "保存しました");
}

// ------------------------------------------------------------ 部品
function header() {
  return h("header", { class: "hdr" }, h("div", { class: "wrap" },
    h("div", {},
      h("div", { class: "eyebrow" }, "PSYCHIATRIC NURSING LITERATURE MONITOR"),
      h("h1", { class: "ttl" }, h("a", { href: "#", style: { color: "inherit", textDecoration: "none" }, onclick: e => { e.preventDefault(); if (state.view !== "list") backToList(); } }, "精神科看護 最新論文レビュー")),
      h("div", { class: "sub" }, "PubMed自動収集 × Gemini AI解析")),
    h("div", { class: "hbtns" },
      h("button", { class: "hbtn", "aria-label": "保存した論文", onclick: () => openFavorites() }, h("span", {}, "☆ 保存"), h("span", { class: "n" }, state.favoriteIds.length)))
  ));
}
function selectBox(label, value, options, onchange) {
  return h("label", {}, h("div", { class: "lbl" }, label),
    h("select", { onchange: e => onchange(e.target.value) }, options.map(o => h("option", { value: o, selected: o === value }, o))));
}
function controls() {
  const journals = ["すべて"].concat(Array.from(new Set(state.papers.map(p => p.journal))).sort((a, b) =>
    state.papers.filter(p => p.journal === b).length - state.papers.filter(p => p.journal === a).length));
  const s = state;
  return h("section", { class: "panel", "aria-label": "絞り込み" }, h("div", { class: "wrap" },
    h("div", { class: "row" },
      h("button", { class: "btn" + (s.mode === "recent" ? " on" : ""), onclick: () => { set({ mode: "recent", month: "" }); load(); } }, "最新2週間"),
      h("div", { class: "archive" },
        h("select", { "aria-label": "アーカイブの年月", onchange: e => set({ archivePick: e.target.value }) },
          h("option", { value: "" }, "過去の論文：年月を選択"),
          s.months.map(m => h("option", { value: m, selected: m === (s.archivePick || s.month) }, m.replace("-", "年") + "月"))),
        h("button", { class: "btn" + (s.mode === "month" ? " on" : ""), onclick: () => { const m = s.archivePick || s.month; if (!m) { toast("年月を選んでください"); return; } set({ mode: "month", month: m }); load(); } }, "表示")),
      h("button", { class: "btn gold" + (s.mode === "top5" ? " on" : ""), onclick: () => { set({ mode: "top5", month: "" }); load(); } }, "★ 直近12か月の☆5")),
    h("button", { class: "btn ftoggle", "aria-expanded": String(!!s.filtersOpen), onclick: () => set({ filtersOpen: !s.filtersOpen }) },
      "絞り込み・並び替え" + (activeCount() ? "（" + activeCount() + "件適用中）" : "") + (s.filtersOpen ? " ▴" : " ▾")),
    h("div", { class: "fbody" + (s.filtersOpen ? " open" : "") },
    h("label", {}, h("div", { class: "lbl" }, "キーワード"),
      h("input", { type: "search", placeholder: "例：身体拘束、家族、リカバリー", value: s.q, oninput: e => { state.q = e.target.value; renderListOnly(); } })),
    h("div", { class: "grid" },
      selectBox("疾患分類", s.category, CATEGORIES, v => set({ category: v })),
      selectBox("看護テーマ", s.theme, THEMES, v => set({ theme: v })),
      selectBox("研究デザイン", s.design, DESIGNS, v => set({ design: v })),
      selectBox("雑誌別", s.journal, journals.includes(s.journal) ? journals : journals.concat(s.journal), v => set({ journal: v })),
    ),
    h("div", { class: "grid" }, selectBox("並び替え", s.sort, SORTS, v => set({ sort: v }))))
  ));
}
function activeCount() {
  const s = state;
  return [s.category, s.theme, s.journal, s.design].filter(v => v !== "すべて").length + (s.q.trim() ? 1 : 0);
}
function card(p, rank) {
  const fav = state.favoriteIds.includes(p.id), read = state.readIds.includes(p.id);
  const RB = ["#c4553a", "#d9822b", "#b9921c"];
  return h("button", { class: "card" + (p.overall === 5 ? " top" : "") + (read ? " read" : ""), onclick: () => openDetail(p.id) },
    rank > 0 && rank <= 3 ? h("span", { class: "rank", style: { background: RB[rank - 1] } }, ["1st", "2nd", "3rd"][rank - 1]) : null,
    h("div", { class: "chips", style: { marginTop: rank > 0 && rank <= 3 ? "6px" : 0 } },
      isNew(p) && h("span", { class: "chip new" }, "NEW"),
      h("span", { class: "chip score", style: { background: scoreColor(p.overall) } }, "AI総合評価 " + stars(p.overall)),
      (p.category || []).map(c => h("span", { class: "chip cat" }, c)),
      (p.theme || []).filter(c => c !== "該当なし").map(c => h("span", { class: "chip theme" }, c))),
    h("div", { class: "chips" },
      h("span", { class: "chip mute" }, p.journal),
      p.studyDesign && h("span", { class: "chip mute" }, p.studyDesign),
      p.oa && h("span", { class: "chip oa" }, "open")),
    h("div", { class: "c-ttl" }, p.titleJa || p.titleEn),
    p.titleJa && h("div", { class: "c-en" }, p.titleEn),
    p.takeHomeMessage && h("div", { class: "thm" }, p.takeHomeMessage),
    h("div", { class: "c-foot" },
      h("span", { class: "left" }, (fav ? "☆保存済み　" : "") + (read ? "既読　" : "") + (p.edat || "")),
      h("span", {}, "タップして詳細を読む →")));
}
function levelBar() {
  const n = state.readIds.length, lv = lvOf(n), nx = nextLv(n);
  const pct = nx ? Math.round((n - lv.min) / (nx.min - lv.min) * 100) : 100;
  return h("div", { class: "level", "aria-label": "読んだ論文の数" }, h("div", { class: "wrap" },
    h("span", { class: "lv-badge", style: { background: lv.color } }, lv.label),
    h("div", { class: "lv-prog" },
      h("div", { class: "t" }, "既読 " + n + " 本" + (nx ? "　次の「" + nx.label + "」まであと " + (nx.min - n) + " 本" : "　最高レベルです")),
      h("div", { class: "b" }, h("i", { style: { width: pct + "%", background: lv.color } })))));
}
function footer() {
  return h("footer", { class: "foot" }, h("div", { class: "wrap" },
    "AIによる評価・要約は抄録に基づく参考情報です。実践への応用は原文と所属施設の方針を確認してください。",
    h("br"), "精神科最新論文レビュー（psych-update）を参考に作成"));
}

// ------------------------------------------------------------ 画面
let listHost = null;
function listBody() {
  const box = h("div", {});
  const s = state;
  if (s.loading) { box.appendChild(h("div", { class: "list", "aria-busy": "true" }, [0, 1, 2].map(() => h("div", { class: "skel" })))); return box; }
  if (s.error) { box.appendChild(h("div", { class: "state" }, s.error, h("div", { style: { marginTop: "12px" } }, h("button", { class: "btn", onclick: () => { set({ error: null, loading: true }); init(); } }, "再読み込み")))); return box; }
  const L = filtered();
  const label = s.mode === "month" ? s.month.replace("-", "年") + "月" :
                s.mode === "top5" ? "直近12か月の☆5" :
                s.recentRange ? "直近2週間（" + s.recentRange.from.slice(5) + "〜" + s.recentRange.to.slice(5) + "）" : "直近2週間";
  box.appendChild(h("div", { class: "meta" },
    h("span", {}, label + "・", h("b", {}, L.length), "件"),
    h("span", {}, s.lastCollect ? "最終収集 " + s.lastCollect.slice(0, 10).replace(/-/g, "/") : "", s.pending ? "（評価待ち " + s.pending + "件）" : "")));
  if (!L.length) {
    box.appendChild(h("div", { class: "state" }, s.papers.length ? "条件に合う論文がありません。絞り込みを「すべて」に戻してみてください。" :
      s.mode === "top5" ? "直近12か月で☆5の論文はまだありません。" : "この期間の評価済み論文はまだありません。"));
    return box;
  }
  const ranked = s.sort === "AI総合評価順" && s.mode !== "top5" && s.category === "すべて" && s.theme === "すべて" && s.journal === "すべて" && s.design === "すべて" && !s.q.trim();
  box.appendChild(h("div", { class: "list" }, L.map((p, i) => card(p, ranked ? i + 1 : 0))));
  return box;
}
function renderListOnly() { if (listHost) { listHost.innerHTML = ""; listHost.appendChild(listBody()); } }

function renderList() {
  listHost = h("div", { class: "wrap" });
  renderListOnly();
  return h("div", {}, header(), controls(), h("main", {}, listHost), footer(), levelBar());
}

function scoreRow(name, v) {
  return h("div", { class: "sc" }, h("span", { class: "nm" }, name),
    h("span", { class: "bar" }, h("i", { style: { width: (v * 20) + "%", background: scoreColor(v) } })), h("span", { class: "v" }, v));
}
function renderDetail() {
  const d = state.detail, id = state.selected;
  const base = d || state.papers.find(p => p.id === id) || state.all.find(p => p.id === id);
  const inner = h("main", { class: "wrap" }, h("button", { class: "back", onclick: () => backToList() }, "← 一覧へ戻る"));
  const c = h("article", { class: "dcard" });
  inner.appendChild(c);
  if (!base) { c.appendChild(state.detailErr ? h("div", {}, state.detailErr) : h("div", { class: "skel" })); }
  else {
    c.appendChild(h("div", { class: "chips" },
      h("span", { class: "chip score", style: { background: scoreColor(base.overall) } }, "AI総合評価 " + stars(base.overall)),
      (base.category || []).map(x => h("span", { class: "chip cat" }, x)),
      (base.theme || []).filter(x => x !== "該当なし").map(x => h("span", { class: "chip theme" }, x)),
      base.studyDesign && h("span", { class: "chip mute" }, base.studyDesign),
      base.oa && h("span", { class: "chip oa" }, "open")));
    c.appendChild(h("h2", { class: "d-ttl" }, base.titleJa || base.titleEn));
    if (base.titleJa) c.appendChild(h("div", { class: "d-en" }, base.titleEn));
    c.appendChild(h("div", { class: "d-bib" }, [base.journal, base.pubDate, d && d.authors].filter(Boolean).join("　/　"),
      d && (d.sampleSize || d.followUp) ? h("div", {}, [d.sampleSize && "対象数：" + d.sampleSize, d.followUp && "追跡期間：" + d.followUp].filter(Boolean).join("　")) : null));
    c.appendChild(h("div", { class: "scores" },
      scoreRow("総合評価", base.overall), scoreRow("看護実践への有用性", base.nursingUtility),
      scoreRow("エビデンスの強さ", base.evidenceStrength), scoreRow("革新性", base.novelty)));
    if (base.takeHomeMessage) c.appendChild(h("div", { class: "thm", style: { fontSize: "14px" } }, base.takeHomeMessage));
    if (!d) {
      c.appendChild(state.detailErr ? h("div", { class: "state" }, state.detailErr, h("div", { style: { marginTop: "10px" } }, h("button", { class: "btn", onclick: () => openDetail(id, true) }, "再読み込み")))
                                    : h("div", { class: "state" }, "本文を読み込んでいます…"));
    } else {
      if ((d.summary3lines || []).length) c.appendChild(h("div", { class: "box sum" }, h("div", { class: "h" }, "3行まとめ"),
        d.summary3lines.map((l, i) => h("div", { class: "ln" }, h("b", {}, i + 1), h("span", {}, l)))));
      if (d.nursingImplication) c.appendChild(h("div", { class: "box nurse" }, h("div", { class: "h" }, "看護実践への示唆"), h("p", {}, d.nursingImplication)));
      [["背景", d.background], ["目的", d.objective], ["方法", d.methods], ["対象", d.participants], ["主要評価項目", d.primaryOutcome], ["結果", d.results], ["結論", d.conclusion]]
        .filter(x => x[1]).forEach(x => c.appendChild(h("div", { class: "sec" }, h("div", { class: "h" }, x[0]), h("div", { class: "t" }, x[1]))));
      if (d.japanNote) c.appendChild(h("div", { class: "box jp" }, h("div", { class: "h" }, "日本の現場に当てはめるときの注意"), h("p", {}, d.japanNote)));
      if (d.abstract) c.appendChild(h("details", { class: "abs" }, h("summary", {}, "原文の抄録（英語）を表示"), h("div", {}, d.abstract)));
      c.appendChild(h("div", { class: "links" },
        h("a", { href: "https://pubmed.ncbi.nlm.nih.gov/" + d.pmid + "/", target: "_blank", rel: "noreferrer" }, "PubMedで原文を確認 →"),
        d.doi && h("a", { href: "https://doi.org/" + d.doi, target: "_blank", rel: "noreferrer" }, "出版社ページ（DOI）→"),
        d.pmcid && h("a", { href: "https://pmc.ncbi.nlm.nih.gov/articles/" + d.pmcid + "/", target: "_blank", rel: "noreferrer" }, "全文（PMC）→")));
    }
    const fav = state.favoriteIds.includes(id);
    c.appendChild(h("button", { class: "save" + (fav ? " on" : ""), onclick: () => toggleFav(id) }, fav ? "☆ 保存済み（タップで解除）" : "☆ この論文を保存する"));
    c.appendChild(h("p", { class: "note" }, "AI評価は抄録のみに基づきます" + (d && d.model ? "（" + d.model + "）" : "") + "。数値や結論は必ず原文で確認してください。"));
  }
  return h("div", {}, header(), inner, footer(), levelBar());
}
function renderFavorites() {
  const inner = h("main", { class: "wrap" }, h("button", { class: "back", onclick: () => backToList() }, "← 一覧へ戻る"),
    h("h2", { style: { fontSize: "17px", margin: "0 0 12px", color: "var(--primary-ink)" } }, "保存した論文（" + state.favoriteIds.length + "件）"));
  {
    const L = state.all.filter(p => state.favoriteIds.includes(p.id)).sort((a, b) => String(b.edat).localeCompare(String(a.edat)));
    inner.appendChild(L.length ? h("div", { class: "list" }, L.map(p => card(p, 0)))
      : h("div", { class: "state" }, "まだ保存した論文はありません。論文の詳細画面の「この論文を保存する」で追加できます。"));
  }
  return h("div", {}, header(), inner, footer(), levelBar());
}
function render() {
  const app = document.getElementById("app");
  app.innerHTML = "";
  app.appendChild(state.view === "detail" ? renderDetail() : state.view === "favorites" ? renderFavorites() : renderList());
}

try { history.replaceState({ view: "list" }, ""); } catch (e) {}
render();
init();
})();
