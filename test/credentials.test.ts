import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSettings } from '../dist/config.js'
test('legacy Gmail password migrates only after secure storage succeeds', async () => {
  const home=await mkdtemp(join(tmpdir(),'nas-credentials-'))
  const previous=process.env.TOOLBOX_NAS_HOME;process.env.TOOLBOX_NAS_HOME=home
  const file=join(home,'settings.json')
  const original=JSON.stringify({gmail:{email:'test@example.invalid',password:'synthetic-password',notifications:true}})
  const values=new Map<string,string>()
  try {
    await writeFile(file,original)
    const fail={set:async()=>{throw Error('locked')},get:async()=>null,delete:async()=>{}}
    await assert.rejects(loadSettings(fail))
    assert.equal(await readFile(file,'utf8'),original)
    const store={set:async(k:string,v:string)=>{values.set(k,v)},get:async(k:string)=>values.get(k)??null,delete:async(k:string)=>{values.delete(k)}}
    const settings=await loadSettings(store)
    assert.equal(values.get(settings.gmail!.credentialRef),'synthetic-password')
    assert.doesNotMatch(await readFile(file,'utf8'),/synthetic-password/)
  } finally {if(previous===undefined)delete process.env.TOOLBOX_NAS_HOME;else process.env.TOOLBOX_NAS_HOME=previous;await rm(home,{recursive:true,force:true})}
})
