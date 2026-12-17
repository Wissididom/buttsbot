import "dotenv/config";
import * as readline from "readline";
import { requestToken } from "./utils.js";

let token;

// https://dev.twitch.tv/docs/api/reference/#delete-eventsub-subscription
async function deleteSubscription(id) {
  return await fetch(
    `https://api.twitch.tv/helix/eventsub/subscriptions?id=${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "Client-ID": process.env.TWITCH_CLIENT_ID,
        "Content-Type": "application/json",
      },
    },
  ).then(async (res) => {
    // 204 No Content = Successfully deleted the subscription
    // 400 Bad Request - The id query parameter is required
    // 401 Unauthorized
    // 404 Not Found - The subscription was not found
    // console.log(`${res.status}:\n${JSON.stringify(await res.json(), null, 2)}`);
    console.log(`${res.status}:\n${await res.text()}`);
    if (res.status >= 200 && res.status < 300) {
      return true;
    } else {
      return false;
    }
  });
}

const readlineInterface = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
readlineInterface.question(
  "Enter the subscription id of the  EventSub-Event you wnat to delete:\n",
  async (subscription) => {
    token = await requestToken();
    await deleteSubscription(subscription);
    readlineInterface.close();
  },
);
