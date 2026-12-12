# Changelog

## 1.4.0 (2026-12-12): Discord bot, teammates' pools, DD Score v5

**After updating:** your saved games are rescored once with the new DD Score (the champion model rebuilds about 20 seconds after start).

### Discord bot (optional; Settings › Discord bot)

- A Discord bot for your squad: the live draft in your channel (Draft Analysis pictures once all 10 champions are picked), a post-match report with each player's DD Score and roasts, a Build Check of your items and runes, and a squad leaderboard (this week / season).
- Post-match reports for ARAM Mayhem games too. The settings say why a game was not posted, and **Post my last game** posts it by hand.
- **Same person:** several accounts of one friend count as one player.
- **/champs** in Discord: each player picks the champions DravenGap should suggest for them (autocomplete).

### Draft

- **Teammates' pools:** a known teammate's lane suggests only champions they play: 5+ games in that lane in your saved games, plus the champions typed in Settings › Teammates' champions or picked with /champs.
- Profile › **Load last season** downloads older games (for the pools and Duo).

### DD Score

- Supports get credit for **healing and shielding teammates** and for **crowd control** (all roles a little), compared with what their champion usually does, so a Pyke isn't marked down for not healing.
- A deathless KDA counts only as far as the player was in the fights (kill participation and damage). KDA is now (kills + 0.8 × assists + 2) / (deaths + 2).
- Every part is compared with what that kind of champion usually does in the whole game, not only with the lane opponent.
- The best player of a game now averages 9.5 and the worst 2.3, like op.gg's OP Score by place (was 9.2 and 2.0). On 28 games with op.gg scores, 25 are within one place of op.gg's (was 18).
- Every role has the same average place (5.5 of 10) in each queue: solo, flex, Ranked 5s and normals. Damage absorbed no longer counts for Bot.
- New Master+ baselines (2,000 EUW games, patches 16.23–16.24).
- Ranked 5s games (queue 710) count as Summoner's Rift games.

### Builds

- The recommended and imported runes take the highest-WPA keystone among choices with 3%+ pick, or 1%+ with 1,000+ games (e.g. Zeri Bot: Conqueror instead of Lethal Tempo).
- The rune tree pools the newest 3 patches of the period instead of showing only the newest one, and rune details load for the keystone you pick.

### Fixes

- The Discord post-match report could be skipped when your profile downloaded the finished game first (it opens at the end of a game).
- Data: "Patch 16.24" is labelled as holding 16.23's games while the data source still has only 16.23.

## 1.3.2 (2026-12-05): suggestions for every role

- The draft's Recommendations list now shows picks for every open role of your team by default, without choosing a slot first. Each row is tagged with its role, and clicking a row places the champion in that role's slot.
- SUGGEST under a slot (or the keys 1–5) narrows the list to that slot; pressing SUGGEST on the same slot again goes back to all roles.
- Why panel, builds, favorites, patch trend and For you follow each row's own role.

## 1.3.1 (2026-12-05): ships with data

- The installer now comes with saved data, so a new install has it offline from the first start: draft stats for every saved patch from 16.10 to 16.23 (Emerald+, and other ranks for 16.18, 16.19, 16.22 and 16.23), the 30-day data, and Coachless builds for 171 champion-roles. It is unpacked once on first start; data you already have is never replaced.
- The first load of each shipped patch takes a little longer once (DravenGap builds its fast matchup index from it and keeps it).

## 1.3.0 (2026-12-04): automatic updates

**From 1.2.0 or older:** download and install this version once by hand; from here on DravenGap updates itself.

- DravenGap checks GitHub Releases at start-up (and every 4 hours while it runs in the tray) and downloads a new version in the background while you keep using it.
- Updates are differential: only the changed blocks of the installer are downloaded (about 1.7 MB of 109 MB for a code-only change, measured on two builds), with the full installer as the fallback when patching is not possible or fails its checksum.
- When the update is ready, a slim banner at the top says so, with "See what's new" and "restart DravenGap". Quitting DravenGap (or starting it again while it sits in the tray) installs it too.
- Quitting during the download asks first, with its progress: wait (DravenGap closes and installs once the download is done) or exit now (the download is cancelled and starts again next time).
- Champion and item images now sit next to the app archive instead of inside it, so a code change no longer re-downloads them.
- Personal builds never update themselves.

### Fixes

