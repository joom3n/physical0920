import {execFile} from 'node:child_process';
import {readFile,mkdir,rename,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

// Pipe secret bytes through stdin, never command-line arguments or logs.
function dpapi(input, decrypt) {
  const command = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$output=[Security.Cryptography.ProtectedData]::"+(decrypt?'Unprotect':'Protect')+
      "($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($output))"
  ].join(';');
  return new Promise((resolve,reject)=>{
    const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const child=execFile(exe,['-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,timeout:8000},(err,out)=>{
        if(err || !out.trim()) return reject(new Error('Windows credential protection failed'));
        resolve(Buffer.from(out.trim(),'base64'));
      });
    child.stdin.on('error',()=>reject(new Error('Credential pipe failed')));
    child.stdin.end(input.toString('base64'));
  });
}

export function windowsStore(root=join(process.env.LOCALAPPDATA,'RoomTwin')) {
  const file=join(root,'smartthings.dat');
  return {
    async save(token) {
      const bytes=await dpapi(Buffer.from(token,'utf8'),false);
      await mkdir(root,{recursive:true});
      const temp=join(root,randomUUID()+'.tmp');
      await writeFile(temp,bytes,{flag:'wx'});
      try { await rename(temp,file); }
      finally { await rm(temp,{force:true}); }
    },
    async load() {
      let bytes;
      try { bytes=await readFile(file); }
      catch(e) { if(e.code==='ENOENT')return null; throw e; }
      return (await dpapi(bytes,true)).toString('utf8');
    },
    async clear(){ await rm(file,{force:true}); }
  };
}
