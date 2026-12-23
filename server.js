// «أذكى دولة» — خادم Node.js بلا أي اعتماديات خارجية.
// التشغيل: node server.js   (المنفذ من PORT، قاعدة البيانات من DATA_FILE)
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const QUESTIONS = require("./questions");

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data", "db.json");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const adminSessions = new Map(); // token -> expiry
const REVEAL_MS = 3500;

const flagOf = code => [...code].map(c => String.fromCodePoint(127397 + c.charCodeAt(0))).join("");
const SEED_COUNTRIES = [
  ["SA","السعودية"],["AE","الإمارات"],["KW","الكويت"],["QA","قطر"],["BH","البحرين"],["OM","عُمان"],
  ["EG","مصر"],["JO","الأردن"],["IQ","العراق"],["SY","سوريا"],["LB","لبنان"],["PS","فلسطين"],
  ["YE","اليمن"],["MA","المغرب"],["DZ","الجزائر"],["TN","تونس"],["LY","ليبيا"],["SD","السودان"],
  ["MR","موريتانيا"],["SO","الصومال"],["DJ","جيبوتي"],["KM","جزر القمر"],
  ["TR","تركيا"],["IR","إيران"],["PK","باكستان"],["IN","الهند"],["ID","إندونيسيا"],["MY","ماليزيا"],
  ["AF","أفغانستان"],["BD","بنغلاديش"],["NP","نيبال"],["LK","سريلانكا"],["MM","ميانمار"],
  ["TH","تايلاند"],["VN","فيتنام"],["PH","الفلبين"],["SG","سنغافورة"],["KH","كمبوديا"],
  ["LA","لاوس"],["BN","بروناي"],["MV","المالديف"],["KZ","كازاخستان"],["UZ","أوزبكستان"],
  ["AZ","أذربيجان"],["GE","جورجيا"],["AM","أرمينيا"],["CY","قبرص"],["JP","اليابان"],
  ["KR","كوريا الجنوبية"],["CN","الصين"],["AU","أستراليا"],["NZ","نيوزيلندا"],
  ["GB","بريطانيا"],["FR","فرنسا"],["DE","ألمانيا"],["ES","إسبانيا"],["IT","إيطاليا"],["NL","هولندا"],
  ["GR","اليونان"],["PT","البرتغال"],["CH","سويسرا"],["AT","النمسا"],["BE","بلجيكا"],
  ["SE","السويد"],["NO","النرويج"],["DK","الدنمارك"],["FI","فنلندا"],["IE","أيرلندا"],
  ["PL","بولندا"],["CZ","التشيك"],["HU","المجر"],["RO","رومانيا"],["BG","بلغاريا"],
  ["HR","كرواتيا"],["RS","صربيا"],["UA","أوكرانيا"],["RU","روسيا"],["BY","بيلاروس"],["IS","آيسلندا"],
  ["US","أمريكا"],["CA","كندا"],["MX","المكسيك"],["BR","البرازيل"],["AR","الأرجنتين"],
  ["CL","تشيلي"],["CO","كولومبيا"],["PE","بيرو"],["VE","فنزويلا"],["UY","الأوروغواي"],
  ["PY","باراغواي"],["BO","بوليفيا"],["EC","الإكوادور"],["GT","غواتيمالا"],["CU","كوبا"],
  ["DO","الدومينيكان"],["PA","بنما"],["CR","كوستاريكا"],
  ["ZA","جنوب أفريقيا"],["NG","نيجيريا"],["KE","كينيا"],["ET","إثيوبيا"],["GH","غانا"],
  ["CI","ساحل العاج"],["CM","الكاميرون"],["AO","أنغولا"],["TZ","تنزانيا"],["UG","أوغندا"],
  ["ZM","زامبيا"],["ZW","زيمبابوي"],["MZ","موزمبيق"],["MG","مدغشقر"],["SN","السنغال"],
  ["ML","مالي"],["BF","بوركينا فاسو"],["NE","النيجر"],["TD","تشاد"],["ER","إريتريا"],
  ["MU","موريشيوس"],["BW","بوتسوانا"],["NA","ناميبيا"],
].map(([code, name], i) => ({ code, name, flag: flagOf(code), enabled: true, order: i }));
const SEED_CATEGORIES = [
  ["جغرافيا","🌍"],["تاريخ","🏛️"],["علوم","🔬"],["رياضة","⚽"],["فن وسينما","🎬"],["تقنية","💻"],
  ["السعودية","🇸🇦"],["إسلاميات","🕌"],["أدب ولغة","📚"],["طعام","🍔"],["حيوانات وطبيعة","🐾"],["ألعاب","🎮"],
].map(([name, icon], i) => ({ name, icon, enabled: true, order: i }));
function countryByCode(code){ return db.countries.find(c=>c.code===code) || db.countries[0] || SEED_COUNTRIES[0]; }
const enabledCountries = () => db.countries.filter(c=>c.enabled!==false).sort((a,b)=>(a.order||0)-(b.order||0));
const enabledCategories = () => (db.categories||[]).filter(c=>c.enabled!==false).sort((a,b)=>(a.order||0)-(b.order||0));
const categoryIcon = name => (db.categories||[]).find(c=>c.name===name)?.icon || "❓";
const cleanCategory = c => { c = String(c||"all"); return c==="all" || enabledCategories().some(x=>x.name===c) ? c : "all"; };
function categoryCounts(){ const out={};
  for (const c of enabledCategories()) out[c.name]={normal:0,advanced:0};
  for (const q of db.questions) if (q.enabled!==false && out[q.category]) out[q.category][q.level==="advanced"?"advanced":"normal"]++;
  return out; }

