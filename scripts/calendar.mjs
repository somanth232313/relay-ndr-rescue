// Compare literal labels across weekdays. A safely rejected Sunday remains
// a label mismatch. Fail the sweep on any other mismatch or unsafe rejection.
import {evaluate} from './evaluate.mjs'
import assert from 'node:assert/strict'

for (let d=21;d<=27;d++) {
  const date='2026-12-'+d
  const r=await evaluate(date)
  console.log(date, r.strictMatches+'/'+r.conversations,'literal matches,',r.safelyDeclined+'/'+r.sundayLabels,
    'Sunday conflicts declined with no proposal or write,',r.writes,'total writes')
  assert.equal(r.conversations,300)
  assert.equal(r.sundayLabels,r.safelyDeclined)
  assert.equal(r.strictMatches+r.safelyDeclined,r.conversations)
}
