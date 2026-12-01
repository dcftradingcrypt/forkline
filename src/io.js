import { validateConfig } from './engine.js';

export const MAX_IMPORT_BYTES = 65536;
export const MAX_FRAGMENT_LENGTH = 16000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function validView(view, config) {
  const source = view && typeof view === 'object' ? view : {};
  return {
    scenarioId: ['surge','retry','outage'].includes(source.scenarioId) ? source.scenarioId : 'surge',
    time: Number.isFinite(source.time) ? Math.max(0, Math.min(config.duration, source.time)) : 0,
    language: source.language === 'en' ? 'en' : 'ja',
  };
}

export function makeExperiment(config, view = {}) {
  const clean = validateConfig(config);
  return { format:'forkline', version:1, config:clean, view:validView(view, clean) };
}

export function parseExperiment(text) {
  if (typeof text !== 'string' || encoder.encode(text).length > MAX_IMPORT_BYTES) throw new Error('Experiment must be 64 KB or smaller.');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a Forkline experiment.');
  if (data.format !== undefined) {
    if (data.format !== 'forkline' || data.version !== 1) throw new Error('Unsupported experiment format or version.');
    return makeExperiment(data.config, data.view);
  }
  return makeExperiment(data);
}

export function encodeFragment(config, view) {
  const bytes = encoder.encode(JSON.stringify(makeExperiment(config, view)));
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  const fragment = '#v1=' + btoa(raw).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
  if (fragment.length > MAX_FRAGMENT_LENGTH) throw new Error('Experiment is too large to share as a URL. Export JSON instead.');
  return fragment;
}