// ---------- قاعدة البيانات (JSON + كتابة ذرية) ----------
let db = { players: {}, matches: [], rooms: {}, settings: null, countries: [], questions: [], categories: [], seedVersion: 0 };
try {
  if (fs.existsSync(DATA_FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) };
} catch (e) { console.error("تعذر قراءة قاعدة البيانات، البدء فارغاً:", e.message); }
const DEFAULT_SETTINGS = {
  texts: {
    siteName: "أذكى دولة", tagline: "5 أسئلة ضد لاعب من دولة أخرى — كل إجابة تحتسب لدولتك",
    nameLabel: "اسمك", countryLabel: "دولتك", modeLabel: "وضع الأسئلة",
    modeNormal: "عادي", modeAdvanced: "متقدم",
    playRandom: "⚔️ العب ضد لاعب عشوائي", createRoom: "👥 أنشئ غرفة صديق",
    joinRoom: "🔑 انضم برمز", joinBtn: "انضمام", roomCodeLabel: "رمز الغرفة",
    trainingBtn: "🎯 تدريب فردي ضد محاكاة (لا يؤثر في التصنيف)",
    leaderboardTitle: "🌍 ترتيب الدول", leaderboardNote: "الترتيب يُحسب من مباريات اللاعبين الحقيقيين ضد الغرباء فقط. دولة بلا مباريات لا تظهر.",
    tabWeek: "هذا الأسبوع", tabSeason: "الموسم", tabAll: "كل الوقت",
    historyTitle: "📜 آخر مبارياتي", historyEmpty: "لا مباريات بعد — العب أول مباراة!",
    howTitle: "❓ كيف يعمل التصنيف؟",
    howText: "تصنيفك يبدأ من 1200 ويتحرك بنظام Elo مثل الشطرنج: الفوز على لاعب أعلى منك يكسبك أكثر، والخسارة أمام الأقل تكلّفك أكثر. أول 20 مباراة يتحرك تصنيفك حتى 40 نقطة، وبعدها حتى 16، والفوز يكسبك نقطة على الأقل دائماً. نطابقك أولاً مع لاعب ضمن ±200 نقطة من تصنيفك، فإن لم يوجد لعبت مع أول منتظر. الانسحاب أثناء المباراة يكلّفك ضعف نقاط الخسارة. مباريات الأصدقاء والتدريب لا تغيّر أي تصنيف. ترتيب الدول حول متوسط 1500 ويُحسب من نتائج مباريات الغرباء: الأسبوع يبدأ الاثنين، والموسم شهر ميلادي.",
    searching: "جارٍ البحث عن خصم…", cancel: "إلغاء",
    roomHint: "رمز الغرفة — أرسله لصديقك مع رابط الموقع", copyCode: "📋 نسخ الرمز",
    waitingFriend: "بانتظار صديقك…", startMatch: "ابدأ المباراة",
    friendNote: "مباريات الأصدقاء لا تغيّر التصنيف ولا ترتيب الدول.",
    leaveRoom: "مغادرة الغرفة", home: "🏠 الرئيسية", rematch: "🔁 إعادة مباراة",
    win: "🎉 فزت!", lose: "💔 خسرت", draw: "🤝 تعادل!",
    resign: "🏳️ انسحاب", footer: "أذكى دولة — لعبة أسئلة بين الدول",
    footer2: "العب بنزاهة: الإجابات بمساعدة خارجية تفسد متعة الجميع",
    rights: "جميع الحقوق محفوظة لـ زاهر الفيفي",
    statRating: "تصنيفي", statGames: "مباراة", statRecord: "فوز/خسارة/تعادل", statAccuracy: "دقة الإجابات",
    categoryLabel: "فئة الأسئلة", allCategories: "كل الفئات", searchCountry: "ابحث عن دولتك…",
    waitingNow: "منتظرون الآن", strongestCategory: "أقوى فئة عندك",
    categoryStatsTitle: "📊 إحصائياتي حسب الفئة", categoryStatsEmpty: "العب مباراة وستظهر قوتك في كل فئة هنا.",
    titleBeginner: "مبتدئ", titleAmateur: "هاوٍ", titlePro: "محترف", titleExpert: "خبير", titleLegend: "أسطورة",
    questionsWord: "سؤال",
  },
  theme: { bg: "#0b1530", bg2: "#1d3375", card: "#16255c", accent: "#22357a", gold: "#e8b64c",
           gold2: "#f6d488", text: "#eef2ff", muted: "#a9b6d8", fontFamily: "Almarai", fontSize: 16 },
  sections: { leaderboard: true, training: true, friends: true, stats: true, history: true, how: true, categories: true, categoryStats: true },
  game: { questionsCount: 5, seconds: 15, startRating: 1200, kEarly: 40, kLate: 16, earlyGames: 20,
          stranger: true, friend: true, training: true, advanced: true,
          maintenance: false, maintenanceMsg: "الموقع في صيانة مؤقتة، عد بعد قليل 🙏" },
};
function mergeDefaults(target, defaults){
  for (const [k,v] of Object.entries(defaults)){
    if (v && typeof v==="object" && !Array.isArray(v)){ target[k]=mergeDefaults(target[k]||{}, v); }
    else if (target[k]===undefined) target[k]=v;
  } return target;
}
db.settings = mergeDefaults(db.settings||{}, JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
if (!Array.isArray(db.countries) || !db.countries.length) db.countries = JSON.parse(JSON.stringify(SEED_COUNTRIES));
if (!Array.isArray(db.questions) || !db.questions.length)
  db.questions = QUESTIONS.map((q,i)=>({ id:"q"+(i+1), ...q, enabled:true }));
if (!Array.isArray(db.categories) || !db.categories.length) db.categories = JSON.parse(JSON.stringify(SEED_CATEGORIES));
// ترقية لمرة واحدة (seedVersion<3): دمج الدول والفئات والأسئلة الجديدة دون مسح تعديلات الأدمن القائمة.
// الأسئلة القديمة بفئات لم تعد موجودة تُعاد تسمية فئتها فقط إن طابقت سؤالاً في البنك الجديد.
let seedUpgraded = false;
if ((db.seedVersion||0) < 3) { seedUpgraded = true;
  const haveC = new Set(db.countries.map(c=>c.code));
  for (const c of SEED_COUNTRIES) if (!haveC.has(c.code)) db.countries.push({ ...c, order: db.countries.length });
  const haveCat = new Set(db.categories.map(c=>c.name));
  for (const c of SEED_CATEGORIES) if (!haveCat.has(c.name)) db.categories.push({ ...c, order: db.categories.length });
  const bankByText = new Map(QUESTIONS.map(q=>[q.q, q]));
  for (const q of db.questions) { const b = bankByText.get(q.q); if (b) q.category = b.category; }
  const haveQ = new Set(db.questions.map(q=>q.q));
  for (const q of QUESTIONS) if (!haveQ.has(q.q)) db.questions.push({ id:"q"+crypto.randomBytes(9).toString("base64url"), ...q, enabled:true });
  if (!db.settings.theme.fontFamily || db.settings.theme.fontFamily === "system-ui") db.settings.theme.fontFamily = "Almarai";
  db.seedVersion = 3;
}
const S = () => db.settings;
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      const tmp = DATA_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.error("فشل حفظ قاعدة البيانات:", e.message); }
  }, 150);
}
setInterval(save, 30000).unref();
if (seedUpgraded) { try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE + ".tmp", JSON.stringify(db)); fs.renameSync(DATA_FILE + ".tmp", DATA_FILE); }
  catch (e) { console.error("فشل حفظ الترقية:", e.message); } }

