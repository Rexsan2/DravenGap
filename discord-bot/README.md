# DravenGap Discord bot

A Cloudflare Worker that keeps the following messages in one Discord channel up to date:

- the live draft, which turns into the post-match report after the game
- the Build Check
- the squad leaderboard

The DravenGap app sends it events. Discord sends it button clicks. Hosting it costs nothing on Cloudflare's free plan, and there is no server to look after.

## 1. Create the bot (Discord)

1. Go to https://discord.com/developers/applications and click **New Application**. Name it, for example `DravenGap`.
2. On **General Information**, copy the **Application ID** and the **Public Key**.
3. On **Bot**, click **Reset Token** and copy the token. Treat it like a password.
4. On **OAuth2**, open the **URL Generator**:
   - Scope: `bot`.
   - Permissions: View Channels, Send Messages, Embed Links, Read Message History, Pin Messages (on older versions of the portal: Manage Messages).
   - Open the generated link and add the bot to your server.
5. In Discord, turn on **User Settings > Advanced > Developer Mode**. Then right-click the channel for the bot and choose **Copy Channel ID**.

## 2. Host it (Cloudflare Workers, free)

1. Sign up at https://dash.cloudflare.com. No card is needed.
2. In this folder, run:
   ```
   npm install
   npx wrangler login
   npx wrangler kv namespace create STATE
   ```
   `npx wrangler login` opens your browser.
3. Copy the `id` that the last command prints into `wrangler.toml`. Fill in `CHANNEL_ID`, `DISCORD_APP_ID` and `DISCORD_PUBLIC_KEY` there too.
4. Store the secrets and deploy:
   ```
   npx wrangler secret put DISCORD_BOT_TOKEN
   npx wrangler secret put APP_SECRET
   npx wrangler deploy
   ```
   - `DISCORD_BOT_TOKEN` is the token from step 1.3.
   - `APP_SECRET` is any long random string. You paste the same string into DravenGap later.
   - The deploy prints your bot's URL, for example `https://dravengap-bot.<you>.workers.dev`.

## 3. Connect the buttons (Discord)

Go to **General Information > Interactions Endpoint URL** and enter `https://dravengap-bot.<you>.workers.dev/interactions`. Then click Save. Discord checks the URL right away, and the save fails if the Worker or its Public Key is wrong.

## 4. Connect the app (DravenGap)

Open **Settings > Automation > Discord bot**:
1. Turn on **Send to Discord**.
2. Paste the URL from section 2 (without `/interactions`) and your `APP_SECRET`.
3. Click **Save and test**. The bot posts its three messages and pins the leaderboard.

## 5. /champs (champions DravenGap suggests for each player)

After you deploy and click **Save and test** in DravenGap, the bot adds a `/champs` command to your server. Champion names autocomplete as you type.

- `/champs iam player:<your League name>`: tells the bot who you are. You do this once.
- `/champs add champion:<name> [champion2 … champion5]`: adds champions to your list. Short names like `morg` work too.
- `/champs remove champion:<name>`: takes a champion off your list. It only suggests champions already on the list.
- `/champs list`: shows your list. `/champs clear`: empties it.
- Add `player:<name>` to any of these to see or edit someone else's list.

The bot's answers are only visible to the person who typed the command.

DravenGap reads the lists at start-up and at each champion select.

- **A teammate's list:** in champion select, their lane suggests only those champions, plus any with 5+ games in that lane with you. This applies to the draft list and the bot's best picks.
- **Your own list:** it joins **My pool**.

If `/champs` doesn't appear, the bot was added without commands. Open the OAuth2 URL Generator again, tick the `bot` and `applications.commands` scopes, and open the new link.

## Notes

- **Your squad** is everyone on DravenGap's Played With tab with at least 5 games together with you. Only squad players are roasted and appear on the leaderboard.
- **Free limits:** Cloudflare KV allows 1,000 writes a day. That is about 20 for each champion select and 3 for each game, which is enough for roughly 40 games a day.
- **Deleted messages:** if someone deletes one of the bot's messages, the bot posts it again at the next event, or when you click **Save and test**.
- **Test:** `npm test` runs the offline test (fake Discord and fake storage).
