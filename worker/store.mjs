// One sealed snapshot per small training or evaluation workspace. Write leases
// serialize requests across isolates. The 2,000-case polling desk uses SQLite.
import {randomUUID} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {Records,defaultPolicy,metrics,priority} from '../records.mjs'
import {requireThat} from '../engine.mjs'

export class Workspace extends Records {
  constructor(db,key) {
    super(key)
    this.db=db
    this.rows=new Map()
    this.commands=new Map()
    this.blocks=new Set()
    this.rules=new Map()
    this.bucket={times:[],cooldown:0}
    this.newIds=new Set()
  }
  async load({id,scope,write=false,seed=false}) {
    if(id) {
      const route=await this.db.prepare('SELECT scope FROM route WHERE id=?').bind(id).first()
      requireThat(route,404,'Unknown conversation')
      scope=route.scope
    }
    this.scope=scope
    let row
    if(!write) {
      row=await this.db.prepare('SELECT payload,due FROM workspace WHERE scope=?').bind(scope).first()
      write=(!row?.payload && seed)||(row?.due!=null && row.due<=Date.now())
    }
    if(write) {
      const owner=randomUUID()
      const claim=this.db.prepare(`INSERT INTO workspace(scope,owner,until_ms) VALUES(?,?,?)
        ON CONFLICT(scope) DO UPDATE SET owner=excluded.owner,until_ms=excluded.until_ms
        WHERE workspace.until_ms<=? RETURNING payload`)
      for(let i=0;i<12;i++) {
        const now=Date.now()
        row=await claim.bind(scope,owner,now+240000,now).first()
        if(row) break
        await new Promise(resolve=>setTimeout(resolve,Math.min(600,50*(i+1))))
      }
      requireThat(row,503,'Workspace is processing a change. Please retry shortly.')
      this.owner=owner
    }
    if(row?.payload) {
      const doc=this.open({id:scope,payload:Buffer.from(row.payload)})
      this.rows=new Map(doc.rows)
      // Older snapshots held only keys. Preserve deduplication without inventing a receipt.
      this.commands=new Map((doc.commands??[]).map(entry=>Array.isArray(entry)?entry:[entry,null]))
      this.blocks=new Set(doc.blocks)
      this.rules=new Map(doc.rules)
      Object.assign(this.bucket,doc.bucket)
    }
  }
  async checkpoint(release=false) {
    if(!this.owner) return
    const payload=this.seal({id:this.scope,rows:[...this.rows],commands:[...this.commands],
      blocks:[...this.blocks],rules:[...this.rules],bucket:this.bucket})
    // Leave headroom for the courier response after the initial durable checkpoint.
    requireThat(payload.length<(release?1900000:1750000),507,'Workspace capacity reached.')
    const due=this.due(Infinity)[0]?.due??null
    const statements=[]
    for(const id of this.newIds) statements.push(this.db.prepare(`INSERT INTO route (id,scope)
      SELECT ?,scope FROM workspace WHERE scope=? AND owner=?`).bind(id,this.scope,this.owner))
    statements.push(this.db.prepare(`UPDATE workspace SET payload=?,due=?,owner=?,until_ms=?
      WHERE scope=? AND owner=?`).bind(new Uint8Array(payload),due,release?null:this.owner,
        release?0:Date.now()+240000,this.scope,this.owner))
    const results=await this.db.batch(statements)
    requireThat(results.at(-1)?.meta.changes===1,503,'Workspace changed. Refresh and try again.')
    this.newIds.clear()
    if(release) this.owner=null
  }
  // A failed lookup still consumes quota. Merge only its budget into the
  // last committed snapshot so a failed request cannot publish partial edits.
  async saveBudget() {
    if(!this.owner || !this.scope.startsWith('tms:')) return
    const row=await this.db.prepare('SELECT payload FROM workspace WHERE scope=? AND owner=?')
      .bind(this.scope,this.owner).first()
    requireThat(row,503,'Workspace changed. Refresh and try again.')
    const doc=row.payload?this.open({id:this.scope,payload:Buffer.from(row.payload)}):{id:this.scope}
    if(JSON.stringify(doc.bucket)===JSON.stringify(this.bucket)) return
    const payload=this.seal({...doc,bucket:this.bucket})
    const result=await this.db.prepare('UPDATE workspace SET payload=?,owner=NULL,until_ms=0 WHERE scope=? AND owner=?')
      .bind(new Uint8Array(payload),this.scope,this.owner).run()
    requireThat(result.meta.changes===1,503,'Workspace changed. Refresh and try again.')
    this.owner=null
  }
  async unlock() {
    if(this.owner) await this.db.prepare('UPDATE workspace SET owner=NULL,until_ms=0 WHERE scope=? AND owner=?')
      .bind(this.scope,this.owner).run()
    this.owner=null
  }
  all() { return [...this.rows.values()] }
  count(scope) { return scope===this.scope?this.rows.size:0 }
  byEvent(scope,ndr) { return structuredClone(this.all().find(c=>c.scope===scope&&c.event.ndr_id===ndr)) }
  caseScope(id) {
    const c=this.rows.get(id)
    return c && {scope:c.scope,awb:c.event.awb}
  }
  get(id) { return structuredClone(this.rows.get(id)) }
  save(c) {
    requireThat(this.owner && c.scope===this.scope,409,'Please refresh the workspace.')
    if(!this.rows.has(c.id)) this.newIds.add(c.id)
    this.rows.set(c.id,structuredClone(c))
  }
  shipment(scope,awb,except) {
    return structuredClone(this.all().filter(c=>c.scope===scope&&c.event.awb===awb&&c.id!==except))
  }
  // The entire snapshot is committed in one D1 batch, or discarded on error.
  transaction(fn) { fn() }
  blocked(c) { return this.blocks.has(c.contact) }
  optOut(c,suppress) {
    this.blocks.add(c.contact)
    for(const other of this.all()) {
      if(other.id!==c.id && other.contact===c.contact && ['waiting','human','failed'].includes(other.status)) {
        other.updated=c.updated
        suppress(other)
        this.save(other)
      }
    }
    this.save(c)
  }
  policy(c,value) {
    if(value) this.rules.set(c.event.brand,value)
    return this.rules.get(c.event.brand)??defaultPolicy()
  }
  demoWrite(id,value) {
    if(this.commands.has(id)) return 0
    this.commands.set(id,value)
    return 1
  }
  demoReceipt(id) { return this.commands.get(id) }
  due(now) {
    return this.all().filter(c=>c.due!=null && c.due<=now).sort((a,b)=>a.due-b.due)
  }
  query(scope,p) {
    const attention=p.status==='attention'
    const all=this.all().filter(c=>c.scope===scope)
    const items=all.filter(c=>{
      const {brand,reason_code:reason,address:{city},awb}=c.event
      const match=(v,x)=>!v||v==='all'||v===x
      return match(p.brand,brand) && match(p.reason,reason) && (attention?priority(c)>0:match(p.status,c.status)) &&
        [awb,brand,city,reason].join(' ').toLowerCase().includes((p.q??'').trim().toLowerCase())
    })
    if(attention) items.sort((a,b)=>priority(b)-priority(a)||a.updated-b.updated)
    else items.reverse().sort((a,b)=>b.updated-a.updated)
    const start=Math.max(0,parseInt(p.offset)||0)
    const limit=Math.min(200,Math.max(1,parseInt(p.limit)||100))
    return {items:items.slice(start,start+limit),total:items.length,...metrics(all.map(c=>({
      ...c,brand:c.event.brand,reason:c.event.reason_code,priority:priority(c),
      delay:this.delay(c),contacted:c.opening.length>0
    })))}
  }
}
