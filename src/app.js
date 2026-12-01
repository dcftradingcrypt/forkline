import { SCENARIOS, createScenario } from './scenarios.js';
import { frameAt, requestAt, validateConfig } from './engine.js';
import { createWorldRenderer } from './scene.js';
import { MAX_IMPORT_BYTES, makeExperiment, parseExperiment, encodeFragment, decodeFragment, metricsCSV, experimentReport, escapeHTML } from './io.js';

const $ = id => document.getElementById(id);
const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STRINGS = {
  tagline:['Rewind an incident. Change the outcome.','障害の先に、別の未来を。'], localOnly:['Runs in your browser','ブラウザ内で実行'], help:['How it works','使い方とモデル'], import:['Import','読込'], export:['Save','保存'], share:['Share experiment','実験を共有'], eyebrow:['SAME REQUESTS. DIFFERENT FUTURES.','同じリクエスト。二つの未来。'], chooseScenario:['CHOOSE AN EXPERIMENT','実験を選ぶ'], stageTitle:['PARALLEL WORLDS','PARALLEL WORLDS'], simulatedTraffic:['SIMULATED TRAFFIC','モデル上のリクエスト'], completed:['Completed','完了'], waiting:['Waiting','待機'], failed:['Failed','失敗'], originalWorld:['Original design','元の設計'], originalWorldCaption:['The future without a change','変更を加えない未来'], changedWorld:['Changed design','変更した設計'], changedWorldCaption:['One decision, a different outcome','一つの判断で変わる未来'], baseline:['BASELINE','BASELINE'], variant:['YOUR FORK','YOUR FORK'], requestFlow:['REQUEST FLOW','REQUEST FLOW'], successRate:['Completion rate','完了率'], latency:['Successful p95','成功した要求の p95'], failedRequests:['Failed requests','失敗した要求'], comparisonEmpty:['The same requests can take different futures.','同じリクエストが、異なる結果にたどり着く。'], matchedTraffic:['MATCHED INPUTS & FAULTS','同一の入力・乱数・障害'], intervention:['INTERVENTION','INTERVENTION'], changeTheFuture:['Change the future','未来を変える'], controlIntro:['Change the right-hand design. Replay the same incident.','右の設計を変えて、同じ障害をもう一度。'], changeStarts:['Change begins','変更の開始'], applyFix:['Try the recommended fix','改善案を適用'], injectFault:['Cause a slowdown','障害を起こす'], branchHere:['Fork here','ここで分岐'], modelNote:['An educational model, not a production capacity forecast.','学習用のシミュレーションです。実サービスの性能予測ではありません。'], play:['Play','再生'], sharedTimeline:['One clock. Two outcomes.','一つの時間軸、二つの結果'], timelineTip:['Rewind time. Find the turning point.','時間を戻して、分かれ道を見つけよう。'], requestInspector:['One request. Two futures.','一つのリクエストを追う'], requestInspectorIntro:['Follow the same person through both systems.','同じリクエストが通った、二つの経路。'], request:['REQUEST','REQUEST'], traceEmpty:['Select a request to follow its journey.','リクエストを選んで、足跡をたどれます。'], footerTagline:['Small changes. Visible consequences.','小さな変更から、因果をたどる。'], footerPrivacy:['No account · No data uploads · Open source','アカウント不要 · データの外部送信なし · オープンソース'],
};
const tr = (en,ja) => state.lang === 'en' ? en : ja;
const s = key => STRINGS[key]?.[state.lang === 'en' ? 0 : 1] ?? key;
let savedLang;
try { savedLang = localStorage.getItem('forkline-language'); } catch {}
const state = { config:createScenario('surge'), scenarioId:'surge', lang:savedLang === 'en' ? 'en' : 'ja', result:null, time:10, speed:1, playing:!prefersReduced, busy:false, selected:null, lastFrame:0, token:0 };
let worker, toastTimeout, statsStamp=-1, traceStamp='', selectedNode=null;
try {
  if (location.hash) { const exp=decodeFragment(location.hash); state.config=exp.config; Object.assign(state,{scenarioId:exp.view.scenarioId,time:exp.view.time,lang:exp.view.language,playing:false}); }
} catch(error) { queueMicrotask(()=>toast(error.message)); }

const renderers = ['baseline','variant'].map(side => createWorldRenderer($('world-'+side), {
  side,
  onSelectNode:node => {
    selectedNode=node;
    const key=node === 'database' ? 'dbConnections' : node === 'worker' ? 'workers' : 'queueLimit';
    const input=$('setting-'+key);
    if (input) { const details=input.closest('details'); if(details)details.open=true; input.focus({preventScroll:true}); input.closest('.control-group')?.classList.add('control-highlight'); setTimeout(()=>input.closest('.control-group')?.classList.remove('control-highlight'),1400); }
    toast(node === 'database' ? tr('Database connections limit simultaneous work. Change B to compare.','DBの接続数は、同時に処理できる仕事の数です。右の設定で比べられます。') : tr('A request keeps its worker while waiting for the database.','DBを待つ間も、サーバーの処理枠を使います。'));
  },
  onSelectRequest:id => selectRequest(id,true),
}));