- Builds: switching champion right after a download finished could download the new champion's saved, fresh data again (the saved copy was dropped from memory while it loaded)

## 1.2.0 (2026-12-04): maths fixes

A full audit of the statistics (72 findings, checked on real data) and fixes for all of them. Highlights: "average" is now the bracket's real average (51.7% in Emerald+, not 50%); pairs without enough games count with their prior uncertainty instead of as certain zeros; DD Score is role-neutral (checked on 591 Master+ games: every role averages 5.35–5.47 with 18–22% of MVP/ACE badges); Builds PP uses a pick-rate-dependent prior (next-patch slope 0.9–1.15 instead of up to 1.85).

### Draft model

- 50% is treated as "average", but Emerald+ players average 51.7%
- Ban value counts each pick twice and measures the threat from 50%
- Pairs under Min Games, or with no data, count as certain zeros
- "Borrow strength" is skipped where it helps most: pairs under Min Games
- The two views of one pair are treated as independent measurements
- Exp WR is called "your chance to win" but leaves out the other nine picks' strength
- Draft Analysis shows raw and adjusted numbers for the same matchup side by side
- One base-WR prior per role pulls off-role picks up toward the main-role average
- The noise model overstates delta2's noise, so τ comes out too small, badly so on thin data
- At Min Games 0, zero-game rows show −50-point deltas and NaN intervals
- P(best) lets champions you don't own compete
- In blind pick, Exp WR ignores the expected lane effect the app already computes
- "Best for you" never gives the lane or synergy reason (wrong field name)

### Time periods & Adaptive

- Adaptive champion win rates claim 1.3–2× more games than they hold
- The patch trend (▲/▼, patch movers, patch-day card) is biased in three ways
- Saved-patch reference priors check containment by snapshot size, not by time
- Adaptive lags item- or system-driven moves unless they are larger than 2–5 points
- Plus brackets have no tier floor, so a "narrow" Emerald+ would borrow from All ranks
- Last N patches: the champion win rate has no between-patch uncertainty
- "Last 7 / 14 Days" in Builds and Premades always means the current patch only
- Right after a patch release, Last N and Adaptive can count the previous patch twice
- The patch-notes reader only reads the "Champions" section
- The local and bucket scrapers differ in coverage and failure handling
- Refit the Adaptive drift and change constants on newer patches
- Pairs could pool more than 5 patches

### Profile

- DD Score is not role-neutral: supports score low and rarely get MVP
- DD Score counts turret damage twice
- "You" compares your whole history with today's base WR at the selected rank *(partly: the bracket is not yet taken from your league entry)*
- "You" uses the raw base WR while Exp WR uses the shrunk one
- Insights "All" mixes ARAM into damage per minute and deaths per 10 minutes
- "Strengths and areas to improve" flags noise for a quarter to a third of players
- The tilt warning and the habit bars fire by chance
- Draft model check: the headline tiles carry no uncertainty
- Draft model check scores the whole season with the currently selected patch and rank
- Co-op vs AI games count as Summoner's Rift and enter "All"
- "For you" has no uncertainty, and the card calls a 1.5-pt gap "clearly better"
- The unfamiliarity estimate is one curve for every champion and partly double counted *(partly: one unfamiliarity curve for all champions (no per-champion data to fit))*
- Live game and multi-search tags fire by chance
- KDA with no deaths, and the "your usual" baselines, differ between views
- Goals: the default targets make the Season column always red
- No glossary entries for the Insights statistics, Goals or the draft model check

### Builds, ARAM & Arena

- Build coaching compares items bought at different points of the game
- Builds PP shrinks rare rows toward 0 with one small τ: low-PP rows are worse than shown
- "Apply runes" can send a secondary rune used in 0.4% of games
- The between-patch term still makes Builds PP surer as patches are added
- WPA runs to the end of the game; its definition and noise model say otherwise
- Champion page and Send to client pick different keystones and spells
- Arena partners use LoLalytics' plain "Synergy Delta", whose zero isn't "no synergy"
- ARAM item "vs" compares slot rows with the champion's overall win rate
- Pre-game PP sits at 50% by construction for standard choices
- Arena "Any pick" augments mix rounds, leaving up to ±2 pts of timing in "vs avg"
- ARAM Mayhem advice ranks by raw win rate with no sample size
- Arena pick rate is LoLalytics' 1000%-scaled index shown as a percentage
- Matchup builds mix more populations than the note says

