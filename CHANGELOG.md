# Changes

## Site 1.1.0 and LiveSplit 1.2.0
- Track solo Black Ops IV runs with automatic map detection or LiveSplit map labels.
- Show game names consistently in alerts, replies and LiveSplit.
- Require at least one split before the finish except on Classified and The Giant.
- Improve settings scrolling and add a Copy error button.

## 1.0.5
- Include IGT in the public runner timer response, alongside the existing split IGT.
- Automatically prioritize fresh LiveSplit uploads while preserving the saved therun.gg fallback.
- Resume fallback after addon disconnect at a safe run/reset boundary; suppress duplicate history and alerts during handover.
- Drain stale queued addon snapshots without reclaiming ownership of old attempts.

## 1.0.4
- Add user-supplied Mega Gums WR split times: DE Rocket 5:45 and Revelations Beast Enter 6:44.
- Use split/splits throughout website, bot replies, help and addon settings (addon 1.0.6).
- Look up WR times using resolved split names, including custom names mapped by autosplitter hints.
- Explain missing WR split coverage separately from unloaded or changed WR records.

## Website/bot 1.0.3 and LiveSplit addon 1.0.5 — October 13, 2026

- Activity scroller resolves canonical checkpoint names with the same aliases and run context as the runner panel.
- Revelations uses Beast Enter and Beast Exit everywhere. Old Beast, Exit and Squid Leave names remain accepted, including saved aliases and existing Discord alert rules.

## Website/bot 1.0.2 and LiveSplit addon 1.0.4 — October 13, 2026

- Optional LiveSplit IGT beside RTA in live runs, checkpoints, activity, commands and alerts. Missing game time stays absent; RTA still drives comparisons.
- BO3-only game selector and recognition of Black Ops III Zombies names.
- Read gum category and validate explicit speedrun type from Additional Info. Preserve saved settings and aliases.
- BO2 remains private and is not included in this update.

## LiveSplit addon 0.2.8 — October 7, 2026

- Background update checks in addon settings, without interrupting runs.
- Signed-in website notices show the last reported addon version.
- Important compatibility updates are highlighted; installation stays manual.

## LiveSplit addon 0.2.7 — October 7, 2026

- Require a recognized BO3 game and supported map before uploading.
- Prevent saved map overrides from relabeling other games or maps.
- Show tracking-paused guidance for unsupported split files.

## Bot 0.9.0 — October 7, 2026

- Compact, automatically scrolling runner activity with pause and hide controls.
- Public split, reset, finish and PB updates.
- Four runners per page, name search and last-active details.
- Offline activity is hidden after five minutes; archived run history stays private.
- Inquiry links and corrected homepage wording.
- Discord integration remains planned.

## Bot 0.4.1 — October 7, 2026

- PB-based pace with reviewed, category-specific WR checkpoints.
- Channel-aware runner commands for Twitch and YouTube.
- Saved browser sign-in for 30 days, with a readable local expiration time.
- Session summaries, attempt totals, resets and saved LiveSplit records.
- Opt-in announcements and configurable channel cooldowns.
- Clearer public setup documentation and separate bot/addon downloads.

## LiveSplit addon 0.2.6

- Uploads individual PB checkpoints for pace comparisons.
- Reads RTA, saved best splits, best segments and attempt totals.
- Captures split, reset, undo and pause events without modifying comparisons.
- Automatic map/category detection with manual overrides.