function toast(message) {
  const el=$('toast'); el.textContent=message; el.hidden=false; clearTimeout(toastTimeout); toastTimeout=setTimeout(()=>el.hidden=true,5200);
}
function scenario() { return SCENARIOS.find(x=>x.id===state.scenarioId) || SCENARIOS[0]; }
function localText(value) { return typeof value === 'string' ? value : value?.[state.lang] ?? value?.en ?? ''; }
function number(n) { return Number(n || 0).toLocaleString(state.lang==='ja' ? 'ja-JP':'en-US'); }
function timeText(t) { return `${Math.floor(t/60).toString().padStart(2,'0')}:${Math.floor(t%60).toString().padStart(2,'0')}`; }
function statusLabel(status) { return {success:tr('Completed','成功'),timeout:tr('Timed out','時間切れ'),rejected:tr('Rejected','受付を拒否'),pending:tr('In progress','処理中'),not_arrived:tr('Not arrived','まだ到着前')}[status] || tr('Not arrived','まだ到着前'); }

function translate() {
  document.documentElement.lang=state.lang;
  for(const el of document.querySelectorAll('[data-i18n]')) el.textContent=s(el.dataset.i18n);
  for(const el of document.querySelectorAll('[data-i18n-title]')) { el.title=s(el.dataset.i18nTitle); el.setAttribute('aria-label',el.title); }
  $('language').textContent=state.lang==='ja' ? 'EN':'日本語';
  $('scenario-title').textContent=localText(scenario().name);
  $('scenario-description').textContent=localText(scenario().subtitle);
  $('scenario-list').replaceChildren(...SCENARIOS.map(item=>{
    const button=document.createElement('button');button.type='button';button.className='scenario-button'+(item.id===state.scenarioId?' active':'');button.dataset.scenario=item.id;button.textContent=localText(item.name);button.setAttribute('aria-pressed',String(item.id===state.scenarioId));button.onclick=()=>loadScenario(item.id);return button;
  }));
  $('world-baseline').setAttribute('aria-label',tr('Original design: live queues and requests. Numerical values are shown below.','元の設計の待ち行列とリクエスト。数値は下に表示しています。'));
  $('world-variant').setAttribute('aria-label',tr('Changed design: live queues and requests. Numerical values are shown below.','変更した設計の待ち行列とリクエスト。数値は下に表示しています。'));
  $('timeline').setAttribute('aria-label',tr('Simulation time in seconds','シミュレーションの時刻（秒）'));
  $('request-select').setAttribute('aria-label',tr('Request to follow','追跡するリクエスト'));
  buildControls();buildTimeline();buildRequestChoices();updatePlay();statsStamp=-1;traceStamp='';render();
}