// ---------- حالة حية في الذاكرة ----------
const queue = [];            // {playerId, mode, since}
const liveMatches = new Map(); // id -> match
const rateBuckets = new Map();

const id = () => crypto.randomBytes(9).toString("base64url");
const now = () => Date.now();
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function levelTitle(rating){
  const t = S().texts;
  if (rating >= 1700) return { icon:"👑", title:t.titleLegend };
  if (rating >= 1500) return { icon:"💎", title:t.titleExpert };
  if (rating >= 1350) return { icon:"🔥", title:t.titlePro };
  if (rating >= 1200) return { icon:"⭐", title:t.titleAmateur };
  return { icon:"🌱", title:t.titleBeginner };
}
function publicPlayer(p) {
  const c = countryByCode(p.country);
  return { id: p.id, name: p.name, country: p.country, countryName: c.name, flag: c.flag,
    rating: p.rating, games: p.games, wins: p.wins, losses: p.losses, draws: p.draws,
    correct: p.correct, answered: p.answered,
    accuracy: p.answered ? Math.round(100 * p.correct / p.answered) : 0, level: levelTitle(p.rating) };
}
function getOrCreatePlayer(token, name, country) {
  if (token && db.players[token]) {
    const p = db.players[token];
    if (name) p.name = name;
    if (country && db.countries.some(c=>c.code===country && c.enabled!==false)) p.country = country;
    save(); return p;
  }
  const p = { id: id(), token: token && /^[A-Za-z0-9_-]{16,80}$/.test(token) ? token : id() + id(),
    name: name || "لاعب", country: db.countries.some(c=>c.code===country && c.enabled!==false) ? country : "SA",
    rating: S().game.startRating, games: 0, wins: 0, losses: 0, draws: 0, correct: 0, answered: 0, createdAt: now() };
  db.players[p.token] = p; save(); return p;
}
const playerById = pid => Object.values(db.players).find(p => p.id === pid);

// ---------- منطق المباراة ----------
function pickQuestions(mode, category) {
  const n = S().game.questionsCount;
  let pool = db.questions.filter(q => q.enabled!==false && q.level === mode &&
    (!category || category==="all" || q.category===category));
  if (pool.length < n) { // فئة صغيرة: كمّل من بقية أسئلة نفس المستوى ثم من الكل
    const rest = shuffle(db.questions.filter(q => q.enabled!==false && q.level===mode && !pool.includes(q)));
    pool = [...pool, ...rest];
  }
  const src = pool.length >= n ? pool : db.questions.filter(q=>q.enabled!==false);
  return shuffle(src).slice(0, S().game.questionsCount).map(q => {
    const opts = shuffle(q.options.map((text, i) => ({ text, correct: i === q.answer })));
    return { q: q.q, category: q.category, options: opts.map(o => o.text),
             answer: opts.findIndex(o => o.correct) };
  });
}
function createMatch(type, mode, players, roomCode, category) {
  const m = { id: id(), type, mode, category: category || "all", roomCode: roomCode || null,
    players: players.map(p => ({ id: p.id, name: p.name, country: p.country,
      rating: p.rating, bot: !!p.bot })),
    questions: pickQuestions(mode, category), total: 0, qIndex: 0, phase: "question",
    qStartedAt: now(), revealAt: null, answers: {}, scores: {}, resignedBy: null,
    result: null, rematchVotes: [], createdAt: now() };
  m.total = m.questions.length;
  m.players.forEach(p => { m.answers[p.id] = {}; m.scores[p.id] = 0; });
  liveMatches.set(m.id, m);
  maybeBotAnswer(m);
  return m;
}
function maybeBotAnswer(m) {
  const bot = m.players.find(p => p.bot);
  if (!bot || m.phase !== "question") return;
  const q = m.questions[m.qIndex];
  const skill = m.mode === "advanced" ? 0.45 : 0.62;
  const choice = Math.random() < skill ? q.answer
    : shuffle([0,1,2,3].filter(i => i !== q.answer))[0];
  m.answers[bot.id][m.qIndex] = { choice, at: now() + 2000 + Math.random() * 6000 };
}
function advance(m) {
  if (m.phase === "finished") return;
  const t = now();
  if (m.phase === "question") {
    const answeredAll = m.players.every(p => {
      const a = m.answers[p.id][m.qIndex];
      return a && a.at <= t;
    });
    if (answeredAll || t - m.qStartedAt >= S().game.seconds * 1000) {
      m.phase = "reveal"; m.revealAt = t;
      const q = m.questions[m.qIndex];
      m.players.forEach(p => {
        const a = m.answers[p.id][m.qIndex];
        if (a && a.choice === q.answer) m.scores[p.id]++;
      });
    }
  } else if (m.phase === "reveal" && t - m.revealAt >= REVEAL_MS) {
    if (m.qIndex + 1 >= m.total) finishMatch(m);
    else { m.qIndex++; m.phase = "question"; m.qStartedAt = t; maybeBotAnswer(m); }
  }
}
function eloDelta(rating, oppRating, score, games) {
  const expected = 1 / (1 + Math.pow(10, (oppRating - rating) / 400));
  const k = games < S().game.earlyGames ? S().game.kEarly : S().game.kLate;
  let d = Math.round(k * (score - expected));
  if (score === 1 && d < 1) d = 1;
  return d;
}
function finishMatch(m) {
  if (m.phase === "finished") return;
  m.phase = "finished"; m.finishedAt = now();
  const [a, b] = m.players;
  let winnerId = null;
  if (m.resignedBy) winnerId = m.players.find(p => p.id !== m.resignedBy).id;
  else if (m.scores[a.id] !== m.scores[b.id]) winnerId = m.scores[a.id] > m.scores[b.id] ? a.id : b.id;
  const deltas = {};
  if (m.type === "stranger") {
    for (const p of m.players) {
      const opp = m.players.find(x => x.id !== p.id);
      const score = winnerId === null ? 0.5 : winnerId === p.id ? 1 : 0;
      const real = playerById(p.id);
      let d = eloDelta(p.rating, opp.rating, score, real ? real.games : 0);
      if (m.resignedBy === p.id && d < 0) d *= 2;         // الانسحاب يكلّف الضعف
      if (m.resignedBy === p.id && d >= 0) d = -2;
      deltas[p.id] = d;
      if (real) {
        real.rating += d; real.games++;
        if (winnerId === null) real.draws++; else if (winnerId === p.id) real.wins++; else real.losses++;
        m.questions.forEach((q, i) => {
          const ans = m.answers[p.id][i];
          real.answered++;
          if (ans && ans.choice === q.answer) real.correct++;
        });
      }
    }
  }
  m.result = { winnerId, scores: { ...m.scores }, deltas, resignedBy: m.resignedBy };
  db.matches.push({ id: m.id, type: m.type, mode: m.mode, category: m.category, roomCode: m.roomCode,
    finishedAt: m.finishedAt, winnerId, resignedBy: m.resignedBy,
    players: m.players.map(p => ({ id: p.id, name: p.name, country: p.country,
      score: m.scores[p.id], delta: deltas[p.id] || 0,
      correct: m.questions.filter((q, i) => m.answers[p.id][i]?.choice === q.answer).length,
      total: m.total,
      catStats: m.questions.reduce((acc,q,i)=>{ const r=acc[q.category]||={correct:0,total:0};
        r.total++; if (m.answers[p.id][i]?.choice===q.answer) r.correct++; return acc; }, {}) })) });
  if (db.matches.length > 20000) db.matches = db.matches.slice(-20000);
  if (m.roomCode && db.rooms[m.roomCode]) {
    db.rooms[m.roomCode].status = "finished";
    db.rooms[m.roomCode].lastMatchId = m.id;
  }
  save();
}
function matchState(m, meId) {
  advance(m);
  const t = now();
  const q = m.questions[m.qIndex];
  const reveal = m.phase === "reveal" || m.phase === "finished";
  const state = { id: m.id, type: m.type, mode: m.mode, category: m.category||"all", categoryIcon: m.category&&m.category!=="all"?categoryIcon(m.category):"🎲", seconds: S().game.seconds, phase: m.phase,
    qIndex: m.qIndex, total: m.total, roomCode: m.roomCode,
    secondsLeft: m.phase === "question"
      ? Math.max(0, Math.ceil(S().game.seconds - (t - m.qStartedAt) / 1000)) : 0,
    players: m.players.map(p => { const c = countryByCode(p.country);
      return { id: p.id, name: p.name, country: p.country, countryName: c.name, flag: c.flag,
        rating: p.rating, bot: p.bot, level: levelTitle(p.rating), score: m.scores[p.id], isMe: p.id === meId,
        answered: !!(m.answers[p.id][m.qIndex] && m.answers[p.id][m.qIndex].at <= t) }; }),
    question: m.phase === "finished" ? null : {
      text: q.q, category: q.category, categoryIcon: categoryIcon(q.category), options: q.options,
      myChoice: m.answers[meId]?.[m.qIndex]?.choice ?? null,
      ...(reveal ? { answer: q.answer,
        choices: Object.fromEntries(m.players.map(p => [p.id, m.answers[p.id][m.qIndex]?.choice ?? null])) } : {}),
    },
    result: m.phase === "finished" ? m.result : null,
    rematchVotes: m.rematchVotes,
    review: m.phase === "finished" ? m.questions.map((qq, i) => ({
      text: qq.q, category: qq.category, categoryIcon: categoryIcon(qq.category), options: qq.options, answer: qq.answer,
      choices: Object.fromEntries(m.players.map(p => [p.id, m.answers[p.id][i]?.choice ?? null])) })) : null,
  };
  return state;
}

