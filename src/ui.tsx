import { Devvit, Context } from '@devvit/public-api';
import { getContext } from './stateManager.js';

export function renderContextPanel(context: Context) {
  const postId = context.postId ?? '';

  const [ctxData, setCtxData] = Devvit.useState<string>('loading');

  Devvit.useAsync(async () => {
    const ctx = await getContext(postId, context as any);
    if (!ctx) {
      setCtxData('none');
      return;
    }
    setCtxData(JSON.stringify(ctx));
  });

  if (ctxData === 'loading') {
    return (
      <vstack height="100%" width="100%" alignment="center middle">
        <text size="large">Loading context...</text>
      </vstack>
    );
  }

  if (ctxData === 'none') {
    return (
      <vstack height="100%" width="100%" alignment="center middle" gap="small">
        <text size="large" weight="bold">No context found</text>
        <text color="secondary">Take a mod action on this post first.</text>
      </vstack>
    );
  }

  const ctx = JSON.parse(ctxData);

  const riskColor = ctx.riskScore >= 70 ? 'red' : ctx.riskScore >= 35 ? 'orange' : 'green';
  const riskLabel = ctx.riskScore >= 70 ? 'HIGH RISK' : ctx.riskScore >= 35 ? 'MEDIUM RISK' : 'LOW RISK';

  return (
    <vstack width="100%" height="100%" gap="small" padding="medium">

      <text size="xlarge" weight="bold">ModMind Context</text>

      <hstack width="100%" gap="medium">
        <vstack grow gap="xsmall">
          <text size="xsmall" color="secondary">USER</text>
          <text size="large" weight="bold">u/{ctx.username}</text>
        </vstack>
        <vstack alignment="end" gap="xsmall">
          <text size="xsmall" color="secondary">RISK SCORE</text>
          <text size="large" weight="bold">{ctx.riskScore}/100</text>
          <text size="xsmall">{riskLabel}</text>
        </vstack>
      </hstack>

      <hstack width="100%" gap="medium">
        <vstack grow gap="xsmall">
          <text size="xsmall" color="secondary">ACCOUNT AGE</text>
          <text size="medium">{ctx.accountAgeDays} days</text>
        </vstack>
        <vstack grow gap="xsmall">
          <text size="xsmall" color="secondary">KARMA</text>
          <text size="medium">{ctx.karma}</text>
        </vstack>
        <vstack grow gap="xsmall">
          <text size="xsmall" color="secondary">VIOLATIONS</text>
          <text size="medium">{ctx.violations.length}</text>
        </vstack>
      </hstack>

      <text size="xsmall" color="secondary">
        Context fetched {Math.floor((Date.now() - ctx.fetchedAt) / 60000)} min ago
      </text>

    </vstack>
  );
}
