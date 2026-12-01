import test from 'node:test';
import assert from 'node:assert/strict';
import { createScenario } from '../src/scenarios.js';
import { simulate } from '../src/engine.js';
import { makeExperiment, parseExperiment, encodeFragment, decodeFragment, metricsCSV, experimentReport, MAX_IMPORT_BYTES } from '../src/io.js';

test('a shared experiment preserves the actual model and replay position',()=>{
  const config=createScenario('retry');
  const original=makeExperiment(config,{scenarioId:'retry',time:27.25,language:'en'});
  const decoded=decodeFragment(encodeFragment(config,original.view));
  assert.deepEqual(decoded,original);
  assert.deepEqual(simulate(decoded.config).variant.summary,simulate(config).variant.summary);
});

test('imports reject huge, malformed, and incompatible files before use',()=>{
  for(const text of ['{','null','[]',JSON.stringify({format:'other',version:1}),' '.repeat(MAX_IMPORT_BYTES+1)])assert.throws(()=>parseExperiment(text));
  assert.throws(()=>decodeFragment('#v1='+ 'a'.repeat(16001)));
  assert.throws(()=>decodeFragment('#v1=%3Cscript%3E'));
  const source=createScenario('surge');source.variant.dbConnections=Infinity;
  assert.throws(()=>parseExperiment(JSON.stringify(source)));
});

test('unknown input fields are discarded and never become report markup',()=>{
  const data=createScenario('surge');data.note='<script>alert(1)</script>';
  const exp=parseExperiment(JSON.stringify(data));assert.equal(exp.config.note,undefined);
  const parsed=parseExperiment(JSON.stringify({...makeExperiment(data),view:{scenarioId:'<script>',time:99999,language:'<img>'}}));
  assert.equal(parsed.view.scenarioId,'surge');assert.equal(parsed.view.time,60);assert.equal(parsed.view.language,'ja');
});

test('CSV queue values use outer and database queues once each',()=>{
  const result=simulate(createScenario('surge'));
  const lines=metricsCSV(result).trim().split('\r\n').map(line=>line.split(','));
  const header=lines.shift();const outer=header.indexOf('gateway_queued'),db=header.indexOf('database_queued');
  const frame=result.baseline.frames.find(f=>f.nodes.gateway.queued>0&&f.nodes.database.queued>0);
  assert.ok(frame,'scenario actually exercises both queues');
  const row=lines.find(row=>row[0]==='baseline'&&Number(row[1])===frame.time);
  assert.equal(Number(row[outer]),frame.nodes.gateway.queued);assert.equal(Number(row[db]),frame.nodes.database.queued);
  assert.equal(lines.length,result.baseline.frames.length+result.variant.frames.length);
});

test('the shareable report is script-free, self-contained, and escapes labels',()=>{
  const result=simulate(createScenario('outage'));
  const html=experimentReport(result,{language:'ja',scenarioName:'<img src=x onerror=alert(1)>',requestId:600});
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<link'));
  assert.ok(html.includes('default-src &#39;none&#39;') || html.includes("default-src 'none'"));
  assert.ok(html.includes('forkline'));
  assert.ok(html.includes('受付を拒否'));
});

test('HTML reproduction JSON preserves the scenario, language, and replay time',()=>{
  for(const scenarioId of ['retry','outage']){
    const config=createScenario(scenarioId);
    const view={scenarioId,time:27.25,language:'en'};
    const html=experimentReport(simulate(config),{...view,scenarioName:'Reproducible incident',requestId:600});
    const match=html.match(/<pre>([\s\S]*?)<\/pre>/);
    assert.ok(match,'report includes its complete reproduction JSON');
    const decoded=match[1].replaceAll('&#39;',"'").replaceAll('&quot;','"').replaceAll('&gt;','>').replaceAll('&lt;','<').replaceAll('&amp;','&');
    const reproduced=parseExperiment(decoded);
    assert.deepEqual(reproduced.config,config);
    assert.deepEqual(reproduced.view,view,'importing report JSON must restore the correct scenario and fix preset');
  }
});
