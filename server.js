const express = require('express'), Database = require('better-sqlite3');
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken');
const app = express(), db = new Database(process.env.DB_FILE || 'cakes.db');
const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
app.use(express.json()); app.use(express.static('public'));

db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, email TEXT UNIQUE, password TEXT, role TEXT DEFAULT 'customer');
CREATE TABLE IF NOT EXISTS flavors(id INTEGER PRIMARY KEY, name TEXT, price_per_kg INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS blocked_dates(date TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, code TEXT UNIQUE, user_id INTEGER, name TEXT, phone TEXT, address TEXT,
  delivery INTEGER, flavor TEXT, weight REAL, message TEXT, notes TEXT, date TEXT, slot TEXT, total INTEGER,
  status TEXT DEFAULT 'pending', payment_method TEXT, payment_status TEXT DEFAULT 'unpaid', created TEXT DEFAULT CURRENT_TIMESTAMP);
`);
if (!db.prepare('SELECT 1 FROM users').get()) {
  db.prepare('INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)').run('Admin', 'admin@cakes.lk', bcrypt.hashSync('admin123', 10), 'admin');
  const f = db.prepare('INSERT INTO flavors(name,price_per_kg) VALUES(?,?)');
  [['Chocolate Fudge', 4500], ['Vanilla Butter', 3800], ['Red Velvet', 5200], ['Biscuit Pudding', 4200], ['Ribbon Cake', 3500]].forEach(x => f.run(...x));
  const s = db.prepare('INSERT INTO settings VALUES(?,?)');
  [['capacity', '5'], ['delivery_fee', '500'], ['lead_days', '2']].forEach(x => s.run(...x));
}
const setting = k => +db.prepare('SELECT value FROM settings WHERE key=?').get(k).value;
const SLOTS = ['Morning (9-12)', 'Afternoon (12-4)', 'Evening (4-7)'], STATUSES = ['pending', 'confirmed', 'baking', 'ready', 'delivered', 'cancelled'];

const sign = u => jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: '7d' });
const auth = role => (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').slice(7), SECRET); } catch { return res.status(401).json({ error: 'Please log in' }); }
  if (role && req.user.role !== role) return res.status(403).json({ error: 'Forbidden' });
  next();
};
const need = (res, ...v) => v.every(Boolean) || (res.status(400).json({ error: 'Missing or invalid fields' }), false);

// ---- Auth
app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!need(res, name, email, password && password.length >= 6)) return;
  try {
    const r = db.prepare('INSERT INTO users(name,email,password) VALUES(?,?,?)').run(name, email.toLowerCase(), bcrypt.hashSync(password, 10));
    res.json({ token: sign({ id: r.lastInsertRowid, role: 'customer', name }), name, role: 'customer' });
  } catch { res.status(409).json({ error: 'Email already registered' }); }
});
app.post('/api/login', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((req.body.email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password)) return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ token: sign(u), name: u.name, role: u.role });
});

// ---- Public
app.get('/api/menu', (req, res) => res.json({
  flavors: db.prepare('SELECT id,name,price_per_kg FROM flavors WHERE active=1').all(),
  capacity: setting('capacity'), delivery_fee: setting('delivery_fee'), lead_days: setting('lead_days'), slots: SLOTS, weights: [0.5, 1, 1.5, 2, 3]
}));
const taken = d => db.prepare("SELECT COUNT(*) c FROM orders WHERE date=? AND status!='cancelled'").get(d).c;
app.get('/api/availability', (req, res) => {
  const d = req.query.date, blocked = !!db.prepare('SELECT 1 FROM blocked_dates WHERE date=?').get(d);
  res.json({ left: blocked ? 0 : Math.max(0, setting('capacity') - taken(d)), blocked });
});
app.get('/api/track/:code', (req, res) => {
  const o = db.prepare('SELECT code,flavor,weight,date,slot,total,status,payment_status FROM orders WHERE code=? AND phone=?').get(req.params.code.toUpperCase(), req.query.phone);
  o ? res.json(o) : res.status(404).json({ error: 'Order not found' });
});

// ---- Customer orders (capacity check + server-side pricing inside one transaction)
app.post('/api/orders', auth(), (req, res) => {
  const b = req.body, f = db.prepare('SELECT * FROM flavors WHERE id=? AND active=1').get(b.flavor_id);
  if (!need(res, f, b.name, /^[0-9+ ]{9,15}$/.test(b.phone || ''), b.date, SLOTS.includes(b.slot), +b.weight > 0, !b.delivery || b.address)) return;
  const min = new Date(Date.now() + setting('lead_days') * 864e5).toISOString().slice(0, 10);
  if (b.date < min) return res.status(400).json({ error: `Orders need at least ${setting('lead_days')} days notice` });
  const code = 'CK-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  const total = Math.round(f.price_per_kg * b.weight) + (b.delivery ? setting('delivery_fee') : 0);
  const place = db.transaction(() => {
    if (db.prepare('SELECT 1 FROM blocked_dates WHERE date=?').get(b.date) || taken(b.date) >= setting('capacity')) return null;
    db.prepare(`INSERT INTO orders(code,user_id,name,phone,address,delivery,flavor,weight,message,notes,date,slot,total,payment_method)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, req.user.id, b.name, b.phone, b.address || '', b.delivery ? 1 : 0, f.name, b.weight,
      b.message || '', b.notes || '', b.date, b.slot, total, b.payment_method === 'bank' ? 'bank' : 'cod');
    return true;
  })();
  place ? res.json({ code, total }) : res.status(409).json({ error: 'That date is fully booked. Please pick another.' });
});
app.get('/api/orders/mine', auth(), (req, res) =>
  res.json(db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(req.user.id)));

