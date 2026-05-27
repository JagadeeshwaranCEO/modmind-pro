# ModMind — Decision Support Layer for Reddit Mod Queues

## What it does
ModMind gives moderators full user context before they make any decision.
The moment a post or comment is submitted, ModMind silently fetches the
author's account age, karma, violation history, and calculates a risk score.
When a mod opens the queue, everything is already there — zero manual lookup.

## The problem it solves
Right now, every time a moderator reviews a reported post, they manually:
- Open the user's profile in a new tab
- Scroll through post and comment history
- Check modmail for prior warnings
- Cross-reference any prior bans

This takes 3–8 minutes per case. A subreddit with 50 daily reports loses
4–6 hours of mod time just gathering context — before a single decision is made.
ModMind eliminates this entirely.

## How it works
1. Post or comment submitted → trigger fires instantly
2. User context fetched from Reddit API in background
3. Risk score calculated (account age + karma + violation history)
4. Everything saved to Redis — ready before mod opens queue
5. Mod clicks [ModMind] View Context → sees full summary instantly

## Risk score formula
- Account age < 1 day: +20 points
- Account age < 7 days: +12 points
- Account age < 30 days: +6 points
- Karma < 0: +12 points
- Karma < 10: +6 points
- Each prior violation: +15 points
- Maximum score: 100

## Risk levels
- 🟢 LOW (0–34): routine review
- 🟡 MEDIUM (35–69): elevated attention
- 🔴 HIGH (70–100): immediate review required

## Target communities
1. r/news and large news subreddits — high report volume, multiple mods
2. r/gaming and gaming communities — frequent spam and harassment
3. r/mentalhealth and support subreddits — need consistent, careful moderation

## Measurable impact
- Reduces per-case context gathering from 5 minutes to under 10 seconds
- Works proactively — context ready before mod opens queue
- Violation history persists across sessions — builds institutional memory
- Graceful fallbacks — works even if Reddit API is slow or user is deleted

## Install
1. Install from Devvit App Directory
2. App auto-initialises on install
3. Every new post and comment is automatically tracked
4. Mods see [ModMind] View Context on every post menu