const SETTINGS = [
  {key:'dbConnections',label:['Database connections','DBの同時接続数'],min:1,max:32,step:1,unit:'',hint:['How many database jobs can run together.','DBで同時に処理できる数。']},
  {key:'maxRetries',label:['Retry limit','再試行の上限'],min:0,max:4,step:1,unit:'',hint:['Retries add work; they do not add capacity.','やり直しが増えると、仕事の量も増えます。']},
  {key:'timeoutMs',label:['Wait before retry','やり直すまでの待ち時間'],min:100,max:6000,step:100,unit:'ms',hint:['Each attempt has this response deadline.','1回の要求で、応答を待つ時間です。']},
  {key:'workers',label:['Server worker slots','サーバーの処理枠'],min:1,max:64,step:1,unit:''},
  {key:'queueLimit',label:['Waiting room limit','受付の待ち人数'],min:0,max:500,step:5,unit:''},
  {key:'retryDelayMs',label:['Retry backoff','再試行前の休み'],min:20,max:5000,step:20,unit:'ms'},
];
function settingControl(setting) {
  const div=document.createElement('div');div.className='control-group';
  const row=document.createElement('div');row.className='control-row';
  const label=document.createElement('label');label.className='control-label';label.htmlFor='setting-'+setting.key;label.textContent=localText({en:setting.label[0],ja:setting.label[1]});
  const value=document.createElement('output');value.className='control-value';value.htmlFor=label.htmlFor;value.textContent=state.config.variant[setting.key]+(setting.unit?' '+setting.unit:'');
  const input=document.createElement('input');input.type='range';input.id=label.htmlFor;input.min=setting.min;input.max=Math.max(setting.max,state.config.variant[setting.key]);input.step=setting.step;input.value=state.config.variant[setting.key];input.setAttribute('aria-label',label.textContent);input.title=`A: ${state.config.baseline[setting.key]}`;
  input.oninput=()=>value.textContent=input.value+(setting.unit?' '+setting.unit:'');
  input.onchange=()=>{state.config.variant[setting.key]=Number(input.value);calculate();};
  row.append(label,value);div.append(row,input);
  if(setting.hint){const p=document.createElement('p');p.className='control-hint';p.textContent=setting.hint[state.lang==='en'?0:1];div.append(p);}
  return div;
}
function toggleControl(key,en,ja) {
  const label=document.createElement('label');label.className='toggle-row';const span=document.createElement('span');span.textContent=tr(en,ja);const input=document.createElement('input');input.type='checkbox';input.id='setting-'+key;input.checked=state.config.variant[key];input.onchange=()=>{state.config.variant[key]=input.checked;calculate();};label.append(span,input);return label;
}
function buildControls() {
  const controls=$('controls');controls.replaceChildren(...SETTINGS.slice(0,2).map(settingControl),toggleControl('circuitBreaker','Circuit breaker','混雑時にいったん遮断'));
  const advanced=document.createElement('details');advanced.className='advanced-controls';const sum=document.createElement('summary');sum.textContent=tr('Deadlines & more settings','待つ時間・処理枠などの設定');advanced.append(sum,...SETTINGS.slice(2).map(settingControl),toggleControl('jitter','Randomize retry timing','再試行のタイミングをずらす'));
  const reset=document.createElement('button');reset.type='button';reset.className='text-button reset-design';reset.textContent=tr('Match the original design','元の設計と同じにする');reset.onclick=()=>{state.config.variant={...state.config.baseline};buildControls();calculate();};advanced.append(reset);
  const conditions=document.createElement('details');conditions.className='advanced-controls';const cs=document.createElement('summary');cs.textContent=tr('Traffic & fault conditions','アクセス数と障害の条件');conditions.append(cs);
  const fields=[['workload','baseRps',1,120,1,'Normal arrivals / second','普段のアクセス / 秒'],['workload','peakRps',1,200,1,'Burst arrivals / second','集中時のアクセス / 秒'],['fault','slowdown',1,100,1,'Database slowdown ×','DBの遅さ（倍）'],['fault','start',0,state.config.duration,0.5,'Slowdown begins (s)','障害の開始（秒）'],['fault','end',0,state.config.duration,0.5,'Slowdown ends (s)','障害の終了（秒）'],[null,'seed',0,4294967295,1,'Random seed','乱数のシード']];
  for(const [group,key,min,max,step,en,ja] of fields){const label=document.createElement('label');label.className='number-setting';const span=document.createElement('span');span.textContent=tr(en,ja);const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.step=step;input.value=group?state.config[group][key]:state.config[key];input.setAttribute('aria-label',span.textContent);input.onchange=()=>{const previous=group?state.config[group][key]:state.config[key];if(group)state.config[group][key]=Number(input.value);else state.config[key]=Number(input.value);try{state.config=validateConfig(state.config);calculate();}catch(error){if(group)state.config[group][key]=previous;else state.config[key]=previous;input.value=previous;toast(error.message);}};label.append(span,input);conditions.append(label);}
  controls.append(advanced,conditions);
  const extraWorkers=state.config.variant.workers-state.config.baseline.workers,extraDb=state.config.variant.dbConnections-state.config.baseline.dbConnections;
  document.querySelector('.comparison-note').textContent=extraWorkers||extraDb?tr(`Slots ${extraWorkers>=0?'+':''}${extraWorkers} · DB ${extraDb>=0?'+':''}${extraDb}`,`処理枠 ${extraWorkers>=0?'+':''}${extraWorkers} · DB接続 ${extraDb>=0?'+':''}${extraDb}`):tr('SAME HARDWARE CAPACITY','同じ設備のままで比較');
}
function buildTimeline() {
  $('timeline').max=state.config.duration;$('branch-label').textContent=state.config.branchAt.toFixed(1)+' s';
  const events=$('timeline-events');events.replaceChildren();
  const add=(cls,start,end,label)=>{const el=document.createElement('div');el.className=cls;el.style.left=`${start/state.config.duration*100}%`;if(end!==null)el.style.width=`${(end-start)/state.config.duration*100}%`;el.title=label;events.append(el);};
  add('timeline-fault',state.config.fault.start,state.config.fault.end,tr('Database slowdown','DBの遅延'));
  add('timeline-burst',state.config.workload.burstStart,state.config.workload.burstEnd,tr('Traffic surge','アクセス集中'));
  add('timeline-branch',state.config.branchAt,null,tr('Design change','設計の変更'));
  const ticks=document.querySelector('.timeline-ticks');if(ticks)ticks.replaceChildren(...Array.from({length:5},(_,i)=>{const el=document.createElement('span');el.textContent=+(i*state.config.duration/4).toFixed(1)+' s';return el;}));
}