// ---- Admin
const admin = auth('admin');
app.get('/api/admin/orders', admin, (req, res) => res.json(db.prepare('SELECT * FROM orders ORDER BY date, id').all()));
app.patch('/api/admin/orders/:id', admin, (req, res) => {
  const { status, payment_status } = req.body;
  if (status && !STATUSES.includes(status)) return res.status(400).json({ error: 'Bad status' });
  db.prepare('UPDATE orders SET status=COALESCE(?,status), payment_status=COALESCE(?,payment_status) WHERE id=?').run(status || null, payment_status || null, req.params.id);
  res.json({ ok: true });
});
app.get('/api/admin/stats', admin, (req, res) => res.json({
  orders: db.prepare('SELECT COUNT(*) c FROM orders').get().c,
  pending: db.prepare("SELECT COUNT(*) c FROM orders WHERE status='pending'").get().c,
  revenue: db.prepare("SELECT COALESCE(SUM(total),0) s FROM orders WHERE status!='cancelled'").get().s,
  customers: db.prepare("SELECT COUNT(*) c FROM users WHERE role='customer'").get().c,
  upcoming: db.prepare("SELECT date, COUNT(*) n FROM orders WHERE date>=date('now') AND status!='cancelled' GROUP BY date ORDER BY date LIMIT 7").all(),
  top: db.prepare("SELECT flavor, COUNT(*) n FROM orders WHERE status!='cancelled' GROUP BY flavor ORDER BY n DESC LIMIT 5").all(),
  settings: { capacity: setting('capacity'), delivery_fee: setting('delivery_fee'), lead_days: setting('lead_days') },
  blocked: db.prepare('SELECT date FROM blocked_dates').all().map(r => r.date)
}));
app.get('/api/admin/flavors', admin, (req, res) => res.json(db.prepare('SELECT * FROM flavors').all()));
app.post('/api/admin/flavors', admin, (req, res) => {
  if (!need(res, req.body.name, +req.body.price_per_kg > 0)) return;
  db.prepare('INSERT INTO flavors(name,price_per_kg) VALUES(?,?)').run(req.body.name, +req.body.price_per_kg); res.json({ ok: true });
});
app.put('/api/admin/flavors/:id', admin, (req, res) => {
  db.prepare('UPDATE flavors SET price_per_kg=?, active=? WHERE id=?').run(+req.body.price_per_kg, req.body.active ? 1 : 0, req.params.id); res.json({ ok: true });
});
app.put('/api/admin/settings', admin, (req, res) => {
  for (const k of ['capacity', 'delivery_fee', 'lead_days']) if (req.body[k] !== undefined) db.prepare('UPDATE settings SET value=? WHERE key=?').run(String(+req.body[k]), k);
  res.json({ ok: true });
});
app.post('/api/admin/blocked', admin, (req, res) => { db.prepare('INSERT OR IGNORE INTO blocked_dates VALUES(?)').run(req.body.date); res.json({ ok: true }); });
app.delete('/api/admin/blocked/:date', admin, (req, res) => { db.prepare('DELETE FROM blocked_dates WHERE date=?').run(req.params.date); res.json({ ok: true }); });

app.listen(process.env.PORT || 3000, () => console.log('Running on http://localhost:' + (process.env.PORT || 3000)));
