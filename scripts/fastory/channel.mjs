import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'

const source='88c7f896d106311e9e8fe4f1ac9a140752799ce9'
const root='.runtime/shadow-sources/fastory-repo'
const file='fastory-simulator/public/Simulator.js'
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim()

export function localDocker(){
  assert.equal(git('rev-parse','HEAD'),source,'Run bin/plants fetch fastory')
  assert.equal(git('status','--porcelain','--',file),'')
  const name='fastory-'+randomUUID()
  const env={...process.env,PLANT_UID:String(process.getuid()),PLANT_GID:String(process.getgid())}
  const prefix='/Applications/Docker.app/Contents/Resources/bin'
  if(existsSync(prefix+'/docker'))env.PATH=prefix+':'+env.PATH
  const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',env,timeout:45000,
    maxBuffer:32e6,stdio:['ignore','pipe','pipe']}).trim()
  return {name,env,docker,source}
}