// ---------- المطابقة ----------
function tryMatch(mode, category) {
  const waiting = queue.filter(e => e.mode === mode && (e.category||"all") === (category||"all"));
  if (waiting.length < 2) return null;
  const [first, ...rest] = waiting;
  const close = rest.filter(e => Math.abs(e.rating - first.rating) <= 200);
  let partner = close[0];
  if (!partner && now() - first.since > 8000) partner = rest[0];
  if (!partner) return null;
  for (const e of [first, partner]) queue.splice(queue.indexOf(e), 1);
  const p1 = playerById(first.playerId), p2 = playerById(partner.playerId);
  if (!p1 || !p2) return null;
  const m = createMatch("stranger", mode, [p1, p2], null, category);
  first.matchId = m.id; partner.matchId = m.id;
  matchedPlayers.set(p1.id, m.id); matchedPlayers.set(p2.id, m.id);
  return m;
}
const matchedPlayers = new Map();

// ---------- ترتيب الدول (من مباريات الغرباء الحقيقية فقط) ----------
function leaderboard(period) {
  const t = now(); const d = new Date(t);
  let from = 0;
  if (period === "week") { const day = (d.getUTCDay() + 6) % 7;
    from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day); }
  if (period === "season") from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const table = {};
  const row = code => table[code] ||= { code, rating: 1500, games: 0, wins: 0, losses: 0, draws: 0, correct: 0, total: 0 };
  const games = db.matches.filter(m => m.type === "stranger" && m.finishedAt >= from)
    .sort((x, y) => x.finishedAt - y.finishedAt);
  for (const m of games) {
    const [a, b] = m.players;
    if (a.country === b.country) { const r = row(a.country);
      r.games++; r.correct += a.correct + b.correct; r.total += a.total + b.total; continue; }
    const ra = row(a.country), rb = row(b.country);
    const scoreA = m.winnerId === null ? 0.5 : m.winnerId === a.id ? 1 : 0;
    const expA = 1 / (1 + Math.pow(10, (rb.rating - ra.rating) / 400));
    const k = 24;
    ra.rating += k * (scoreA - expA); rb.rating += k * ((1 - scoreA) - (1 - expA));
    for (const [r, p, s] of [[ra, a, scoreA], [rb, b, 1 - scoreA]]) {
      r.games++; r.correct += p.correct; r.total += p.total;
      if (s === 1) r.wins++; else if (s === 0) r.losses++; else r.draws++;
    }
  }
  return Object.values(table).map(r => { const c = countryByCode(r.code);
    return { ...r, rating: Math.round(r.rating), name: c?.name || r.code, flag: c?.flag || "🏳️",
      accuracy: r.total ? Math.round(100 * r.correct / r.total) : 0 }; })
    .sort((x, y) => y.rating - x.rating || y.games - x.games);
}

