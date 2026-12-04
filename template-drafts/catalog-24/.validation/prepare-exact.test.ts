import {mkdir, mkdtemp, readFile, copyFile, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {it, expect} from 'vitest';
import {validateTemplateSource} from '../../../src/templates/publishing/template-source.js';

it('prepares isolated source and one shared exact dependency graph for offline QA', async()=>{
  const root=resolve('template-drafts/catalog-24');
  const catalog=JSON.parse(await readFile(join(root,'catalog.json'),'utf8')) as {templates:{key:string}[]};
  await mkdir('D:/CodexTemp/catalog24',{recursive:true});
  const output=await mkdtemp('D:/CodexTemp/catalog24/exact-');
  let graph:string|undefined;
  for(const {key} of catalog.templates){
    const source=await validateTemplateSource(join(root,key));
    const lock=JSON.parse(await readFile(join(source.directory,'package-lock.json'),'utf8')) as {packages:Record<string,{version?:string}>};
    const dependencies=JSON.stringify(Object.entries(lock.packages).filter(([path])=>path).map(([path,value])=>[path,value.version]));
    if(graph)expect(dependencies).toBe(graph);else graph=dependencies;
    for(const file of source.packageFiles){
      const target=join(output,key,file);await mkdir(dirname(target),{recursive:true});
      await copyFile(join(source.directory,file),target);
    }
  }
  await copyFile(join(root,'saas-vector/package.json'),join(output,'package.json'));
  await copyFile(join(root,'saas-vector/package-lock.json'),join(output,'package-lock.json'));
  await writeFile(join(output,'catalog.json'),JSON.stringify(catalog,null,2));
  await writeFile('D:/CodexTemp/catalog24/fixture-root.txt',output);
  expect(catalog.templates).toHaveLength(24);
  console.info(`Offline fixture directory: ${output}`);
},120_000);
