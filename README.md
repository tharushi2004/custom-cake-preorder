# 🎂 Sweet Pre-Orders: Custom Cake Pre-Order Platform

## Features
- Cake builder: flavor, weight, message on cake, design notes, live price
- **Capacity-based scheduling**: daily order limit, blocked holidays, lead-time rule, enforced atomically in a DB transaction (no double-booking)
- Server-side pricing (client can't tamper with totals)
- JWT auth with bcrypt-hashed passwords, role-based access (customer / admin)
- Pickup or delivery, COD or bank-transfer payment tracking
- Public order tracking (code + phone), "My orders" for customers
- Admin dashboard: stats, order status pipeline, payment status, flavors/pricing, capacity, delivery fee, blocked dates

## Run
```
npm install
npm start        # http://localhost:3000
```
Admin: `admin@cakes.lk` / `admin123` (change it, and set `JWT_SECRET` in production).
Admin panel: `/admin.html`

## Stack
Node.js, Express, SQLite (better-sqlite3), vanilla JS frontend, JWT.

## Deploy
Render/Railway/Fly.io: build `npm install`, start `npm start`, set `JWT_SECRET`, attach a persistent disk and set `DB_FILE=/data/cakes.db`.

## Next steps
Email/WhatsApp notifications, bank-slip image upload, reference photo upload, PayHere sandbox, Playwright tests, migrate to PostgreSQL + Next.js/TypeScript.
