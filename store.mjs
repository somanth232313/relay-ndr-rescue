import { DatabaseSync } from 'node:sqlite'
import {Records,priority,metrics,defaultPolicy} from './records.mjs'

export class Store extends Records {
  constructor(file, key) {
    super(key)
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
    // Recompute the queue once when the ranking changes, including on an old pilot DB.
    const columns=this.db.prepare('PRAGMA table_info(cases)').all().map(x=>x.name)
    if (!columns.includes('priority') || !this.db.prepare("SELECT 1 FROM meta WHERE k='queue-v2'").get()) {
      this.transaction(()=>{
        if(!columns.includes('contacted'))
          this.db.exec('ALTER TABLE cases ADD COLUMN contacted INTEGER; ALTER TABLE cases ADD COLUMN delay INTEGER')
        if(!columns.includes('priority')) this.db.exec('ALTER TABLE cases ADD COLUMN priority INTEGER')
        const update=this.db.prepare('UPDATE cases SET contacted=?,delay=?,priority=? WHERE id=?')
        for(const row of this.db.prepare('SELECT id,payload FROM cases').all()) {
          const c=this.open(row)
          update.run(Number(c.opening.length>0),this.delay(c),priority(c),c.id)
        }
        this.db.exec("INSERT OR REPLACE INTO meta VALUES ('queue-v2','1')")
      })
    }
    this.saveCase = this.db.prepare(`INSERT INTO cases (id,scope,ndr,awb,contact,status,brand,reason,city,
      created,updated,duration,due,outcome,payload,contacted,delay,priority)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,updated=excluded.updated,
      duration=excluded.duration,due=excluded.due,outcome=excluded.outcome,payload=excluded.payload,
      priority=excluded.priority`)
  }

  save(c) {
    const e = c.event
    this.summaries.delete(c.scope)
    this.saveCase.run(c.id,c.scope,e.ndr_id,e.awb,c.contact,c.status,e.brand,e.reason_code,
      e.address.city,c.created,c.updated,c.duration ?? null,c.due ?? null,c.outcome ?? null,this.seal(c),
      Number(c.opening.length>0),this.delay(c),priority(c))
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
    return row ? JSON.parse(row.config) : defaultPolicy()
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
    const result=metrics(all)
    if (this.summaries.size>=32) this.summaries.delete(this.summaries.keys().next().value)
    this.summaries.set(scope,result)
    return result
  }
  caseScope(id) {
    return this.db.prepare('SELECT scope,awb FROM cases WHERE id=?').get(id)
  }
  count(scope) { return this.db.prepare('SELECT count(*) n FROM cases WHERE scope=?').get(scope).n }
  demoWrite(id,type) {
    this.db.exec('CREATE TABLE IF NOT EXISTS demo_writes(id TEXT PRIMARY KEY, action TEXT)')
    return this.db.prepare('INSERT OR IGNORE INTO demo_writes VALUES (?,?)').run(id,type).changes
  }
  demoReceipt(id) {
    return this.db.prepare('SELECT action FROM demo_writes WHERE id=?').get(id)?.action
  }
  close() { this.db.close() }
}
