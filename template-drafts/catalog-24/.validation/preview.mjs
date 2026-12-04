import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const root=process.cwd().replaceAll('\\','/');
const catalog=root+'/template-drafts/catalog-24';
const entries=JSON.parse(await fs.readFile(catalog+'/catalog.json','utf8')).templates;
const key=process.argv[2],port=Number(process.argv[3]||4495);
if(!entries.some(item=>item.key===key)||!Number.isInteger(port)||port<1024||port>65535)
  throw Error('Pass an approved template key and optional port between 1024 and 65535.');
const {build,preview}=await import(pathToFileURL(root+'/node_modules/vite/dist/node/index.js'));
const source=catalog+'/'+key;
await fs.mkdir('D:/CodexTemp/catalog24',{recursive:true});
const out=await fs.mkdtemp('D:/CodexTemp/catalog24/preview-');
await build({root:source,configFile:false,envFile:false,logLevel:'error',cacheDir:'D:/DevCache/Temp/catalog24-build/'+key,build:{outDir:out,emptyOutDir:false}});
const server=await preview({root:source,configFile:false,envFile:false,build:{outDir:out},preview:{host:'127.0.0.1',port,strictPort:true}});
console.log(`${key}: http://127.0.0.1:${port} (local fictional demo; Ctrl+C stops it)`);
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.httpServer.close(()=>process.exit(0)));
