// SpeakUp bildirim göndericisi: GitHub Actions her 15 dakikada çalıştırır.
import admin from 'firebase-admin';
const sa = JSON.parse(process.env.FIREBASE_SA);
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore(), fcm = admin.messaging();
const SITE = 'https://speakup-tr.github.io/';
const REMIND_HOUR = 21; // İstanbul saati
const pad = n => String(n).padStart(2, '0');
const ist = new Date(Date.now() + 3 * 3600e3);
const today = `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
const hour = ist.getUTCHours();

const cfgRef = db.doc('config/notify');
const cfg = (await cfgRef.get()).data() || {};
const students = (await db.collection('students').get()).docs.filter(d => d.data().fcm);
console.log('bildirim açık öğrenci:', students.length, '| saat:', hour, '| gün:', today);

async function send(docs, title, body) {
  let ok = 0;
  for (const d of docs) {
    try {
      await fcm.send({ token: d.data().fcm, data: { title, body, url: SITE },
        webpush: { headers: { Urgency: 'high', TTL: '43200' }, fcmOptions: { link: SITE } } });
      ok++;
    } catch (e) {
      const c = e.errorInfo?.code || e.code || '';
      console.log('hata', d.id, c);
      if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(c))
        await d.ref.update({ fcm: admin.firestore.FieldValue.delete() });
    }
  }
  return ok;
}

// 1) Yeni duyurular
const since = cfg.lastAnn ? cfg.lastAnn.toDate() : new Date(Date.now() - 20 * 60e3);
const anns = (await db.collection('announcements').where('ts', '>', since).orderBy('ts').get()).docs;
let lastAnn = cfg.lastAnn || admin.firestore.Timestamp.fromDate(since);
for (const a of anns) {
  const t = String(a.data().text || '').slice(0, 180), to = a.data().to;
  const n = to ? await send(students.filter(d => d.id === to), '📌 Sana özel ödev', t)
               : await send(students, '📢 Öğretmeninden duyuru', t);
  console.log('duyuru gönderildi:', n);
  lastAnn = a.data().ts;
}

// 1b) Yeni sınavlar
const exSince = cfg.lastExam ? cfg.lastExam.toDate() : new Date(Date.now() - 20 * 60e3);
let lastExam = cfg.lastExam || admin.firestore.Timestamp.fromDate(exSince);
try {
  const exs = (await db.collection('exams').where('ts', '>', exSince).orderBy('ts').get()).docs;
  for (const x of exs) {
    if (x.data().active === false) { lastExam = x.data().ts; continue; }
    const n = await send(students, '📝 Yeni sınav: ' + String(x.data().title || '').slice(0, 60), 'Öğretmenin yeni bir sınav paylaştı. Hemen çöz!');
    console.log('sınav bildirimi:', n);
    lastExam = x.data().ts;
  }
} catch (e) { console.log('sınav kontrolü atlandı:', e.code || e.message); }

// 2) Akşam 21:00 hatırlatması: bugün dersini bitirmeyenlere
let lastRemind = cfg.lastRemind || '';
if (hour >= REMIND_HOUR && lastRemind !== today) {
  const lazy = students.filter(d => d.data().last !== today);
  const n = await send(lazy, '🔥 Bugün henüz çalışmadın!',
    'Günlük dersin seni bekliyor. 15 dakika ayır, serini kaybetme 💪');
  console.log('hatırlatma gönderildi:', n);
  lastRemind = today;
}
await cfgRef.set({ lastAnn, lastExam, lastRemind, runAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
process.exit(0);
