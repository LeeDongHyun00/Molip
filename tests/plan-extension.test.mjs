import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

async function extension() {
  const records = {}, tabs = [];
  let listener;
  const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const chrome = {
    sidePanel: { setPanelBehavior() {} },
    runtime: { id, getURL: path => `chrome-extension://${id}/${path}`, onMessage: { addListener(fn) { listener=fn; } } },
    storage: { session: {
      async get(key) { return structuredClone(key === null ? records : { [key]: records[key] }); },
      async set(value) { Object.assign(records, structuredClone(value)); },
      async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete records[key]; },
    } },
    tabs: { async create({url}) { tabs.push(url); } },
  };
  const source = (await readFile("extensions/molip/background.js", "utf8")).replace('"__MOLIP_SITE__"','"http://localhost:3000"');
  runInNewContext(source, { chrome, crypto:webcrypto, URL, URLSearchParams, Date });
  return { records,tabs,id,
    panel: { id, url:chrome.runtime.getURL("sidepanel.html") },
    send(message,sender) { return new Promise(resolve => { if(listener(message,sender,resolve)!==true) resolve(undefined); }); },
  };
}
const plan={project:{name:"공개 준비"},stages:[{title:"검토",tasks:[{title:"확인"}]}]};
test("handoff keeps plan text out of URLs and is consumed only once, including concurrent requests",async()=>{
  const ext=await extension();const opened=await ext.send({type:"molip.plan.open",plan},ext.panel);
  const token=new URL(opened.url).hash.slice("#handoff=".length);
  assert.equal(ext.tabs.length,1);assert.ok(!opened.url.includes(encodeURIComponent(plan.project.name)));
  const sender={id:ext.id,url:opened.url,tab:{id:1}};
  const delivered=await Promise.all([ext.send({type:"molip.plan.take",token},sender),ext.send({type:"molip.plan.take",token},sender)]);
  assert.equal(delivered.filter(x=>x.plan).length,1);assert.equal(delivered.filter(x=>x.error).length,1);
  assert.deepEqual(delivered.find(x=>x.plan).plan,plan);
});
test("rejects website-origin creation, foreign extensions, wrong paths and stolen tokens from other origins",async()=>{
  const ext=await extension();
  assert.equal(await ext.send({type:"molip.plan.open",plan},{...ext.panel,id:"foreign"}),undefined);
  assert.ok((await ext.send({type:"molip.plan.open",plan},{id:ext.id,url:"https://evil.test",tab:{id:1}})).error);
  const opened=await ext.send({type:"molip.plan.open",plan},ext.panel); const token=new URL(opened.url).hash.slice(9);
  for(const url of [`https://evil.test/import#handoff=${token}`,`http://localhost:3000/other#handoff=${token}`,"http://localhost:3000/import"]) {
    assert.ok((await ext.send({type:"molip.plan.take",token},{id:ext.id,url,tab:{id:1}})).error);
  }
  assert.equal(Object.keys(ext.records).length,1);
});
test("expired drafts cannot be delivered",async()=>{
  const ext=await extension(); const opened=await ext.send({type:"molip.plan.open",plan},ext.panel);
  const token=new URL(opened.url).hash.slice(9); ext.records[`plan:${token}`].expires=0;
  assert.ok((await ext.send({type:"molip.plan.take",token},{id:ext.id,url:opened.url,tab:{id:1}})).error);
});
