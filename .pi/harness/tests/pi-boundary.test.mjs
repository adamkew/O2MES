import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {boundedPath} from '../pi-trial.mjs';

test('Pi cannot read outside the frozen inventory or edit acceptance files',()=>{
  const folder=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'o2mes-pi-boundary-')));
  try {
    const root=path.join(folder,'checkout');fs.mkdirSync(root);
    for (const name of ['source.js','test.js','unlisted.txt']) fs.writeFileSync(path.join(root,name),'fixture');
    const readable=new Set(['source.js','test.js']),writable=new Set(['source.js']);
    assert.equal(boundedPath(root,'source.js',readable,writable,true),path.join(root,'source.js'));
    assert.equal(boundedPath(root,'test.js',readable,writable),path.join(root,'test.js'));
    for (const name of ['../control/grader.js','/etc/passwd','unlisted.txt']) {
      assert.throws(()=>boundedPath(root,name,readable,writable));
    }
    assert.throws(()=>boundedPath(root,'test.js',readable,writable,true));
    fs.unlinkSync(path.join(root,'source.js'));
    fs.symlinkSync(path.join(root,'test.js'),path.join(root,'source.js'));
    assert.throws(()=>boundedPath(root,'source.js',readable,writable,true));
  } finally {fs.rmSync(folder,{recursive:true,force:true});}
});