async function calculate() {
  let config;
  try{config=validateConfig(state.config);}catch(error){recoverCalculation(error.message);return;}
  state.config=config;state.busy=true;state.token++;const token=state.token;
  worker?.terminate();$('simulation-state').textContent=tr('COMPUTING BOTH FUTURES…','2つの未来を計算中…');document.querySelector('.simulation-panel').setAttribute('aria-busy','true');
  worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{
    if(token!==state.token)return;
    state.busy=false;document.querySelector('.simulation-panel').removeAttribute('aria-busy');worker.terminate();worker=null;
    if(data.error){recoverCalculation(data.error);return;}
    state.result=data.result;state.lastGood={config:structuredClone(data.result.config),scenarioId:state.scenarioId};state.time=Math.min(state.time,state.config.duration);statsStamp=-1;traceStamp='';buildTimeline();buildRequestChoices();render();
  };
  worker.onerror=event=>{if(token!==state.token)return;console.error(event.message);worker?.terminate();worker=null;recoverCalculation(tr('The simulation could not start. The last valid experiment has been restored.','計算を開始できませんでした。直前の実験に戻しました。'));};
  worker.postMessage({id:token,config});
}
function recoverCalculation(message){
  state.busy=false;state.playing=false;
  if(state.lastGood){state.config=structuredClone(state.lastGood.config);state.scenarioId=state.lastGood.scenarioId;state.time=Math.min(state.time,state.config.duration);}
  document.querySelector('.simulation-panel').removeAttribute('aria-busy');
  translate();toast(message);
}