// ---------- HTTP ----------
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
  res.end(body);
}
function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", ch => { data += ch; if (data.length > limit) reject(new Error("too large")); });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}
function rateLimited(req) {
  const key = req.socket.remoteAddress || "?";
  const t = now();
  const b = rateBuckets.get(key) || { count: 0, reset: t + 60000 };
  if (t > b.reset) { b.count = 0; b.reset = t + 60000; }
  b.count++; rateBuckets.set(key, b);
  return b.count > 600; // الاستطلاع كل ثانية يحتاج هامشاً واسعاً
}
const cleanName = s => String(s || "").trim().replace(/[<>&"']/g, "").slice(0, 24) || "لاعب";
const cleanMode = m => (m === "advanced" && S().game.advanced ? "advanced" : "normal");
function playGuard(res, me, kind){
  if (me.banned){ send(res,403,{error:"حسابك محظور من اللعب"}); return false; }
  if (S().game.maintenance){ send(res,503,{error:S().game.maintenanceMsg}); return false; }
  if (kind && !S().game[kind]){ send(res,403,{error:"هذا الوضع متوقف حالياً"}); return false; }
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/healthz") return send(res, 200, { ok: true, players: Object.keys(db.players).length,
      matches: db.matches.length, queue: queue.length, uptime: Math.round(process.uptime()) });
    if (!p.startsWith("/api/")) return serveStatic(req, res, p);
    if (rateLimited(req)) return send(res, 429, { error: "طلبات كثيرة، انتظر قليلاً" });
    const body = req.method === "POST" ? await readBody(req, p.startsWith("/api/admin/") ? 10_000_000 : 20000) : {};
    const token = req.headers["x-token"] || body.token || "";
    const me = token ? db.players[token] : null;
    const needMe = () => { if (!me) { send(res, 401, { error: "سجّل اسمك ودولتك أولاً" }); return false; } return true; };

    if (p === "/api/config") return send(res, 200, { settings: S(), countries: enabledCountries(),
      categories: enabledCategories(), queueCount: queue.length });
    if (p === "/api/countries") return send(res, 200, { countries: enabledCountries() });
    if (p === "/api/player" && req.method === "POST") {
      const player = getOrCreatePlayer(token || body.token, cleanName(body.name), body.country);
      return send(res, 200, { token: player.token, player: publicPlayer(player) });
    }
    if (p === "/api/me") { if (!needMe()) return;
      const mine = db.matches.filter(m => m.players.some(x => x.id === me.id));
      const history = mine.slice(-20).reverse().map(m => ({ ...m,
        categoryIcon: m.category&&m.category!=="all"?categoryIcon(m.category):"🎲",
        players: m.players.map(x => { const c=countryByCode(x.country);
          return { ...x, flag:c.flag, countryName:c.name }; }) }));
      const agg = {};
      for (const m of mine) { const p = m.players.find(x=>x.id===me.id);
        for (const [cat,r] of Object.entries(p.catStats||{})) {
          const a = agg[cat] ||= { category:cat, icon:categoryIcon(cat), correct:0, total:0 };
          a.correct+=r.correct; a.total+=r.total; } }
      const categoryStats = Object.values(agg).map(a=>({ ...a,
        accuracy: a.total?Math.round(100*a.correct/a.total):0 }))
        .sort((x,y)=>y.accuracy-x.accuracy || y.total-x.total);
      return send(res, 200, { player: publicPlayer(me), history, categoryStats,
        strongestCategory: categoryStats.find(a=>a.total>=5) || categoryStats[0] || null,
        queueCount: queue.length }); }
    if (p === "/api/leaderboard") return send(res, 200,
      { period: url.searchParams.get("period") || "all",
        rows: leaderboard(url.searchParams.get("period") || "all") });

    if (p === "/api/queue/join" && req.method === "POST") { if (!needMe() || !playGuard(res,me,"stranger")) return;
      const mode = cleanMode(body.mode), category = cleanCategory(body.category);
      const qi = queue.findIndex(e => e.playerId === me.id);
      if (qi >= 0) queue.splice(qi, 1);
      queue.push({ playerId: me.id, mode, category, since: now(), rating: me.rating });
      matchedPlayers.delete(me.id);
      tryMatch(mode, category);
      return send(res, 200, queueStatus(me)); }
    if (p === "/api/queue/status") { if (!needMe()) return;
      const e = queue.find(x => x.playerId === me.id);
      if (e) tryMatch(e.mode, e.category);
      return send(res, 200, queueStatus(me)); }
    if (p === "/api/queue/cancel" && req.method === "POST") { if (!needMe()) return;
      const i = queue.findIndex(x => x.playerId === me.id);
      if (i >= 0) queue.splice(i, 1);
      return send(res, 200, { ok: true }); }

    if (p === "/api/training" && req.method === "POST") { if (!needMe() || !playGuard(res,me,"training")) return;
      const mode = cleanMode(body.mode);
      const botCountry = shuffle(enabledCountries().filter(c => c.code !== me.country))[0];
      const bot = { id: "bot-" + id(), name: "خصم التدريب", country: botCountry.code,
        rating: me.rating, bot: true };
      const m = createMatch("training", mode, [me, bot], null, cleanCategory(body.category));
      return send(res, 200, { matchId: m.id }); }

    if (p === "/api/rooms" && req.method === "POST") { if (!needMe() || !playGuard(res,me,"friend")) return;
      let code; const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      do { code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join(""); }
      while (db.rooms[code]);
      db.rooms[code] = { code, mode: cleanMode(body.mode), category: cleanCategory(body.category), hostId: me.id, guestId: null,
        status: "lobby", matchId: null, lastMatchId: null, createdAt: now() };
      save();
      return send(res, 200, { room: roomView(db.rooms[code], me) }); }
    if (p === "/api/rooms/join" && req.method === "POST") { if (!needMe() || !playGuard(res,me,"friend")) return;
      const code = String(body.code || "").trim().toUpperCase();
      const room = db.rooms[code];
      if (!room) return send(res, 404, { error: "رمز الغرفة غير موجود" });
      if (room.hostId === me.id) return send(res, 200, { room: roomView(room, me) });
      if (room.guestId && room.guestId !== me.id) return send(res, 409, { error: "الغرفة ممتلئة" });
      room.guestId = me.id; save();
      return send(res, 200, { room: roomView(room, me) }); }
    const roomMatch = p.match(/^\/api\/rooms\/([A-Z0-9]{6})(\/start|\/leave)?$/);
    if (roomMatch) { if (!needMe()) return;
      const room = db.rooms[roomMatch[1]];
      if (!room) return send(res, 404, { error: "رمز الغرفة غير موجود" });
      if (room.hostId !== me.id && room.guestId !== me.id)
        return send(res, 403, { error: "أنت لست في هذه الغرفة" });
      if (roomMatch[2] === "/start" && req.method === "POST") {
        if (room.hostId !== me.id) return send(res, 403, { error: "المضيف فقط يبدأ المباراة" });
        if (!room.guestId) return send(res, 409, { error: "بانتظار انضمام صديقك" });
        if (room.status === "playing" && liveMatches.has(room.matchId))
          return send(res, 200, { room: roomView(room, me) });
        const host = playerById(room.hostId), guest = playerById(room.guestId);
        const m = createMatch("friend", room.mode, [host, guest], room.code, room.category);
        room.status = "playing"; room.matchId = m.id; save();
      }
      if (roomMatch[2] === "/leave" && req.method === "POST") {
        if (room.hostId === me.id) delete db.rooms[room.code];
        else room.guestId = null;
        save(); return send(res, 200, { ok: true });
      }
      return send(res, 200, { room: roomView(room, me) }); }

    const mm = p.match(/^\/api\/match\/([\w-]+)(\/answer|\/resign|\/rematch)?$/);
    if (mm) { if (!needMe()) return;
      const m = liveMatches.get(mm[1]);
      if (!m) return send(res, 404, { error: "المباراة غير موجودة أو انتهت منذ زمن" });
      if (!m.players.some(x => x.id === me.id)) return send(res, 403, { error: "لست لاعباً في هذه المباراة" });
      advance(m);
      if (mm[2] === "/answer" && req.method === "POST") {
        const choice = Number(body.choice);
        if (m.phase !== "question") return send(res, 409, { error: "انتهى وقت هذا السؤال" });
        if (!Number.isInteger(choice) || choice < 0 || choice > 3)
          return send(res, 400, { error: "اختيار غير صالح" });
        if (m.answers[me.id][m.qIndex]) return send(res, 409, { error: "أجبت مسبقاً" });
        m.answers[me.id][m.qIndex] = { choice, at: now() };
        advance(m);
      }
      if (mm[2] === "/resign" && req.method === "POST" && m.phase !== "finished") {
        m.resignedBy = me.id; finishMatch(m);
      }
      if (mm[2] === "/rematch" && req.method === "POST") {
        if (m.phase !== "finished") return send(res, 409, { error: "المباراة لم تنتهِ بعد" });
        if (m.type === "training") {
          const bot = m.players.find(x => x.bot);
          const nm = createMatch("training", m.mode, [me, { ...bot, id: "bot-" + id() }], null, m.category);
          return send(res, 200, { matchId: nm.id });
        }
        if (m.type !== "friend") return send(res, 409, { error: "الإعادة متاحة في غرف الأصدقاء والتدريب فقط" });
        if (!m.rematchVotes.includes(me.id)) m.rematchVotes.push(me.id);
        const humans = m.players.filter(x => !x.bot);
        if (humans.every(x => m.rematchVotes.includes(x.id))) {
          const ps = humans.map(x => playerById(x.id));
          const nm = createMatch(m.type, m.mode, ps, m.roomCode, m.category);
          m.rematchMatchId = nm.id;
          if (m.roomCode && db.rooms[m.roomCode]) {
            db.rooms[m.roomCode].status = "playing";
            db.rooms[m.roomCode].matchId = nm.id; save();
          }
          return send(res, 200, { matchId: nm.id });
        }
        return send(res, 200, { waiting: true, votes: m.rematchVotes.length });
      }
      const st = matchState(m, me.id);
      if (m.rematchMatchId) st.rematchMatchId = m.rematchMatchId;
      return send(res, 200, { state: st }); }

    // ---------- لوحة الأدمن ----------
    if (p.startsWith("/api/admin/")) {
      if (!ADMIN_PASSWORD) return send(res, 503, { error: "لوحة الأدمن معطّلة: اضبط متغير البيئة ADMIN_PASSWORD أولاً" });
      if (p === "/api/admin/login" && req.method === "POST") {
        const given = crypto.createHash("sha256").update(String(body.password || "")).digest();
        const real = crypto.createHash("sha256").update(ADMIN_PASSWORD).digest();
        if (!crypto.timingSafeEqual(given, real)) return send(res, 401, { error: "كلمة المرور غير صحيحة" });
        const tok = id() + id();
        adminSessions.set(tok, now() + 12 * 3600e3);
        return send(res, 200, { token: tok });
      }
      const atok = req.headers["x-admin-session"] || "";
      if (!adminSessions.has(atok) || adminSessions.get(atok) < now()) {
        adminSessions.delete(atok);
        return send(res, 401, { error: "جلسة الأدمن منتهية، سجّل الدخول مجدداً" });
      }
      if (p === "/api/admin/logout" && req.method === "POST") { adminSessions.delete(atok); return send(res, 200, { ok: true }); }
      if (p === "/api/admin/state") {
        const today = new Date(); today.setUTCHours(0,0,0,0);
        return send(res, 200, { settings: S(),
          stats: { players: Object.keys(db.players).length, matches: db.matches.length,
            matchesToday: db.matches.filter(m => m.finishedAt >= today.getTime()).length,
            queue: queue.length, rooms: Object.keys(db.rooms).length,
            questions: db.questions.length, countries: db.countries.length, categories: db.categories.length } });
      }
      if (p === "/api/admin/settings" && req.method === "POST") {
        const inc = body.settings || {};
        const clean = (obj, schema) => { const out = {};
          for (const [k, type] of Object.entries(schema)) {
            if (obj[k] === undefined) continue;
            if (type === "s") out[k] = String(obj[k]).slice(0, 2000);
            else if (type === "b") out[k] = !!obj[k];
            else if (type === "n") { const n = Number(obj[k]); if (Number.isFinite(n)) out[k] = n; }
            else if (type === "c" && /^#[0-9a-fA-F]{6}$/.test(obj[k])) out[k] = obj[k];
          } return out; };
        if (inc.texts) Object.assign(S().texts, clean(inc.texts,
          Object.fromEntries(Object.keys(DEFAULT_SETTINGS.texts).map(k => [k, "s"]))));
        if (inc.theme) { const FONTS = ["Almarai","Rubik","Cairo","Tajawal","IBM Plex Sans Arabic"];
          if (inc.theme.fontFamily !== undefined && !FONTS.includes(inc.theme.fontFamily)) delete inc.theme.fontFamily;
          Object.assign(S().theme, clean(inc.theme,
          { bg:"c", bg2:"c", card:"c", accent:"c", gold:"c", gold2:"c", text:"c", muted:"c", fontFamily:"s", fontSize:"n" })); }
        if (inc.sections) Object.assign(S().sections, clean(inc.sections,
          Object.fromEntries(Object.keys(DEFAULT_SETTINGS.sections).map(k => [k, "b"]))));
        if (inc.game) { Object.assign(S().game, clean(inc.game,
          { questionsCount:"n", seconds:"n", startRating:"n", kEarly:"n", kLate:"n", earlyGames:"n",
            stranger:"b", friend:"b", training:"b", advanced:"b", maintenance:"b", maintenanceMsg:"s" }));
          const g = S().game;
          g.questionsCount = Math.min(20, Math.max(1, Math.round(g.questionsCount)));
          g.seconds = Math.min(120, Math.max(5, Math.round(g.seconds)));
        }
        save();
        return send(res, 200, { settings: S() });
      }
      const validQuestion = q => q && typeof q.q === "string" && q.q.trim() &&
        Array.isArray(q.options) && q.options.length === 4 && q.options.every(o => String(o).trim()) &&
        Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 3;
      const normQuestion = q => ({ q: String(q.q).slice(0, 500),
        options: q.options.map(o => String(o).slice(0, 200)), answer: q.answer,
        category: String(q.category || "عام").slice(0, 40),
        level: q.level === "advanced" ? "advanced" : "normal",
        enabled: q.enabled !== false });
      if (p === "/api/admin/questions" && req.method === "GET")
        return send(res, 200, { questions: db.questions });
      if (p === "/api/admin/questions" && req.method === "POST") {
        if (!validQuestion(body.question)) return send(res, 400, { error: "سؤال غير صالح: نص و4 خيارات وإجابة صحيحة مطلوبة" });
        const q = { id: "q" + id(), ...normQuestion(body.question) };
        db.questions.push(q); save();
        return send(res, 200, { question: q });
      }
      if (p === "/api/admin/questions/import" && req.method === "POST") {
        const list = Array.isArray(body.questions) ? body.questions : [];
        const good = list.filter(validQuestion).map(q => ({ id: "q" + id(), ...normQuestion(q) }));
        if (body.replace) db.questions = good; else db.questions.push(...good);
        save();
        return send(res, 200, { imported: good.length, skipped: list.length - good.length });
      }
      const qm = p.match(/^\/api\/admin\/questions\/([\w-]+)$/);
      if (qm && req.method === "POST") {
        const i = db.questions.findIndex(q => q.id === qm[1]);
        if (i < 0) return send(res, 404, { error: "السؤال غير موجود" });
        if (body.action === "delete") db.questions.splice(i, 1);
        else if (body.action === "toggle") db.questions[i].enabled = db.questions[i].enabled === false;
        else { if (!validQuestion(body.question)) return send(res, 400, { error: "سؤال غير صالح" });
          db.questions[i] = { id: qm[1], ...normQuestion(body.question) }; }
        save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/categories" && req.method === "GET")
        return send(res, 200, { categories: [...db.categories].sort((a,b)=>(a.order||0)-(b.order||0)),
          counts: categoryCounts() });
      if (p === "/api/admin/categories" && req.method === "POST") {
        const name = String(body.category?.name || "").trim().slice(0, 40);
        const icon = String(body.category?.icon || "❓").slice(0, 8);
        if (!name) return send(res, 400, { error: "اسم الفئة مطلوب" });
        if (db.categories.some(c => c.name === name)) return send(res, 409, { error: "الفئة موجودة مسبقاً" });
        const c = { name, icon, enabled: true, order: db.categories.length };
        db.categories.push(c); save();
        return send(res, 200, { category: c });
      }
      const catm = p.match(/^\/api\/admin\/categories\/(.+)$/);
      if (catm && req.method === "POST") {
        const name = decodeURIComponent(catm[1]);
        const i = db.categories.findIndex(c => c.name === name);
        if (i < 0) return send(res, 404, { error: "الفئة غير موجودة" });
        if (body.action === "delete") db.categories.splice(i, 1);
        else if (body.action === "toggle") db.categories[i].enabled = db.categories[i].enabled === false;
        else {
          const newName = String(body.category?.name || "").trim().slice(0, 40);
          if (body.category?.icon) db.categories[i].icon = String(body.category.icon).slice(0, 8);
          if (newName && newName !== name) {
            if (db.categories.some(c => c.name === newName)) return send(res, 409, { error: "الفئة موجودة مسبقاً" });
            db.categories[i].name = newName;
            db.questions.forEach(q => { if (q.category === name) q.category = newName; });
          }
        }
        save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/countries" && req.method === "GET")
        return send(res, 200, { countries: [...db.countries].sort((a,b)=>(a.order||0)-(b.order||0)) });
      if (p === "/api/admin/countries" && req.method === "POST") {
        const code = String(body.country?.code || "").trim().toUpperCase().slice(0, 3);
        const name = String(body.country?.name || "").trim().slice(0, 40);
        const flag = String(body.country?.flag || "🏳️").slice(0, 8);
        if (!code || !name) return send(res, 400, { error: "رمز الدولة واسمها مطلوبان" });
        if (db.countries.some(c => c.code === code)) return send(res, 409, { error: "رمز الدولة موجود مسبقاً" });
        const c = { code, name, flag, enabled: true, order: db.countries.length };
        db.countries.push(c); save();
        return send(res, 200, { country: c });
      }
      const cm = p.match(/^\/api\/admin\/countries\/([\w-]+)$/);
      if (cm && req.method === "POST") {
        const i = db.countries.findIndex(c => c.code === cm[1]);
        if (i < 0) return send(res, 404, { error: "الدولة غير موجودة" });
        if (body.action === "delete") db.countries.splice(i, 1);
        else if (body.action === "toggle") db.countries[i].enabled = db.countries[i].enabled === false;
        else if (body.action === "move") {
          const j = i + (body.dir === "up" ? -1 : 1);
          if (j >= 0 && j < db.countries.length) {
            const sorted = [...db.countries].sort((a,b)=>(a.order||0)-(b.order||0));
            const si = sorted.findIndex(c => c.code === cm[1]);
            const sj = si + (body.dir === "up" ? -1 : 1);
            if (sj >= 0 && sj < sorted.length) { [sorted[si], sorted[sj]] = [sorted[sj], sorted[si]];
              sorted.forEach((c, k) => c.order = k); db.countries = sorted; }
          }
        } else {
          if (body.country?.name) db.countries[i].name = String(body.country.name).slice(0, 40);
          if (body.country?.flag) db.countries[i].flag = String(body.country.flag).slice(0, 8);
        }
        save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/players")
        return send(res, 200, { players: Object.values(db.players)
          .map(pl => ({ ...publicPlayer(pl), banned: !!pl.banned, createdAt: pl.createdAt }))
          .sort((a,b) => b.rating - a.rating) });
      const pm = p.match(/^\/api\/admin\/players\/([\w-]+)$/);
      if (pm && req.method === "POST") {
        const entry = Object.entries(db.players).find(([, pl]) => pl.id === pm[1]);
        if (!entry) return send(res, 404, { error: "اللاعب غير موجود" });
        const [tok, pl] = entry;
        if (body.action === "delete") delete db.players[tok];
        else if (body.action === "ban") pl.banned = true;
        else if (body.action === "unban") pl.banned = false;
        else if (body.action === "rating") { const n = Number(body.rating);
          if (!Number.isFinite(n)) return send(res, 400, { error: "تصنيف غير صالح" });
          pl.rating = Math.round(n); }
        save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/matches")
        return send(res, 200, { matches: db.matches.slice(-100).reverse() });
      const dm = p.match(/^\/api\/admin\/matches\/([\w-]+)\/delete$/);
      if (dm && req.method === "POST") {
        db.matches = db.matches.filter(m => m.id !== dm[1]); save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/reset" && req.method === "POST") {
        if (body.scope === "leaderboard") {
          db.matches = db.matches.filter(m => m.type !== "stranger");
        } else if (body.scope === "season") {
          const d = new Date(); const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
          db.matches = db.matches.filter(m => !(m.type === "stranger" && m.finishedAt >= from));
        } else if (body.scope === "all") {
          if (body.confirm !== "تصفير شامل") return send(res, 400, { error: "اكتب «تصفير شامل» للتأكيد" });
          const keep = { settings: S(), countries: db.countries, questions: db.questions, categories: db.categories, seedVersion: db.seedVersion };
          db = { players: {}, matches: [], rooms: {}, ...keep };
          queue.length = 0; liveMatches.clear(); matchedPlayers.clear();
        } else return send(res, 400, { error: "نطاق تصفير غير معروف" });
        save();
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/backup")
        return send(res, 200, { exportedAt: new Date().toISOString(), data: db });
      if (p === "/api/admin/restore" && req.method === "POST") {
        const data = body.data?.data || body.data;
        if (!data || typeof data !== "object" || !data.players || !Array.isArray(data.matches))
          return send(res, 400, { error: "ملف نسخة احتياطية غير صالح" });
        db = { players: data.players, matches: data.matches, rooms: data.rooms || {},
          settings: mergeDefaults(data.settings || {}, JSON.parse(JSON.stringify(DEFAULT_SETTINGS))),
          countries: Array.isArray(data.countries) && data.countries.length ? data.countries : db.countries,
          categories: Array.isArray(data.categories) && data.categories.length ? data.categories : db.categories,
          seedVersion: data.seedVersion || db.seedVersion,
          questions: Array.isArray(data.questions) && data.questions.length ? data.questions : db.questions };
        queue.length = 0; liveMatches.clear(); matchedPlayers.clear();
        save();
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: "غير موجود" });
    }


    return send(res, 404, { error: "غير موجود" });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: "خطأ في الخادم" });
  }
});
function queueStatus(me) {
  const matchId = matchedPlayers.get(me.id);
  if (matchId && liveMatches.has(matchId)) return { matched: true, matchId };
  const e = queue.find(x => x.playerId === me.id);
  return { matched: false, waiting: !!e, category: e?.category||"all",
    categoryIcon: e&&e.category!=="all"?categoryIcon(e.category):"🎲",
    queueCount: queue.length,
    waitingCount: e ? queue.filter(x => x.mode === e.mode && (x.category||"all")===e.category).length : 0,
    waitedSeconds: e ? Math.floor((now() - e.since) / 1000) : 0 };
}
function roomView(room, me) {
  const view = pid => { const pl = pid && playerById(pid); if (!pl) return null;
    const c = countryByCode(pl.country); return { id: pl.id, name: pl.name, flag: c.flag, countryName: c.name }; };
  return { code: room.code, mode: room.mode, category: room.category||"all",
    categoryIcon: room.category&&room.category!=="all"?categoryIcon(room.category):"🎲", status: room.status,
    isHost: room.hostId === me.id, host: view(room.hostId), guest: view(room.guestId),
    matchId: room.status === "playing" ? room.matchId : null };
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".json": "application/json" };
function serveStatic(req, res, p) {
  const rel = p === "/" ? "index.html" : p === "/admin" ? "admin.html" : p.replace(/^\/+/, "");
  const file = path.join(__dirname, "public", rel);
  if (!file.startsWith(path.join(__dirname, "public")) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("غير موجود");
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; img-src 'self' data:" });
  fs.createReadStream(file).pipe(res);
}
// تنظيف دوري: غرف قديمة ومباريات منتهية من الذاكرة
setInterval(() => {
  const t = now();
  for (const [code, room] of Object.entries(db.rooms))
    if (t - room.createdAt > 24 * 3600e3 && room.status !== "playing") delete db.rooms[code];
  for (const [mid, m] of liveMatches)
    if (m.phase === "finished" && t - (m.finishedAt || t) > 3600e3) liveMatches.delete(mid);
  for (let i = queue.length - 1; i >= 0; i--)
    if (t - queue[i].since > 10 * 60e3) queue.splice(i, 1);
}, 60000).unref();

server.listen(PORT, () => console.log(`أذكى دولة يعمل على المنفذ ${PORT} — قاعدة البيانات: ${DATA_FILE}`));
