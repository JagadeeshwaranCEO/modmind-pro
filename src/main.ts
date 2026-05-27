import { Devvit } from '@devvit/public-api';
import { buildContext } from './contextBuilder.js';
import {
  saveContext,
  getContext,
  logDecision,
  trackNewAccount,
  getAlerts,
  ModDecision,
} from './stateManager.js';
import { runAllDetectors } from './detector.js';

Devvit.configure({
  redditAPI: true,
  redis: true,
});

// ── PostSubmit: proactive context + coordination tracking ─────────────────
Devvit.addTrigger({
  event: 'PostSubmit',
  async onEvent(event, context) {
    try {
      const post = event.post;
      if (!post) return;

      const authorId = (post as any).authorId;
      if (!authorId) return;

      const user = await context.reddit.getUserById(authorId).catch(() => null);
      if (!user) return;

      console.log('[ModMind] PostSubmit:', post.title, '| author:', user.username);

      // Build context
      const userCtx = await buildContext(
        user.username,
        'post',
        post.title,
        context
      );

      await saveContext(post.id, userCtx, context);

      // Track new accounts for coordination detection
      if (userCtx.accountAgeDays < 30) {
        await trackNewAccount(authorId, post.id, context);
        console.log('[ModMind] New account tracked for coordination detection');
      }

      // Run all detectors
      const alerts = await runAllDetectors(userCtx, context);
      if (alerts.length > 0) {
        console.log('[ModMind] ALERTS FIRED:', alerts.length);
        alerts.forEach(a =>
          console.log(`  → ${a.type} | confidence: ${a.confidence}% | ${a.details}`)
        );
      }

      console.log('[ModMind] Context ready | risk:', userCtx.riskScore);
    } catch (err) {
      console.error('[ModMind] PostSubmit error:', err);
    }
  },
});

// ── CommentSubmit: proactive context ─────────────────────────────────────
Devvit.addTrigger({
  event: 'CommentSubmit',
  async onEvent(event, context) {
    try {
      const comment = event.comment;
      if (!comment) return;

      const authorId = (comment as any).authorId;
      if (!authorId) return;

      const user = await context.reddit.getUserById(authorId).catch(() => null);
      if (!user) return;

      const userCtx = await buildContext(
        user.username,
        'comment',
        comment.body,
        context
      );

      await saveContext(comment.id, userCtx, context);
      console.log('[ModMind] Comment context ready | risk:', userCtx.riskScore);
    } catch (err) {
      console.error('[ModMind] CommentSubmit error:', err);
    }
  },
});

// ── ModAction: log every decision permanently ─────────────────────────────
Devvit.addTrigger({
  event: 'ModAction',
  async onEvent(event, context) {
    try {
      if (event.action === 'dev_platform_app_changed') return;

      const postId = event.targetPost?.id;
      const username = event.targetUser?.name;
      const subredditName = event.subreddit?.name;
      if (!postId || !username) return;

      // Load context we already built at submit time
      const ctx = await getContext(postId, context);

      const decision: ModDecision = {
        postId,
        postTitle: event.targetPost?.title ?? '',
        username,
        action: event.action,
        riskScoreAtDecision: ctx?.riskScore ?? 50,
        accountAgeDays: ctx?.accountAgeDays ?? 0,
        karma: ctx?.karma ?? 0,
        timestamp: Date.now(),
        subreddit: subredditName ?? '',
      };

      await logDecision(decision, context);

      // Re-run detectors after decision — repeat offender check
      if (ctx) {
        const alerts = await runAllDetectors(ctx, context);
        if (alerts.length > 0) {
          console.log('[ModMind] Post-decision alerts:', alerts.length);
        }
      }
    } catch (err) {
      console.error('[ModMind] ModAction error:', err);
    }
  },
});

// ── AppInstall ────────────────────────────────────────────────────────────
Devvit.addTrigger({
  event: 'AppInstall',
  async onEvent(event, context) {
    try {
      await context.redis.set('modmind:installed', Date.now().toString());
      await context.redis.set('decisions:list', JSON.stringify([]));
      await context.redis.set('alerts:list', JSON.stringify([]));
      await context.redis.set('accounts:new', JSON.stringify([]));
      console.log('[ModMind] App installed — all state initialised.');
    } catch (err) {
      console.error('[ModMind] AppInstall error:', err);
    }
  },
});

// ── Menu: View Context ────────────────────────────────────────────────────
Devvit.addMenuItem({
  label: '[ModMind] View Context',
  location: 'post',
  forUserType: 'moderator',
  async onPress(event, context) {
    try {
      const ctx = await getContext(event.targetId, context);
      if (!ctx) {
        context.ui.showToast('⏳ Context not ready — try again in a moment.');
        return;
      }

      const riskLabel =
        ctx.riskScore >= 70 ? '🔴 HIGH' :
        ctx.riskScore >= 35 ? '🟡 MEDIUM' : '🟢 LOW';

      const violationText =
        ctx.violations.length === 0
          ? 'No violations'
          : `${ctx.violations.length} violation(s)`;

      context.ui.showToast(
        `u/${ctx.username} | ${ctx.accountAgeDays}d old | ${ctx.karma} karma | Risk: ${riskLabel} (${ctx.riskScore}/100) | ${violationText}`
      );
    } catch (err) {
      context.ui.showToast('Something went wrong. Please try again.');
    }
  },
});

// ── Menu: View Alerts ─────────────────────────────────────────────────────
Devvit.addMenuItem({
  label: '[ModMind] 🚨 View Alerts',
  location: 'subreddit',
  forUserType: 'moderator',
  async onPress(_, context) {
    try {
      const alerts = await getAlerts(context);
      if (alerts.length === 0) {
        context.ui.showToast('✅ No active alerts — community looks clean.');
        return;
      }

      const latest = alerts[0];
      context.ui.showToast(
        `🚨 ${alerts.length} alert(s) | Latest: ${latest.type} | Confidence: ${latest.confidence}% | ${latest.details}`
      );
    } catch (err) {
      context.ui.showToast('Could not load alerts.');
    }
  },
});

export default Devvit;
