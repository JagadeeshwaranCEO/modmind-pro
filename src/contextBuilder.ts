import { TriggerContext } from '@devvit/public-api';
import { UserContext, calcRiskScore, getViolations } from './stateManager.js';

export async function buildContext(
  username: string,
  contentType: 'post' | 'comment',
  contentSnippet: string,
  context: TriggerContext
): Promise<UserContext> {

  console.log('[ModMind] Building context for:', username);

  // Edge case: empty username
  if (!username || username === 'undefined') {
    return fallbackContext('unknown', contentType, 50);
  }

  // Parallel fetch — user data + violation history at same time
  const [user, violations] = await Promise.all([
    context.reddit.getUserByUsername(username).catch(() => null),
    getViolations(username, context).catch(() => []),
  ]);

  // Edge case: deleted, suspended, or shadowbanned account
  if (!user) {
    console.log('[ModMind] User not found — using fallback:', username);
    return fallbackContext(username, contentType, 60);
  }

  const accountAgeDays = Math.floor(
    (Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24)
  );
  const karma = (user.commentKarma ?? 0) + (user.linkKarma ?? 0);
  const riskScore = calcRiskScore(accountAgeDays, karma, violations);

  console.log('[ModMind] User fetched:', username);
  console.log('[ModMind] Account age (days):', accountAgeDays);
  console.log('[ModMind] Karma:', karma);
  console.log('[ModMind] Risk score:', riskScore);
  console.log('[ModMind] Prior violations:', violations.length);

  return {
    username,
    accountAgeDays,
    karma,
    violations,
    riskScore,
    fetchedAt: Date.now(),
  };
}

// Safe fallback for any error case
function fallbackContext(
  username: string,
  contentType: 'post' | 'comment',
  riskScore: number
): UserContext {
  return {
    username,
    accountAgeDays: 0,
    karma: 0,
    violations: [],
    riskScore,
    fetchedAt: Date.now(),
  };
}
