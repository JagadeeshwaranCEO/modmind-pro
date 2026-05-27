import { TriggerContext } from '@devvit/public-api';
import {
  getNewAccountPosts,
  findSimilarDecisions,
  saveAlert,
  PatternAlert,
  UserContext,
} from './stateManager.js';

// ── Coordination detector ─────────────────────────────────────────────────
// Flags when multiple new accounts post within a short time window.
// This is the #1 signal of brigading, spam campaigns, and vote manipulation.

export async function detectCoordination(
  context: TriggerContext
): Promise<PatternAlert | null> {
  // Look at new account posts in the last 60 minutes
  const recentPosts = await getNewAccountPosts(60 * 60 * 1000, context);

  if (recentPosts.length < 3) return null;

  // Count unique authors
  const uniqueAuthors = new Set(recentPosts.map(p => p.authorId));

  // 3+ different new accounts posting in 60 min = coordination signal
  if (uniqueAuthors.size >= 3) {
    const confidence = Math.min(
      40 + (uniqueAuthors.size * 15), // more accounts = higher confidence
      95
    );

    const alert: PatternAlert = {
      type: 'coordinated_attack',
      confidence,
      details: `${uniqueAuthors.size} new accounts posted within 60 minutes. Possible brigading or spam campaign.`,
      postIds: recentPosts.map(p => p.postId),
      timestamp: Date.now(),
    };

    await saveAlert(alert, context);
    return alert;
  }

  return null;
}

// ── Repeat offender detector ──────────────────────────────────────────────
// Flags users who have been actioned multiple times.

export async function detectRepeatOffender(
  ctx: UserContext,
  context: TriggerContext
): Promise<PatternAlert | null> {
  if (ctx.violations.length < 2) return null;

  // Check how many violations in the last 7 days
  const recentViolations = ctx.violations.filter(
    v => v.timestamp > Date.now() - 7 * 24 * 60 * 60 * 1000
  );

  if (recentViolations.length < 2) return null;

  const confidence = Math.min(50 + (recentViolations.length * 15), 95);

  const alert: PatternAlert = {
    type: 'repeat_offender',
    confidence,
    details: `u/${ctx.username} has ${recentViolations.length} violations in the last 7 days.`,
    postIds: [],
    timestamp: Date.now(),
  };

  await saveAlert(alert, context);
  return alert;
}

// ── Pattern match detector ────────────────────────────────────────────────
// Compares new user profile against historical removal patterns.
// If 70%+ of similar users were removed — flag it.

export async function detectPatternMatch(
  ctx: UserContext,
  context: TriggerContext
): Promise<PatternAlert | null> {
  const { removals, total, removalRate } = await findSimilarDecisions(
    ctx.username,
    ctx.accountAgeDays,
    ctx.karma,
    context
  );

  // Need at least 5 historical cases to be meaningful
  if (total < 5) return null;

  // 70%+ removal rate for similar profiles = pattern match
  if (removalRate < 70) return null;

  const confidence = Math.min(removalRate, 93);

  const alert: PatternAlert = {
    type: 'pattern_match',
    confidence,
    details: `${removalRate}% of users with similar profile (${ctx.accountAgeDays}d old, ${ctx.karma} karma) were removed. Based on ${total} historical cases.`,
    postIds: [],
    timestamp: Date.now(),
  };

  await saveAlert(alert, context);
  return alert;
}

// ── Run all detectors ─────────────────────────────────────────────────────

export async function runAllDetectors(
  ctx: UserContext,
  context: TriggerContext
): Promise<PatternAlert[]> {
  const alerts: PatternAlert[] = [];

  const [coordination, repeatOffender, patternMatch] = await Promise.all([
    detectCoordination(context).catch(() => null),
    detectRepeatOffender(ctx, context).catch(() => null),
    detectPatternMatch(ctx, context).catch(() => null),
  ]);

  if (coordination)   alerts.push(coordination);
  if (repeatOffender) alerts.push(repeatOffender);
  if (patternMatch)   alerts.push(patternMatch);

  return alerts;
}
