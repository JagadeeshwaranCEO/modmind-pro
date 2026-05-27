import { TriggerContext } from '@devvit/public-api';

// ── Types ──────────────────────────────────────────────────────────────────

export interface Violation {
  type: string;
  action: string;
  timestamp: number;
}

export interface UserContext {
  username: string;
  accountAgeDays: number;
  karma: number;
  violations: Violation[];
  riskScore: number;
  fetchedAt: number;
}

export interface ModDecision {
  postId: string;
  postTitle: string;
  username: string;
  action: string;          // removelink, spamlink, approvelink etc
  riskScoreAtDecision: number;
  accountAgeDays: number;
  karma: number;
  timestamp: number;
  subreddit: string;
}

export interface PatternAlert {
  type: 'coordinated_attack' | 'repeat_offender' | 'pattern_match';
  confidence: number;       // 0-100
  details: string;
  postIds: string[];
  timestamp: number;
}

// ── Redis key schema ───────────────────────────────────────────────────────
// ctx:{postId}            → UserContext
// violations:{username}   → Violation[]
// decisions:list          → string[] of postIds (last 500)
// decisions:{postId}      → ModDecision
// accounts:new            → string[] of {accountId}:{timestamp}:{postId}
// alerts:list             → PatternAlert[]

// ── Risk score ────────────────────────────────────────────────────────────

export function calcRiskScore(
  accountAgeDays: number,
  karma: number,
  violations: Violation[]
): number {
  let score = 0;
  if (accountAgeDays < 1)        score += 20;
  else if (accountAgeDays < 7)   score += 12;
  else if (accountAgeDays < 30)  score += 6;
  else if (accountAgeDays < 90)  score += 2;
  if (karma < 0)        score += 12;
  else if (karma < 10)  score += 6;
  else if (karma < 100) score += 2;
  score += violations.length * 15;
  return Math.min(score, 100);
}

// ── Context ────────────────────────────────────────────────────────────────

export async function saveContext(
  targetId: string,
  ctx: UserContext,
  context: TriggerContext
): Promise<void> {
  await context.redis.set(`ctx:${targetId}`, JSON.stringify(ctx));
}

export async function getContext(
  targetId: string,
  context: TriggerContext
): Promise<UserContext | null> {
  const raw = await context.redis.get(`ctx:${targetId}`);
  return raw ? JSON.parse(raw) : null;
}

// ── Violations ────────────────────────────────────────────────────────────

export async function logViolation(
  username: string,
  violation: Omit<Violation, 'timestamp'>,
  context: TriggerContext
): Promise<void> {
  const key = `violations:${username}`;
  let existing: Violation[] = [];
  const raw = await context.redis.get(key);
  if (raw) existing = JSON.parse(raw);
  existing.push({ ...violation, timestamp: Date.now() });
  if (existing.length > 20) existing = existing.slice(-20);
  await context.redis.set(key, JSON.stringify(existing));
}

export async function getViolations(
  username: string,
  context: TriggerContext
): Promise<Violation[]> {
  const raw = await context.redis.get(`violations:${username}`);
  return raw ? JSON.parse(raw) : [];
}

// ── Decision logger ────────────────────────────────────────────────────────

export async function logDecision(
  decision: ModDecision,
  context: TriggerContext
): Promise<void> {
  // Save full decision object
  await context.redis.set(
    `decisions:${decision.postId}`,
    JSON.stringify(decision)
  );

  // Maintain a list of last 500 decision IDs for pattern matching
  const listRaw = await context.redis.get('decisions:list');
  const list: string[] = listRaw ? JSON.parse(listRaw) : [];
  list.unshift(decision.postId);
  if (list.length > 500) list.pop();
  await context.redis.set('decisions:list', JSON.stringify(list));

  // Log removals and spam as violations against the user
  if (decision.action === 'removelink' || decision.action === 'spamlink') {
    await logViolation(
      decision.username,
      { type: decision.action, action: 'removed' },
      context
    );
    console.log('[ModMind] Decision logged — violation recorded for:', decision.username);
  }

  console.log('[ModMind] Decision logged:', decision.action, 'on', decision.postTitle);
}

export async function getRecentDecisions(
  count: number,
  context: TriggerContext
): Promise<ModDecision[]> {
  const listRaw = await context.redis.get('decisions:list');
  if (!listRaw) return [];
  const ids: string[] = JSON.parse(listRaw);
  const recent = ids.slice(0, count);
  const decisions = await Promise.all(
    recent.map(async id => {
      const raw = await context.redis.get(`decisions:${id}`);
      return raw ? JSON.parse(raw) as ModDecision : null;
    })
  );
  return decisions.filter(Boolean) as ModDecision[];
}

// ── New account tracker (for coordination detection) ─────────────────────

export async function trackNewAccount(
  authorId: string,
  postId: string,
  context: TriggerContext
): Promise<void> {
  const key = 'accounts:new';
  const raw = await context.redis.get(key);
  const accounts: string[] = raw ? JSON.parse(raw) : [];

  // Store as "authorId:timestamp:postId"
  accounts.unshift(`${authorId}:${Date.now()}:${postId}`);

  // Keep last 200 new account posts
  if (accounts.length > 200) accounts.pop();
  await context.redis.set(key, JSON.stringify(accounts));
}

export async function getNewAccountPosts(
  windowMs: number,
  context: TriggerContext
): Promise<Array<{authorId: string, timestamp: number, postId: string}>> {
  const raw = await context.redis.get('accounts:new');
  if (!raw) return [];
  const accounts: string[] = JSON.parse(raw);
  const cutoff = Date.now() - windowMs;
  return accounts
    .map(entry => {
      const [authorId, ts, postId] = entry.split(':');
      return { authorId, timestamp: parseInt(ts), postId };
    })
    .filter(a => a.timestamp > cutoff);
}

// ── Pattern matching ──────────────────────────────────────────────────────

export async function findSimilarDecisions(
  username: string,
  accountAgeDays: number,
  karma: number,
  context: TriggerContext
): Promise<{removals: number, total: number, removalRate: number}> {
  const decisions = await getRecentDecisions(100, context);
  if (decisions.length === 0) return { removals: 0, total: 0, removalRate: 0 };

  // Find decisions on users with similar profile
  const similar = decisions.filter(d =>
    Math.abs(d.accountAgeDays - accountAgeDays) < 7 &&
    Math.abs(d.karma - karma) < 50
  );

  const removals = similar.filter(d =>
    d.action === 'removelink' || d.action === 'spamlink'
  ).length;

  const removalRate = similar.length > 0
    ? Math.round((removals / similar.length) * 100)
    : 0;

  return { removals, total: similar.length, removalRate };
}

// ── Save alerts ───────────────────────────────────────────────────────────

export async function saveAlert(
  alert: PatternAlert,
  context: TriggerContext
): Promise<void> {
  const raw = await context.redis.get('alerts:list');
  const alerts: PatternAlert[] = raw ? JSON.parse(raw) : [];
  alerts.unshift(alert);
  if (alerts.length > 50) alerts.pop();
  await context.redis.set('alerts:list', JSON.stringify(alerts));
  console.log('[ModMind] ALERT:', alert.type, '| confidence:', alert.confidence);
}

export async function getAlerts(
  context: TriggerContext
): Promise<PatternAlert[]> {
  const raw = await context.redis.get('alerts:list');
  return raw ? JSON.parse(raw) : [];
}
