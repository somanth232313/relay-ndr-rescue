import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

export class Store {
  constructor(file, key) {
    this.key = key
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=4000;
      CREATE TABLE IF NOT EXISTS cases(
        id TEXT PRIMARY KEY, scope TEXT, ndr TEXT, awb TEXT, contact TEXT,
        status TEXT, brand TEXT, reason TEXT, city TEXT,
        created INTEGER, updated INTEGER, duration INTEGER, due INTEGER,
        outcome TEXT, payload BLOB, UNIQUE(scope,ndr)
      );
      CREATE INDEX IF NOT EXISTS queue ON cases(scope,updated DESC);
      CREATE INDEX IF NOT EXISTS timers ON cases(due) WHERE due IS NOT NULL;
      CREATE INDEX IF NOT EXISTS shipments ON cases(scope,awb);
      CREATE TABLE IF NOT EXISTS blocked(scope TEXT, contact TEXT, PRIMARY KEY(scope,contact));
      CREATE TABLE IF NOT EXISTS policies(scope TEXT, brand TEXT, config TEXT, PRIMARY KEY(scope,brand));
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    `)
    const fingerprint = this.hash('verify-store-key')
    this.db.prepare("INSERT OR IGNORE INTO meta VALUES('check',?)").run(fingerprint)
    if (this.db.prepare("SELECT v FROM meta WHERE k='check'").get().v !== fingerprint) {
      this.close()
      throw new Error('Wrong data encryption key')
    }
    this.saveCase = this.db.prepare(`INSERT INTO cases VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,updated=excluded.updated,
      duration=excluded.duration,due=excluded.due,outcome=excluded.outcome,payload=excluded.payload`)
  }

  hash(...parts) {
    return createHmac('sha256', this.key).update(JSON.stringify(parts)).digest('hex')
  }

  seal(c) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(c.id))
    const body = cipher.update(JSON.stringify(c))
    return Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()])
  }

  open(row) {
    if (!row) return null
    const b = row.payload
    const cipher = createDecipheriv('aes-256-gcm', this.key, b.slice(0,12))
    cipher.setAAD(Buffer.from(row.id))
    cipher.setAuthTag(b.slice(-16))
    return JSON.parse(Buffer.concat([cipher.update(b.slice(12,-16)), cipher.final()]))
  }

  save(c) {
    const e = c.event
    this.saveCase.run(c.id,c.scope,e.ndr_id,e.awb,c.contact,c.status,e.brand,e.reason_code,
      e.address.city,c.created,c.updated,c.duration ?? null,c.due ?? null,c.outcome ?? null,this.seal(c))
  }

  get(id) { return this.open(this.db.prepare('SELECT id,payload FROM cases WHERE id=?').get(id)) }
  byEvent(scope, ndr) {
    return this.open(this.db.prepare('SELECT id,payload FROM cases WHERE scope=? AND ndr=?').get(scope,ndr))
  }
  blocked(c) {
    return !!this.db.prepare('SELECT 1 FROM blocked WHERE scope=? AND contact=?').get(c.scope,c.contact)
  }
  optOut(c) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('INSERT OR IGNORE INTO blocked VALUES (?,?)').run(c.scope,c.contact)
      this.save(c)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  policy(c, value) {
    const args = [c.scope,c.event.brand]
    if (value) this.db.prepare('INSERT OR REPLACE INTO policies VALUES(?,?,?)').run(...args,JSON.stringify(value))
    const row = this.db.prepare('SELECT config FROM policies WHERE scope=? AND brand=?').get(...args)
    return row ? JSON.parse(row.config) : {tone:'friendly', languages:['en','hi','hinglish','ta'],
      allowedActions:['reattempt','address_update','prepaid','rto']}
  }
  due(now) {
    return this.db.prepare('SELECT id FROM cases WHERE due<=? ORDER BY due LIMIT 200').all(now)
  }
  query(scope, params) {
    const args = [scope]
    const filters = ['scope=?']
    for (const k of ['brand','reason','status']) {
      if (params[k] && params[k] !== 'all') { filters.push(k+'=?'); args.push(params[k]) }
    }
    if (params.q) {
      filters.push("instr(lower(awb||' '||brand||' '||city||' '||reason),?)>0")
      args.push(params.q.trim().toLowerCase())
    }
    const where = ' FROM cases WHERE '+filters.join(' AND ')
    const total = this.db.prepare('SELECT count(*) AS n'+where).get(...args).n
    const rows = this.db.prepare('SELECT id,payload'+where+' ORDER BY updated DESC,rowid DESC LIMIT ? OFFSET ?')
      .all(...args, Math.min(200,Math.max(1,parseInt(params.limit)||100)), Math.max(0,parseInt(params.offset)||0))
    const all = this.db.prepare('SELECT reason,brand,status,duration,outcome FROM cases WHERE scope=?').all(scope)
    const times = all.filter(c => c.duration!=null).map(c=>c.duration).sort((a,b)=>a-b)
    const n = times.length
    const rescued = all.filter(c=>['reattempt','address_update','prepaid'].includes(c.outcome)).length
    const contacted = all.filter(c=>c.status!=='suppressed').length
    const unique = k=>[...new Set(all.map(c=>c[k]))].sort()
    return {total, items:rows.map(row=>this.open(row)), brands:unique('brand'), reasons:unique('reason'),
      metrics:{contacted, resolved:n, rescued, rescuedPct: Math.round(1000*rescued/(contacted||1))/10,
        medianMinutes:n ? Math.round((times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/120000) : 0,
        waiting:all.filter(c=>c.status==='waiting').length, human:all.filter(c=>c.status==='human').length}}
  }
  close() { this.db.close() }
}