function loadScenario(id) {state.busy=true;state.scenarioId=id;state.config=createScenario(id);state.time=Math.max(0,state.config.branchAt-2);state.selected=null;state.playing=!prefersReduced;translate();calculate();}
function updatePlay(){const button=$('play');button.setAttribute('aria-label',state.playing?tr('Pause','一時停止'):tr('Play','再生'));button.innerHTML=state.playing?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h3v14H8zM15 5h3v14h-3z"/></svg><span>'+tr('Pause','停止')+'</span>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg><span>'+tr('Play','再生')+'</span>';}
function togglePlay(){if(state.time>=state.config.duration)state.time=0;state.playing=!state.playing;updatePlay();}
function statsHTML(m){return `<div class="stat stat-primary"><span class="stat-label">${s('successRate')}</span><strong class="stat-value">${(m.successRate*100).toFixed(1)}<small>%</small></strong><span class="stat-detail">${number(m.success)} / ${number(m.arrived)}</span></div><div class="stat"><span class="stat-label">${s('latency')}</span><strong class="stat-value">${m.p95Ms==null?'—':number(Math.round(m.p95Ms))}<small>ms</small></strong><span class="stat-detail">${tr('Successful requests only','成功した利用者のみ')}</span></div><div class="stat"><span class="stat-label">${s('failedRequests')}</span><strong class="stat-value">${number(m.timeout+m.rejected)}</strong><span class="stat-detail">${tr('timeout','時間切れ')} ${number(m.timeout)} · ${tr('rejected','拒否')} ${number(m.rejected)}</span></div>`;}
function render() {
  if(!state.result||state.busy)return;
  const frames=['baseline','variant'].map(side=>frameAt(state.result[side],state.time,{selectedRequestId:state.selected}));
  renderers.forEach((renderer,i)=>renderer.render(frames[i],{time:state.time,selectedRequestId:state.selected,selectedNode,lang:state.lang,faultActive:frames[i].faultActive,branchAt:state.config.branchAt,variantActive:state.time>=state.config.branchAt,reducedMotion:prefersReduced}));
  $('timeline').value=state.time;$('timeline').style.setProperty('--progress',state.time/state.config.duration*100+'%');$('time-label').innerHTML=timeText(state.time)+` <span>/ ${timeText(state.config.duration)}</span>`;$('timeline').setAttribute('aria-valuetext',state.time.toFixed(1)+tr(' seconds','秒'));
  const stamp=Math.floor(state.time*4);
  if(statsStamp!==stamp){
    statsStamp=stamp;
    const [a,b]=frames.map(f=>f.metrics);
    $('baseline-stats').innerHTML=statsHTML(a);$('variant-stats').innerHTML=statsHTML(b);
    const delta=b.success-a.success;
    $('comparison-summary').textContent=state.time<state.config.branchAt?tr(`Same beginning. The design changes at ${state.config.branchAt}s.`,`同じ始まり。${state.config.branchAt}秒で、右の設計が変わります。`):delta===0?tr('Same completions so far. Look at waiting, retries, and rejections.','今の成功数は同じ。待ち時間・再試行・拒否の違いも見てみよう。'):delta>0?tr(`${number(delta)} more requests completed in the changed future.`,`変更した未来では、${number(delta)}人多く成功しました。`):tr(`${number(-delta)} fewer requests completed in the changed future.`,`変更した未来では、成功が${number(-delta)}人少なくなりました。`);
    $('baseline-status').textContent=worldStatus(frames[0]);$('variant-status').textContent=worldStatus(frames[1]);
    if(!state.busy)$('simulation-state').textContent=state.time>=state.config.duration?tr('REPLAY COMPLETE','実験の再生が完了'):state.time>=state.config.fault.start&&state.time<state.config.fault.end?tr('DATABASE SLOWDOWN','DBで遅延が発生中'):state.time>=state.config.workload.burstStart&&state.time<state.config.workload.burstEnd?tr('TRAFFIC SURGE','アクセスが集中'):tr('SIMULATED TRAFFIC','モデル上のリクエスト');
    renderTrace();drawHistory();
  }
}
function worldStatus(frame){return frame.breakerOpen?tr('Circuit open · rejecting new work','遮断中 · 新しい要求を拒否'):tr(`${number(frame.nodes.gateway.queued+frame.nodes.database.queued)} waiting · ${number(frame.metrics.retries)} retries`,`${number(frame.nodes.gateway.queued+frame.nodes.database.queued)}件待ち · ${number(frame.metrics.retries)}回再試行`);}

function buildRequestChoices(){
  if(!state.result)return;
  const a=state.result.baseline.requests,b=state.result.variant.requests;
  if(state.selected&&!a.some(r=>r.id===state.selected))state.selected=null;
  const changed=[...a.filter((r,i)=>r.status!==b[i]?.status),...a.filter((r,i)=>r.status===b[i]?.status&&r.end!==null&&b[i]?.end!==null&&Math.abs(r.end-b[i].end)>0.5)];
  const choices=[...changed.slice(0,90),...a.filter(r=>r.id%Math.max(1,Math.floor(a.length/30))===0).slice(0,30)];
  if(state.selected){const current=a.find(r=>r.id===state.selected);if(current)choices.unshift(current);}
  const seen=new Set();$('request-select').replaceChildren();
  const blank=document.createElement('option');blank.value='';blank.textContent=tr('Choose a request','リクエストを選択');$('request-select').append(blank);
  for(const r of choices){if(seen.has(r.id))continue;seen.add(r.id);const option=document.createElement('option');option.value=r.id;option.textContent=`#${r.id} · ${tr('arrival','到着')} ${r.arrival.toFixed(1)}s`;$('request-select').append(option);}
  if(!state.selected&&changed.length)state.selected=changed[0].id;
  $('request-select').value=state.selected||'';
  let button=$('find-divergence');
  if(!button){button=document.createElement('button');button.id='find-divergence';button.type='button';button.className='button button-subtle find-divergence';document.querySelector('.inspector-heading').append(button);button.onclick=()=>{
    const list=state.result.baseline.requests.filter((r,i)=>r.status!==state.result.variant.requests[i]?.status);
    if(!list.length){toast(tr('No different final outcomes in this experiment. Try changing a setting.','この実験では最終結果が変わった利用者はいません。設定を変えてみよう。'));return;}
    const index=list.findIndex(r=>r.id===state.selected);const next=list[(index+1)%list.length];state.time=Math.min(state.config.duration,Math.max(next.end||next.arrival+5,state.result.variant.requests.find(r=>r.id===next.id)?.end||0)+0.2);state.playing=false;selectRequest(next.id,false);buildRequestChoices();updatePlay();statsStamp=-1;render();
  };}
  button.textContent=tr('Find a different outcome','結果が変わった1人を見る');
}
function selectRequest(id,scroll){state.selected=Number(id)||null;traceStamp='';buildRequestChoices();renderTrace();if(scroll)$('request-inspector').scrollIntoView({behavior:prefersReduced?'instant':'smooth',block:'start'});}
const EVENT_NAMES={arrive:['Arrived','アクセスが到着'],queue:['Joined queue','順番待ち'],start:['Work started','処理を開始'],finish:['Work finished','処理が終了'],retry:['Retried','もう一度試す'],timeout:['Response timed out','応答が時間切れ'],reject:['Rejected','受付を拒否'],success:['Completed','利用者に応答'], 'breaker-open':['Circuit opened','遮断器が開く'],'breaker-close':['Circuit closed','遮断器が閉じる'],'breaker-half-open':['Trial request allowed','復旧を試す1件を許可'],'db-queue':['Waiting for database','DBの順番待ち'],'db-start':['Database work started','DBで処理を開始'],'db-finish':['Database work finished','DBの処理が終了']};
const NODE_NAMES={client:['Visitor','利用者'],gateway:['Waiting room','受付'],worker:['Server','サーバー'],database:['Database','DB'],done:['Response','応答']};
function renderTrace(){
  if(!state.result||state.busy)return;
  const stamp=`${state.selected}/${Math.floor(state.time*4)}/${state.lang}/${state.token}`;if(stamp===traceStamp)return;traceStamp=stamp;
  for(const side of ['baseline','variant']){
    const target=$('trace-'+side);const req=state.selected?requestAt(state.result[side],state.selected,state.time):null;
    if(!req){const future=state.selected?state.result[side].requests.find(r=>r.id===state.selected):null;target.innerHTML=future?`<p class="trace-empty">#${future.id} · ${tr('Arrives at','到着は')} ${future.arrival.toFixed(2)}s<br>${tr('Move the playhead forward to follow this request.','時間を進めると、この利用者の動きを追えます。')}</p>`:`<p class="trace-empty">${s('traceEmpty')}</p>`;continue;}
    const events=req.events.filter(e=>e.time<=state.time+1e-9);
    if(!events.length){target.innerHTML=`<p class="trace-empty">#${req.id} · ${tr('Arrives at','到着は')} ${req.arrival.toFixed(2)}s<br>${tr('Move the playhead forward to follow this request.','時間を進めると、この利用者の動きを追えます。')}</p>`;continue;}
    const visibleStatus=req.status;
    target.innerHTML=`<div class="trace-summary"><span class="outcome outcome-${escapeHTML(visibleStatus)}">${escapeHTML(statusLabel(visibleStatus))}</span><span>#${req.id} · ${tr('arrival','到着')} ${req.arrival.toFixed(2)}s · ${tr('attempts','試行')} ${req.attempts}</span></div><ol class="event-list">${events.map(e=>`<li class="event-${escapeHTML(e.kind)}"><time>${e.time.toFixed(2)}<small>s</small></time><span class="event-dot"></span><div><strong>${escapeHTML((EVENT_NAMES[e.kind]||[e.kind,e.kind])[state.lang==='en'?0:1])}</strong><span>${escapeHTML((NODE_NAMES[e.node]||[e.node,e.node])[state.lang==='en'?0:1])} · ${tr('attempt','試行')} ${e.attempt||1}${e.reason?' · '+escapeHTML(reasonText(e.reason)):''}${e.abandoned?' · '+tr('finished after timeout','時間切れ後に処理が完了'):''}</span></div></li>`).join('')}</ol>`;
  }
}
function reasonText(reason){const names={
  'all worker slots occupied':['All server slots occupied','処理枠がすべて使用中'],
  'all database connections occupied':['All database connections occupied','DBの接続がすべて使用中'],
  'waiting queue full':['Waiting room full','受付が満員'],
  'circuit breaker open':['Circuit breaker open','遮断器が開いている'],
  'deadline expired in waiting queue':['Deadline expired in waiting room','受付で待っている間に時間切れ'],
  'deadline expired; downstream work continues':['Deadline expired; work continues','時間切れ。始まった処理は継続'],
  'five consecutive failed attempts':['Five attempts failed in a row','5回連続で試行が失敗'],
  'half-open probe failed':['Recovery probe failed','復旧の確認に失敗'],
  'probe completed successfully':['Recovery probe succeeded','復旧の確認に成功'],
  'cooldown elapsed; permit one probe':['Cooldown ended; testing one request','休止時間が終了。1件で復旧を確認'],
};return names[reason]?.[state.lang==='en'?0:1]||reason;}

function drawHistory(){
  if(!state.result)return;
  let canvas=$('history-chart');
  if(!canvas){const strip=document.createElement('div');strip.className='history-strip';const heading=document.createElement('div');heading.className='history-heading';heading.innerHTML='<span id="history-label"></span><span class="history-legend"><i class="history-a"></i>A <i class="history-b"></i>B</span>';canvas=document.createElement('canvas');canvas.id='history-chart';canvas.className='history-chart';strip.append(heading,canvas);document.querySelector('.comparison-strip').before(strip);}
  $('history-label').textContent=tr('WAITING WORK · REPLAY HISTORY','待ち行列の変化 · 再生した時刻まで');
  canvas.setAttribute('aria-label',tr('Comparison of queued work over time. Exact current counts are above each world.','待ち行列の変化の比較。現在の正確な件数は、各設計の上に表示しています。'));
  const width=canvas.clientWidth,height=canvas.clientHeight;if(!width||!height)return;const dpr=Math.min(devicePixelRatio||1,2);if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);}const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
  const max=Math.max(1,state.result.baseline.summary.queuePeak,state.result.variant.summary.queuePeak);const pad=5;const plotWidth=width-40;
  ctx.strokeStyle='#233c4d';ctx.lineWidth=1;for(const frac of [0,0.5,1]){const y=pad+(height-pad*2)*frac;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(plotWidth,y);ctx.stroke();}
  const branchX=state.config.branchAt/state.config.duration*plotWidth;ctx.setLineDash([2,4]);ctx.strokeStyle='#9c9c70';ctx.beginPath();ctx.moveTo(branchX,0);ctx.lineTo(branchX,height);ctx.stroke();ctx.setLineDash([]);
  ['baseline','variant'].forEach((side,i)=>{ctx.beginPath();let started=false;for(const frame of state.result[side].frames){if(frame.time>state.time)break;const x=frame.time/state.config.duration*plotWidth;const count=frame.nodes.gateway.queued+frame.nodes.database.queued;const y=height-pad-count/max*(height-pad*2);if(!started){ctx.moveTo(x,y);started=true;}else ctx.lineTo(x,y);}ctx.strokeStyle=i?'#80e4c2':'#f29b85';ctx.lineWidth=i?2:1.8;ctx.stroke();});
  const x=state.time/state.config.duration*plotWidth;ctx.strokeStyle='#b8c7d0';ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.stroke();ctx.fillStyle='#9cb0bf';ctx.font='12px ui-monospace,monospace';ctx.textAlign='right';ctx.fillText(String(max),width,12);ctx.fillText('0',width,height-2);
}