export function decodeFragment(fragment) {
  if (typeof fragment !== 'string' || fragment.length > MAX_FRAGMENT_LENGTH || !/^#v1=[A-Za-z0-9_-]+$/.test(fragment)) throw new Error('Invalid experiment link.');
  try {
    let encoded = fragment.slice(4).replaceAll('-','+').replaceAll('_','/');
    encoded += '='.repeat((4 - encoded.length % 4) % 4);
    const raw = atob(encoded);
    return parseExperiment(decoder.decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
  } catch (error) {
    throw new Error(`Cannot open this experiment: ${error.message}`);
  }
}

export function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
}

export function metricsCSV(result) {
  const keys = ['arrived','success','timeout','rejected','pending','retries','p95Ms','successRate','queuePeak','throughput'];
  const rows = [['world','time_seconds',...keys,'worker_active','gateway_queued','database_active','database_queued']];
  for (const side of ['baseline','variant']) {
    for (const f of result[side].frames) {
      rows.push([side,f.time,...keys.map(k => f.metrics[k] ?? ''),f.nodes.worker.active,f.nodes.gateway.queued,f.nodes.database.active,f.nodes.database.queued]);
    }
  }
  return rows.map(row => row.map(v => typeof v === 'number' ? Number(v.toFixed(6)) : v).join(',')).join('\r\n') + '\r\n';
}

function chart(result, getValue, title) {
  const width = 920, height = 210, pad = 28;
  const series = [result.baseline.frames, result.variant.frames];
  const max = Math.max(1,...series.flatMap(frames => frames.map(getValue)));
  const path = frames => frames.map((f,i) => `${i ? 'L' : 'M'}${(pad + f.time / result.config.duration * (width-pad*2)).toFixed(1)},${(height-pad - getValue(f)/max * (height-pad*2)).toFixed(1)}`).join(' ');
  return `<figure><figcaption>${escapeHTML(title)}</figcaption><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(title)}"><rect width="${width}" height="${height}" fill="#101d2b" rx="12"/><path d="M${pad} ${height-pad}H${width-pad}" stroke="#466070"/><path d="${path(series[0])}" fill="none" stroke="#ff937f" stroke-width="2.5"/><path d="${path(series[1])}" fill="none" stroke="#69dfbb" stroke-width="2.5"/><text x="${pad}" y="18" fill="#d8e5ed" font-size="12">${max.toFixed(1)}</text><text x="${pad}" y="${height-7}" fill="#d8e5ed" font-size="12">0s</text><text x="${width-pad-30}" y="${height-7}" fill="#d8e5ed" font-size="12">${result.config.duration}s</text></svg></figure>`;
}

export function experimentReport(result, { language='ja', scenarioName='Forkline experiment', requestId, scenarioId='surge', time=result.config.duration } = {}) {
  const ja = language !== 'en';
  const t = (en,jp) => ja ? jp : en;
  const a = result.baseline.summary, b = result.variant.summary;
  const number = n => Number(n || 0).toLocaleString(ja ? 'ja-JP' : 'en-US');
  const rows = [
    [t('Arrivals','到着した利用者'),number(a.arrived),number(b.arrived)],
    [t('Completed','成功'),number(a.success),number(b.success)],
    [t('Timed out','時間切れ'),number(a.timeout),number(b.timeout)],
    [t('Rejected','受付を拒否'),number(a.rejected),number(b.rejected)],
    [t('Still pending at cutoff','終了時に処理中'),number(a.pending),number(b.pending)],
    [t('Retry attempts','再試行'),number(a.retries),number(b.retries)],
    [t('Successful-request p95','成功した利用者の待ち時間 p95'),a.p95Ms == null ? '—' : `${Math.round(a.p95Ms)} ms`,b.p95Ms == null ? '—' : `${Math.round(b.p95Ms)} ms`],
    [t('Peak queue','最大待ち行列'),number(a.queuePeak),number(b.queuePeak)],
  ];
  let traces = '';
  if (Number.isInteger(requestId)) {
    traces = `<h2>${t('One request, two futures','1人の利用者、2つの未来')} · #${requestId}</h2><div class="traces">` + ['baseline','variant'].map((side,i) => {
      const req = result[side].requests.find(r => r.id === requestId);
      if (!req) return '';
      return `<section><h3>${i ? t('Changed future','変更した未来') : t('Original future','元の未来')}</h3><ol>${req.events.map(e => `<li><time>${e.time.toFixed(3)}s</time> ${escapeHTML(e.kind)} · ${escapeHTML(e.node)}${e.reason ? ' — '+escapeHTML(e.reason) : ''}</li>`).join('')}</ol></section>`;
    }).join('')+'</div>';
  }
  return `<!doctype html><html lang="${ja ? 'ja' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>Forkline · ${escapeHTML(scenarioName)}</title><style>body{margin:0;background:#f3f2eb;color:#142436;font:16px/1.6 system-ui,sans-serif}main{max-width:960px;margin:auto;padding:56px 24px}h1{font-size:clamp(30px,5vw,52px);line-height:1.1;letter-spacing:-2px}h2{margin-top:40px}.brand{font-weight:800;letter-spacing:4px;font-size:14px}.lede{font-size:20px;max-width:720px}.muted{color:#506170;font-size:14px}table{border-collapse:collapse;width:100%;background:#fff}th,td{padding:14px;text-align:left;border-bottom:1px solid #d9dfdf}th:nth-child(2){color:#b74d35}th:nth-child(3){color:#11795f}figure{margin:28px 0}figcaption{font-weight:700;margin:0 0 10px}svg{width:100%;display:block}.legend{display:flex;gap:20px}.coral{color:#bd4e35}.green{color:#08785d}.traces{display:grid;grid-template-columns:1fr 1fr;gap:24px}li{margin:8px 0}time{font-variant-numeric:tabular-nums}pre{white-space:pre-wrap;word-break:break-word;background:#fff;padding:20px;font-size:13px}a{color:#176e81}@media(max-width:600px){.traces{grid-template-columns:1fr}th,td{padding:9px;font-size:14px}}@media print{main{padding:0}body{background:white}figure{break-inside:avoid}}</style></head><body><main><div class="brand">FORKLINE / INCIDENT TIME MACHINE</div><h1>${escapeHTML(scenarioName)}</h1><p class="lede">${t('The same traffic. The same fault. Two possible futures.','同じ利用者。同じ故障。変えた設定から、2つの未来。')}</p><p class="muted">${t('Seed','シード')} ${result.config.seed} · ${result.config.duration}s · ${t('Change applied at','対策の開始')} ${result.config.branchAt}s · ${t('Report generated','レポート作成')} ${new Date().toISOString()}</p><table><thead><tr><th>${t('Full experiment','実験全体')}</th><th>${t('Original future','元の未来')}</th><th>${t('Changed future','変更した未来')}</th></tr></thead><tbody>${rows.map(row => '<tr>'+row.map(v=>`<td>${escapeHTML(v)}</td>`).join('')+'</tr>').join('')}</tbody></table><p class="muted">${t('Outcomes count logical requests once. Pending requests remain pending at the time limit. p95 includes successful requests only. Rejecting quickly is not success.','成功・時間切れ・拒否は利用者ごとに1回だけ数えます。終了時に処理中の利用者は未完了のままです。p95は成功した利用者だけの値です。早く拒否することは成功に数えません。')}</p><div class="legend"><span class="coral">● ${t('Original','元の未来')}</span><span class="green">● ${t('Changed','変更した未来')}</span></div>${chart(result,f=>f.nodes.gateway.queued+f.nodes.database.queued,t('Waiting work over time','待ち行列の変化'))}${chart(result,f=>f.metrics.throughput,t('Successful completions per second','1秒あたりの成功数'))}${traces}<h2>${t('Reproduce this experiment','この実験を再現する')}</h2><p>${t('The complete configuration is below. Save the JSON and import it into Forkline.','下のJSONを保存し、Forklineの「読み込む」で開くと再現できます。')}</p><pre>${escapeHTML(JSON.stringify(makeExperiment(result.config,{scenarioId,time,language}),null,2))}</pre><h2>${t('Model boundaries','このモデルの範囲')}</h2><p>${t('A deterministic educational model with finite worker and database pools, queues, timeouts, retries, and a circuit breaker. Service times and traffic are synthetic inputs. This is not a production capacity forecast. A timeout does not necessarily cancel work already running.','有限の処理枠・データベース接続・待ち行列・時間切れ・再試行・遮断器を持つ、学習用の再現可能なモデルです。処理時間やアクセス数は実験条件で、実サービスの性能予測ではありません。時間切れになっても、実行中の仕事は残る場合があります。')}</p><p><a href="https://dcftradingcrypt.github.io/forkline/">Forkline</a> · <a href="https://github.com/dcftradingcrypt/forkline">Source & model documentation</a></p></main></body></html>`;
}