### Views & wording

- Glossary and tooltip wording that disagrees with the code
- The blind-pick ⚠ rule and the planner's "Seen" use per-slot shares labelled as % of games
- Adaptive labels are out of date
- Freshness wording promises re-downloads that only happen for Emerald+
- Champion page "You" says "vs an average player"; the game plan mixes two records
- Game-length wording: "about ±1 point" is wrong for the end buckets
- The Builds "?" box lists columns that aren't there, and the item set prints raw WPA
- With a pool on, Duo and Premades drop the Role Freq filter
- Once one of the duo has locked in, the Duo tab can't show pairs with that champion
- A one-sided ally pair is halved in Duo and Premades but not elsewhere
- The matchup page counts a pair the draft ignores (below Min Games)
- "±" means 1 SD but is unlabelled, and PP is formatted differently in each view
- The Duo footnote claims the duo prior for any pair that includes Bot
- Tier list tiers carry no uncertainty
- "Best third" ranks by synergy alone
- The patch-day card shows each champion's trend in its most-played role, not yours

### Validation

- Exp WR and the verdict have never been checked against real game results
- No shared rule for when a difference counts as real

## 1.1.0 (2026-11-01)

A full review of the desktop app found 153 issues; after merging duplicates and an independent verification pass, 131 were confirmed and **all 131 are fixed** in this release. Every fix has a test: the suite grew from 51 to 71 test files, all passing.

Severity: **high** = wrong data, data loss, a crash or an unusable feature; **medium** = wrong in a common case or needs a workaround; **low** = cosmetic or rare.

### Also new
- Champion boxes complete names inline as you type ("qi" → Qiyana, "fate" → Twisted Fate); Enter, the dropdown or leaving the box takes an exact name ("Vi").
- Win rate by game length follows the selected Time Period and Rank, with 95% ranges on the champion page and the Profile.

### Upgrade notes
- Settings, favorites and history are now written atomically. A settings file that cannot be read is kept as `settings.json.corrupt-<time>` instead of being overwritten.
- The saved-data database (IndexedDB `draftdiff-datasets`) moves to version 4 on first start; older versions of the app cannot open it afterwards and will download data again.
- The app keeps its timers running while it sits in the tray, so automatic rune import stays on time (a small CPU cost).

### Draft and Live Tracking

**High**

- Champions you don't own are dropped from Bans, enemy/teammate suggestions and Duo partner picks

**Medium**

- A manual swap, grid placement or right-click clear during Live Tracking forgets the bans
- After Reset Draft / Practice draft the previous slot's recommendations come back
- Role locks (🔒) from one champion select carry into the next game
- Duo and Bans tabs stop following the draft and ignore Rank / Time Period / Min Games changes
- Recommendations, Draft Analysis and tooltips show Data Dragon ids; search can't find "Wukong"
- A teammate's (and your own) in-turn hover is shown and counted as a locked pick

**Low**

- Opening the champion grid (▼) deselects the slot you just clicked
- Selecting your own slot (yellow "you" outline) for a swap shows no change
- Hover swaps in blind pick / customs vanish once a teammate locks a champion
- "Back to pinned" leaves picked/available marks from the changed draft
- "Best for you" card: clicking the outside-your-pool pick does nothing when My pool is on
- "Best for you" card and For you column appear for enemy slots
- The grid lets the same champion be placed twice (or a banned one placed)
- Pool planner keeps "Your pool is not known yet" (or an old pool) for the whole session
- Draft help texts name a 💡 button and a "You" column that don't exist
- Overlapping Live Tracking polls can paint an older champion-select state
- Reset Draft during champion select leaves the board empty and Draft Analysis on the empty board

### Statistics, time periods and data downloads

**Medium**

- Download more history: the last dataset is counted after the run finished (0 saved, no toast, TypeError)
- A finished download (even the automatic one) reloads the shown dataset behind the full-screen overlay
- "Patch range…" Apply does not update the Tier list, Champion page, Premades or Builds
- A patch downloaded before the shared data has it can never be selected
- Every archive refresh reads every saved snapshot's matchup arrays (hundreds of MB to GBs)
- Adaptive ignores balance changes and reworks in patches missing from the archive

**Low**