function download(content,name,type){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);}
function openDialog(title,content){state.playing=false;updatePlay();document.querySelector('.app-dialog')?.remove();const dialog=document.createElement('dialog');dialog.className='app-dialog';const header=document.createElement('div');header.className='dialog-heading';const h2=document.createElement('h2');h2.textContent=title;const close=document.createElement('button');close.type='button';close.className='icon-button';close.textContent='×';close.setAttribute('aria-label',tr('Close','閉じる'));close.onclick=()=>dialog.close();header.append(h2,close);dialog.append(header,content);dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();return dialog;}
function view(){return{scenarioId:state.scenarioId,time:state.time,language:state.lang};}
function showExport(){if(!state.result||state.busy){toast(tr('Wait for the simulation to finish computing.','計算が終わってから保存できます。'));return;}const box=document.createElement('div');box.className='export-options';const items=[['JSON',tr('Replayable experiment','再現できる実験ファイル'),()=>download(JSON.stringify(makeExperiment(state.config,view()),null,2),'forkline-experiment.json','application/json')],['HTML',tr('Complete comparison report','グラフと履歴付きの比較レポート'),()=>download(experimentReport(state.result,{language:state.lang,scenarioName:localText(scenario().name),requestId:state.selected,scenarioId:state.scenarioId,time:state.time}),'forkline-report.html','text/html;charset=utf-8')],['CSV',tr('Time-series measurements','時刻ごとの計測データ'),()=>download(metricsCSV(state.result),'forkline-metrics.csv','text/csv;charset=utf-8')]];for(const [format,label,fn]of items){const button=document.createElement('button');button.type='button';button.className='export-option';button.innerHTML=`<strong>${format}</strong><span>${label}</span>`;button.onclick=fn;box.append(button);}const p=document.createElement('p');p.className='dialog-note';p.textContent=tr('Reports and CSV include the complete simulated duration, even when playback is paused.','レポートとCSVには、再生位置にかかわらず実験全体の結果が入ります。');box.append(p);openDialog(tr('Save your experiment','実験を持ち帰る'),box);}
async function share(){try{const url=new URL(location.href);url.hash=encodeFragment(state.config,view());history.replaceState(null,'',url);try{await navigator.clipboard.writeText(url.href);toast(tr('Experiment link copied. Anyone can replay the same conditions.','リンクをコピーしました。同じ条件で実験を再現できます。'));}catch{const box=document.createElement('div');const p=document.createElement('p');p.textContent=tr('Copy this link to share the experiment.','このリンクをコピーすると、実験を共有できます。');const input=document.createElement('textarea');input.readOnly=true;input.value=url.href;input.setAttribute('aria-label',tr('Experiment link','実験のリンク'));box.append(p,input);openDialog(tr('Share experiment','実験を共有'),box);input.select();}}catch(error){toast(error.message);}}
function showHelp(){const box=document.createElement('div');box.className='help-content';box.innerHTML=tr('<p class="dialog-lede">A time machine for the moment a small delay turns into a big incident.</p><ol><li>Play a scene. Each dot represents sampled work from the real simulation ledger.</li><li>Change design B. Both worlds receive the same visitors and the same slowdown.</li><li>Drag the clock back. Follow a single request to see exactly where it waited or failed.</li></ol><h3>What counts as a better outcome?</h3><p>Compare completions, timeouts, and rejections together. Rejecting quickly is not a success. The completion rate includes people who are still waiting. p95 measures successful requests only.</p><h3>What is being simulated?</h3><p>Finite server slots, database connections, FIFO waiting, per-attempt deadlines, real retry attempts, and a circuit breaker. A timeout can leave work running and occupying a slot. Database slowdown affects work while the fault is active.</p><p>The branch is recomputed from the beginning with the changed settings applied at the marked time. The earlier event history stays identical. This is a teaching model with synthetic service times, not a forecast of a real service.</p><h3>Keyboard</h3><p><kbd>Space</kbd> Play / pause · <kbd>←</kbd> / <kbd>→</kbd> move 1 second · <kbd>R</kbd> rewind. Native controls work with keyboard and touch.</p>','<p class="dialog-lede">小さな遅れが大きな障害になる、その瞬間を触って調べるタイムマシンです。</p><ol><li>実験を再生します。点は、計算で実際に発生した仕事の一部を表しています。</li><li>右の設計を変えます。左右には同じ利用者が来て、同じ故障が起きます。</li><li>時計を戻します。1人の利用者を選ぶと、どこで待ち、なぜ失敗したかを追えます。</li></ol><h3>何が「よい結果」？</h3><p>成功・時間切れ・拒否を一緒に見てください。早く断ることは成功には数えません。完了率の分母には、まだ待っている利用者も入ります。p95は、成功した利用者のうち95%が収まる待ち時間です。</p><h3>何を計算している？</h3><p>サーバーの処理枠、DBの接続数、先着順の待ち行列、応答を待つ期限、再試行、混雑時の遮断器です。利用者が待つのをやめても、すでに始まった仕事が処理枠を使い続ける場合があります。</p><p>分岐は、指定時刻から右の設定が変わる条件で最初から再計算します。それより前の出来事は同じです。処理時間やアクセス数は実験用の条件で、実サービスの性能予測ではありません。</p><h3>キーボード</h3><p><kbd>Space</kbd> 再生・停止 · <kbd>←</kbd> / <kbd>→</kbd> 1秒移動 · <kbd>R</kbd> 最初に戻る。各設定はキーボードやタッチでも操作できます。</p>');const link=document.createElement('a');link.href='https://github.com/dcftradingcrypt/forkline/blob/main/docs/MODEL.md';link.target='_blank';link.rel='noopener';link.textContent=tr('Read the complete model and assumptions','計算モデルと前提を読む');box.append(link);openDialog(tr('How Forkline works','Forklineの使い方'),box);}

