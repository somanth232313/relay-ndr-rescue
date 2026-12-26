import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

// A locally blocked contact can still need an opt-out receipt from the TMS.
const priority = c => c.job?.action.type==='opt_out' ? 3 :
  c.job || c.interrupted ? 2 : c.status==='human' ? 1 : 0

export class Store {
  constructor(file, key) {
    this.key = key
    this.summaries = new Map()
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
      CREATE INDEX IF NOT EXISTS contacts ON cases(scope,contact);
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
    // Backfill from sealed transcripts once for databases created by the first pilot.
    const columns=this.db.prepare('PRAGMA table_info(cases)').all().map(x=>x.name)
    if (!columns.includes('priority')) {
      this.transaction(()=>{
        if(!columns.includes('contacted'))
          this.db.exec('ALTER TABLE cases ADD COLUMN contacted INTEGER; ALTER TABLE cases ADD COLUMN delay INTEGER')
        this.db.exec('ALTER TABLE cases ADD COLUMN priority INTEGER')
        const update=this.db.prepare('UPDATE cases SET contacted=?,delay=?,priority=? WHERE id=?')
        for(const row of this.db.prepare('SELECT id,payload FROM cases').all()) {
          const c=this.open(row)
          update.run(Number(c.opening.length>0),this.delay(c),priority(c),c.id)
        }
      })
    }
    this.saveCase = this.db.prepare(`INSERT INTO cases (id,scope,ndr,awb,contact,status,brand,reason,city,
      created,updated,duration,due,outcome,payload,contacted,delay,priority)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,updated=excluded.updated,
      duration=excluded.duration,due=excluded.due,outcome=excluded.outcome,payload=excluded.payload,
      priority=excluded.priority`)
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
    this.summaries.delete(c.scope)
    this.saveCase.run(c.id,c.scope,e.ndr_id,e.awb,c.contact,c.status,e.brand,e.reason_code,
      e.address.city,c.created,c.updated,c.duration ?? null,c.due ?? null,c.outcome ?? null,this.seal(c),
      Number(c.opening.length>0),this.delay(c),priority(c))
  }

  delay(c) {
    const elapsed=c.created-Date.parse(c.event.attempted_at)
    return Number.isFinite(elapsed) && elapsed>=0 ? elapsed : null
  }

  shipment(scope,awb,except='') {
    return this.db.prepare('SELECT id,payload FROM cases WHERE scope=? AND awb=? AND id<>? ORDER BY created,rowid')
      .all(scope,awb,except).map(row=>this.open(row))
  }

  get(id) { return this.open(this.db.prepare('SELECT id,payload FROM cases WHERE id=?').get(id)) }
  byEvent(scope, ndr) {
    return this.open(this.db.prepare('SELECT id,payload FROM cases WHERE scope=? AND ndr=?').get(scope,ndr))
  }
  blocked(c) {
    return !!this.db.prepare('SELECT 1 FROM blocked WHERE scope=? AND contact=?').get(c.scope,c.contact)
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  optOut(c,suppress) {
    this.transaction(()=>{
      this.db.prepare('INSERT OR IGNORE INTO blocked VALUES (?,?)').run(c.scope,c.contact)
      const others=this.db.prepare(`SELECT id,payload FROM cases WHERE scope=? AND contact=?
        AND id<>? AND status IN ('waiting','human','failed')`).all(c.scope,c.contact,c.id)
      for(const row of others) {
        const sibling=this.open(row)
        sibling.updated=c.updated
        suppress(sibling)
        this.save(sibling)
      }
      this.save(c)
    })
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
    const attention=params.status==='attention'
    for (const k of ['brand','reason','status']) {
      if (k==='status' && attention) filters.push('priority>0')
      else if (params[k] && params[k] !== 'all') { filters.push(k+'=?'); args.push(params[k]) }
    }
    if (params.q) {
      filters.push("instr(lower(awb||' '||brand||' '||city||' '||reason),?)>0")
      args.push(params.q.trim().toLowerCase())
    }
    const where = ' FROM cases WHERE '+filters.join(' AND ')
    const total = this.db.prepare('SELECT count(*) AS n'+where).get(...args).n
    const order=attention?'priority DESC,updated ASC,rowid ASC':'updated DESC,rowid DESC'
    const rows = this.db.prepare('SELECT id,payload'+where+' ORDER BY '+order+' LIMIT ? OFFSET ?')
      .all(...args, Math.min(200,Math.max(1,parseInt(params.limit)||100)), Math.max(0,parseInt(params.offset)||0))
    return {total, items:rows.map(row=>this.open(row)), ...this.summary(scope)}
  }
  // Filters only change the inbox page. Share the workspace totals across
  // repeated browser refreshes until the single writer changes a case.
  summary(scope) {
    if (this.summaries.has(scope)) return this.summaries.get(scope)
    const all = this.db.prepare('SELECT reason,brand,status,duration,outcome,contacted,delay,priority FROM cases WHERE scope=?').all(scope)
    const times = all.filter(c => c.duration!=null).map(c=>c.duration+(c.delay??0)).sort((a,b)=>a-b)
    const n = times.length
    const rescued = all.filter(c=>['reattempt','address_update','prepaid'].includes(c.outcome)).length
    const contacted = all.filter(c=>c.contacted).length
    const timed = all.filter(c=>c.contacted && c.delay!=null)
    const unique = k=>[...new Set(all.map(c=>c[k]))].sort()
    const result={brands:unique('brand'), reasons:unique('reason'),
      metrics:{contacted, resolved:n, rescued, rescuedPct: Math.round(1000*rescued/(contacted||1))/10,
        attention:all.filter(c=>c.priority>0).length,
        timed:timed.length,onTime:timed.filter(c=>c.delay<=1800000).length,
        medianMinutes:n ? Math.round((times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/120000) : 0,
        waiting:all.filter(c=>c.status==='waiting').length, human:all.filter(c=>c.status==='human').length}}
    if (this.summaries.size>=32) this.summaries.delete(this.summaries.keys().next().value)
    this.summaries.set(scope,result)
    return result
  }
  close() { this.db.close() }
}