- Reference prior never arrives for a second selection that shares the same reference ("Refining…" stuck)
- A partly failed LoLalytics scrape is saved as the whole patch and replaces good data for good
- "1 hours ago", "1 days ago" in the data header and Saved data
- Setup card shows the saved data's age shifted by the time zone
- Header says "Current patch updated …" for a patch range that doesn't contain the current patch
- Raw period / rank ids in user-facing text ("Last 30 Days / emerald_plus", "patch/platinum_plus")
- Why panel counts the slot's own champion as a pairing "below Min Games"
- "Clear downloaded rolling-window data" also deletes the 7/14-day downloads and leaves them listed
- Role frequencies (Live Tracking role guesses, Builds default role) follow the last foreground load, not the selected dataset
- Offline start after a new patch's metadata was saved shows no data and loses the "Offline" note
- "Refresh now" on a downloaded window of another rank does nothing

### Builds and Send to client

**High**

- Champion boxes complete to the wrong champion while you type (hub search, Builds box, ARAM add-by-hand)

**Medium**

- "Send to client" with a vs matchup sends the all-games spells and item set, not the ones shown
- One failed detail download leaves "Loading this table..." stuck for every champion
- A failed matchup (vs) download stays failed for the whole session
- Champion page Builds tab and coaching card ignore Time Period changes and label patches with " + "
- "Set spells" for junglers can drop Flash

**Low**

- Skill order and game-length errors are cached until restart
- Builds fetched during a patch are never refreshed after it ends, and detail tables never refresh at all
- The Coachless rate-limit note never updates when the wait is over and has no button
- Send to client messages go stale, lose the Replace button, or land in another champion's bar
- lcu-apply reports any create failure as "no free rune page", and Replace loops on a preset page
- DD.sendAll ignores the 3-patch auto-fetch cap and fails while another download runs
- Build coaching uses its own owner lookup and stays hidden when the client is closed
- An IndexedDB save error leaves the download state stuck for the session
- Possible unhandled promise rejection in the parallel overview fetch (main process) *(hardening; needs a real-client check)*

### Profile

**Medium**

- Your new game never shows on your profile while a queue tab other than All is open
- "Review the game" and Follow my game open whoever's profile is on screen, not yours
- "Refreshing..." never clears when the background profile refresh fails
- Insights stuck on "Crunching your games…" after changing the queue while loading
- With the League client closed, your own profile loses Goals, LP history and "your account"
- "Load season history" fails silently (expired key, no key, timeout)
- Live game "Retry" reloads the whole profile and jumps to Summary
- Replay "Watch from" stops working once a replay was opened (sticky running)
- Follow my game's end-of-game switch misses games that pass through WaitingForStats

**Low**

- Typed text in "Filter by champion" (and goal inputs) is wiped by background repaints
- A failed first match load leaves "Champions this season" on "Loading..." for good
- Region falls back to EUW1 instead of the client's region (Ctrl+K lookups, multi-search box, Settings account)
- Live game clock keeps running after the game ended
- Returning to the Profile view resets your match list to page 1
- Live tab says "Not in game" when the League client is not running
- The previous profile's match-list error and note carry over to the next profile
- "No account yet" page has a Retry button that does nothing
- Other players' profiles say "Your last game", "Your lane", "you died to"
- LP history shows apex ranks as "Master I"
- Patch lists in Review and Draft model check are comma lists (and the check hides the newest)
- Client-recorded games (ARAM Mayhem): Build / Analysis / Review ask Riot for a timeline that does not exist
- Main: client-recorded games can fall between two match-list pages (LCU merge window)

### Profile data and Riot API

**Medium**

- Without a key, the client-history import overwrites cached Riot matches, and the poorer copy stays after the key is back
- Adding a Riot key after using the app keyless: client-recorded games vanish and up to 100 Riot games keep no lane
- "Clear" on Profile look-ups (Settings > Diagnostics) also deletes the LP history

**Low**

- ARAM Mayhem game is lost when the client's region can't be read right after the game
- Switching to a key from another Riot project orphans the season ledger; recovery merges in only one path
- profile-cache/meta.json grows without bound and is rewritten whole, synchronously, on the main process
- "Load season history" keeps downloading last season's games past the season boundary
- ARAM Mayhem tab asks Riot for queue 2400 on every open and shows the key or offline error instead of the client games
- Post-game refresh stops silently when the key is rejected
- A profile looked up for the first time shows "Unranked" when only the league request fails
- Auto-refresh stops once the game's id is listed, even if its match file couldn't be downloaded yet
- LCU credential lookups are not de-duplicated and have no timeout; one hung spawn stops every phase event
- A Mayhem game ending cancels the still-running Riot refresh of the previous ranked game
- LCU region codes like LA1 / LA2 / OC1 have no mapping, so the region is never detected *(hardening; needs a real-client check)*

