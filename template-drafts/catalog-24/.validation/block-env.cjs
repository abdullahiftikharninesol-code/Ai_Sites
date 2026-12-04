const fs = require('node:fs');
const path = require('node:path');
const { syncBuiltinESMExports } = require('node:module');
const blocked = value => {
  const name = value instanceof URL ? value.pathname : Buffer.isBuffer(value) ? value.toString() : value;
  return typeof name === 'string' && /^\.env(?:\.|$)/.test(path.basename(name));
};
const absent = value => Object.assign(new Error('Environment file access disabled during verification'), {code:'ENOENT',path:String(value)});
for (const name of ['readFileSync','statSync','lstatSync','accessSync']) {
  const original = fs[name];
  fs[name] = function(file,...args) { if (blocked(file)) throw absent(file); return original.call(this,file,...args); };
}
const exists = fs.existsSync;
fs.existsSync = function(file) { return blocked(file) ? false : exists.call(this,file); };
for (const name of ['readFile','stat','lstat','access']) {
  const original = fs[name];
  fs[name] = function(file,...args) { if (blocked(file)) { queueMicrotask(()=>args.at(-1)(absent(file))); return; } return original.call(this,file,...args); };
  const promise = fs.promises[name];
  fs.promises[name] = function(file,...args) { return blocked(file) ? Promise.reject(absent(file)) : promise.call(this,file,...args); };
}
syncBuiltinESMExports();
