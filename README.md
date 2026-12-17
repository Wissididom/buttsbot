# buttsbot

A Twitch chat bot that occasionally replaces syllables in chat messages with
"butt". It receives messages through
[EventSub webhooks](https://dev.twitch.tv/docs/eventsub/handling-webhook-events/)
and answers through the Twitch API.

It also reacts with an emoji if a message mentions the bot together with words
like "yes", "no", "why" or "please".

## Requirements

- Node.js 26 or Docker
- A [Twitch application](https://dev.twitch.tv/console/apps)
- A public HTTPS address that forwards to the bot, for example through
  [cloudflared](https://github.com/cloudflare/cloudflared)

## Configuration

Copy `example.env` to `.env` and replace the values:

| Variable               | Description                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `TWITCH_CLIENT_ID`     | Client ID of the Twitch application                                                   |
| `TWITCH_CLIENT_SECRET` | Client secret of the Twitch application                                               |
| `TWITCH_REDIRECT_URI`  | Address of `/auth-callback`, must also be registered in the Twitch application        |
| `URL`                  | Public HTTPS address of the bot, used when creating subscriptions                     |
| `SENDER_ID`            | Twitch user ID of the bot account                                                     |
| `PORT`                 | Port the bot listens on, 3000 by default                                              |
| `EVENTSUB_SECRET`      | Random string of 10 to 100 characters that Twitch uses to sign webhook requests       |
| `FOR_SOURCE_ONLY`      | `true` to send messages only to the source channel during shared chat                 |
| `IGNORE_REGEX`         | Messages matching this regular expression are not buttified                           |
| `IGNORE_NON_SOURCE`    | `true` to ignore shared chat messages from other channels                             |
| `BUTTIFY_WORD`         | Word that replaces syllables, `butt` by default                                       |
| `BUTTIFY_FREQUENCY`    | On average, one in this many messages is picked for buttifying, 30 by default         |
| `BUTTIFY_RATE`         | On average, one in this many syllables of a picked message is replaced, 10 by default |

The port in `TWITCH_REDIRECT_URI` has to match the port the bot is reachable on.

## Running

With Docker, using port 3000:

```sh
docker compose up -d
```

Or directly with Node.js:

```sh
npm ci
node src/index.js
```

## Adding the bot to a channel

1. Open `/chatter-auth` while logged in as the bot account.
2. Let the streamer open `/streamer-auth`. If the bot runs on the streamer's own
   account, `/streamer-and-chatter-auth` replaces both steps.
3. Start the bot and make sure it is reachable at `URL`.
4. Create the subscription and enter the name of the channel:

   ```sh
   node src/create-eventsub-subscription.js
   ```

Subscriptions can be listed with `node src/get-eventsub-subscriptions.js` and
deleted with `node src/delete-eventsub-subscription.js`.

## Development

`npm run format` formats the code. `test_commands.txt` contains commands for
testing the webhook with the [Twitch CLI](https://dev.twitch.tv/docs/cli/).