### App shell, navigation, tray and notifications

**High**

- Settings / favorites / personal history: one corrupt read wipes every saved key

**Medium**

- Replay state is read once: "checking" / "downloading" / unknown answers stick for the session
- In the tray, renderer timers are throttled: auto-send on lock-in can fire a minute late or not at all *(hardening; needs a real-client check)*
- Dropping a file on the window replaces the whole app (will-navigate allows any file:// URL) *(hardening; needs a real-client check)*
- Window opens off-screen after the monitor it was on is unplugged *(hardening; needs a real-client check)*

**Low**

- Windows notification click does nothing useful (no action, hidden window not shown)
- Patch-day card: clicking a champion picture navigates under the card, which stays up; shortcuts fire under it
- "Start with Windows" opens un-maximized and then forgets the maximized state
- Draft shortcuts stop working after clicking any checkbox or slider
- Saved game mode restore can override Follow my game at startup
- Mini window "open DravenGap" / row click does not bring back a main window hidden in the tray
- "Copy as image" can include the previous "Copied…" toast in the picture

### ARAM Mayhem, Arena and patch notes

**High**

- Arena: changing Ranks with a champion open crashes the view; a slow response can also paint the wrong bracket

**Low**

- Patch notes: leading-dot decimals and "0-9" ranges give the wrong buff/nerf
- ARAM/Arena: "refreshing" never ends, and Refresh says "fetched again" on failure
- ARAM reroll advice flips from "reroll" to "keep" as soon as the bench opens
- ARAM: unknown rerolls with a bench shown as "no rerolls left"
- ARAM: champions added by hand stay in every later champion select
- ARAM/Arena: tab choice sticks; later champion selects open on the tier list
- ARAM: failed LoLalytics items have no Retry, and re-selecting doesn't retry
- ARAM: one failed Data Dragon item.json leaves all items as "#id" until restart
- ARAM Full tier list: the "+" that the text mentions doesn't exist
- Arena: "2.9M games" and "picked in X% of games" use LoLalytics' scaled counts
- ARAM/Arena: in-game champion lost after switching League accounts
- ARAM prefetch keeps hitting arammayhem.com after a 429
- Champion page ARAM tab can throw when the LoLalytics core build has no win rate
- Glossary still calls the Profile's Arena number "Top 4"
- Arena: hovering during your pick turn counts as locked; pick intent ignored *(hardening; needs a real-client check)*
- ARAM/Arena: one empty poll undoes the user's manual champion choice *(hardening; needs a real-client check)*
- App started during ARAM/Arena champion select: flow bar shows SR draft actions *(hardening; needs a real-client check)*

### Premades, Duo, champion pages, tier list and glossary

**Medium**

- Premades "Most played together": a click opens the wrong combo or "undefined + undefined"
- Premades/Duo: games with a friend from before their Riot ID change are dropped
- Premades, Duo partners and My stats never refresh after new games are saved

**Low**

- Premades: a Time Period/Rank change can leave the previous period's numbers on screen
- Pool planner result can overwrite the tier list after a tab switch
- Tier list "Patch movers" asks to download a patch that is already saved
- Premades "Last N patches": your own games from unsaved patches are left out
- Duo tab stuck on "Ranking pairs…" when the draft dataset could not load
- Pool planner says "your other champions add less than 0.05 pts" when the 3-cap stopped it
- Matchup page: clicking a header picture changes the lane
- Champion page restore reopens the role it was opened with, not the role last viewed
- Tier list search box loses focus when the list reloads
- Glossary "Duo synergy" names a jungle prior that the model does not use
- Escape closes the Premades detail panel along with a "?" popover
- Riot ID parsers reject non-ASCII taglines *(hardening; needs a real-client check)*

## 1.0.0 (2026-10-12)

First DravenGap release, a fork of [DraftDiff / DeltaDraft](https://github.com/Lydig/deltadraft) by Lydig.