$('play').onclick=togglePlay;$('restart').onclick=()=>{state.time=0;statsStamp=-1;render();};$('speed').onchange=()=>state.speed=Number($('speed').value);
$('timeline').oninput=()=>{state.time=Number($('timeline').value);state.playing=false;updatePlay();statsStamp=-1;render();};
$('request-select').onchange=()=>selectRequest($('request-select').value,false);
$('language').onclick=()=>{state.lang=state.lang==='ja'?'en':'ja';try{localStorage.setItem('forkline-language',state.lang);}catch{}translate();};
$('apply-fix').onclick=()=>{const preset=createScenario(state.scenarioId);state.config.variant={...preset.variant};state.time=Math.max(0,state.config.branchAt-2);state.playing=true;buildControls();updatePlay();calculate();toast(tr('Recommended changes applied. Replaying just before the branch.','改善案を適用しました。分岐の少し前から再生します。'));};
$('inject-fault').onclick=()=>{if(state.time>state.config.duration-10)state.time=Math.max(0,Math.min(state.config.duration-10,state.config.branchAt-2));state.config.fault={start:Math.round(state.time*2)/2,end:Math.min(state.config.duration,Math.round(state.time*2)/2+10),slowdown:16};state.playing=true;buildControls();updatePlay();calculate();toast(tr('A 10-second database slowdown affects both worlds.','両方の世界で、DBを10秒間遅くしました。'));};
$('branch-here').onclick=()=>{state.config.branchAt=Math.min(state.config.duration,Math.round(state.time*2)/2);calculate();toast(tr('Design B now changes from this point. Earlier events remain identical.','この時刻から右の設計が変わります。それ以前の出来事は同じです。'));};
$('export').onclick=showExport;$('share').onclick=share;$('help').onclick=showHelp;$('import').onclick=()=>$('import-file').click();
$('import-file').onchange=async()=>{const file=$('import-file').files[0];if(!file)return;try{if(file.size>MAX_IMPORT_BYTES)throw new Error(tr('Choose an experiment smaller than 64 KB.','64 KB以下の実験ファイルを選んでください。'));const exp=parseExperiment(await file.text());state.busy=true;state.config=exp.config;state.scenarioId=exp.view.scenarioId;state.time=exp.view.time;state.lang=exp.view.language;state.playing=false;state.selected=null;history.replaceState(null,'',location.pathname+location.search);translate();calculate();toast(tr('Experiment loaded. Press play to replay it.','実験を読み込みました。再生すると同じ結果を確認できます。'));}catch(error){toast(error.message);}finally{$('import-file').value='';}};
window.addEventListener('keydown',event=>{if(event.defaultPrevented)return;if(event.target.closest('input,select,textarea,button,a,summary,[contenteditable="true"]')||document.querySelector('dialog[open]'))return;if(event.code==='Space'){event.preventDefault();togglePlay();}else if(event.code==='ArrowLeft'||event.code==='ArrowRight'){event.preventDefault();state.time=Math.max(0,Math.min(state.config.duration,state.time+(event.code==='ArrowRight'?1:-1)));state.playing=false;updatePlay();statsStamp=-1;render();}else if(event.key.toLowerCase()==='r'){state.time=0;statsStamp=-1;render();}});
document.addEventListener('visibilitychange',()=>{state.lastFrame=0;});
function tick(timestamp){const dt=state.lastFrame?Math.min(0.1,(timestamp-state.lastFrame)/1000):0;state.lastFrame=timestamp;if(state.playing&&!state.busy&&state.result&&!document.hidden){state.time=Math.min(state.config.duration,state.time+dt*state.speed);if(state.time>=state.config.duration){state.playing=false;updatePlay();}}render();requestAnimationFrame(tick);}
translate();calculate();requestAnimationFrame(tick);
