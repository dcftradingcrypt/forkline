const policy = {
  workers: 12, dbConnections: 4, serviceMs: 45, dbMs: 95, queueLimit: 100,
  timeoutMs: 1600, maxRetries: 2, retryDelayMs: 80, jitter: false, circuitBreaker: false,
};

export const SCENARIOS = [
  {
    id: 'surge',
    name: { en: 'The midnight drop', ja: '午前0時の販売開始' },
    subtitle: { en: 'One launch. Two very different queues.', ja: '同じアクセス急増。分かれる2つの結末。' },
    explanation: {
      en: 'A launch overwhelms four database connections. More application workers alone cannot fix that bottleneck. The alternate future adds database capacity and limits retries; that costs more capacity but lets the queue drain.',
      ja: '販売開始でアクセスが急増。データベースの接続4本が詰まります。別の未来ではDBの接続を増やし、再試行を制限。増設の代わりに、待ち行列を短くします。',
    },
    config: {
      version: 1, seed: 42, duration: 60, branchAt: 12,
      workload: { baseRps: 24, peakRps: 90, burstStart: 12, burstEnd: 34 },
      fault: { start: 22, end: 28, slowdown: 2.5 },
      baseline: { ...policy },
      variant: { ...policy, workers: 24, dbConnections: 12, maxRetries: 1, retryDelayMs: 450, jitter: true },
    },
  },
  {
    id: 'retry',
    name: { en: 'The retry avalanche', ja: '再試行の雪崩' },
    subtitle: { en: 'Trying harder can make recovery harder.', ja: 'もう一度。それが混雑を大きくする。' },
    explanation: {
      en: 'A slow database makes calls time out. Every immediate retry adds more work while old calls are still running. The alternate future keeps the same hardware, uses a shorter waiting queue, allows more response time and backs off with jitter for at most one retry. Some requests are rejected sooner so recovery remains possible.',
      ja: 'DBが遅くなると応答待ちが期限切れに。古い処理が残ったまま再試行が追加されます。別の未来では同じ設備で行列を短くし、応答を待つ時間を延長。再試行は間隔をばらつかせて1回まで。早く断る代わりに、復旧できる余裕を残します。',
    },
    config: {
      version: 1, seed: 73, duration: 60, branchAt: 12,
      workload: { baseRps: 24, peakRps: 32, burstStart: 12, burstEnd: 35 },
      fault: { start: 17, end: 30, slowdown: 7 },
      baseline: { ...policy, workers: 16, dbConnections: 4, queueLimit: 140, timeoutMs: 900, maxRetries: 4, retryDelayMs: 30 },
      variant: { ...policy, workers: 16, dbConnections: 4, queueLimit: 20, timeoutMs: 1500, maxRetries: 1, retryDelayMs: 750, jitter: true },
    },
  },
  {
    id: 'outage',
    name: { en: 'The slow dependency', ja: '止まりかけた依存先' },
    subtitle: { en: 'Protect the system by saying “try later.”', ja: '「今は無理」と返して、連鎖を止める。' },
    explanation: {
      en: 'The database nearly stops for ten seconds. A circuit breaker cannot save requests during the fault: it rejects them quickly. It can preserve space for recovery instead of filling every worker with abandoned work.',
      ja: 'DBが10秒間ほぼ停止。遮断器は障害中のリクエストを救えません。早く断ることで、古い処理で埋まるのを防ぎ、復旧後のための余裕を残します。',
    },
    config: {
      version: 1, seed: 108, duration: 60, branchAt: 12,
      workload: { baseRps: 25, peakRps: 38, burstStart: 12, burstEnd: 40 },
      fault: { start: 18, end: 28, slowdown: 80 },
      baseline: { ...policy, workers: 16, queueLimit: 120, timeoutMs: 1200, maxRetries: 3, retryDelayMs: 70 },
      variant: { ...policy, workers: 16, queueLimit: 40, timeoutMs: 1200, maxRetries: 1, retryDelayMs: 600, jitter: true, circuitBreaker: true },
    },
  },
];

export function createScenario(id) {
  const scenario = SCENARIOS.find(item => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}`);
  return structuredClone(scenario.config);
}
