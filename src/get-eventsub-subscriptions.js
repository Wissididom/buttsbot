import "dotenv/config";

let token = {
  access_token: null,
  expires_in: null,
  token_type: null,
};

// https://dev.twitch.tv/docs/api/reference/#get-eventsub-subscriptions
async function getSubscriptions(status = null, type = null, userId = null) {
  let params = new URLSearchParams();
  if (status) params.set("status", status);
  if (type) params.set("type", type);
  if (userId) params.set("user_id", userId);
  // Twitch returns up to 100 subscriptions per page
  let after;
  do {
    if (after) params.set("after", after);
    let res = await fetch(
      `https://api.twitch.tv/helix/eventsub/subscriptions?${params}`,
      {
        headers: {
          Authorization: `Bearer ${token.access_token}`,
          "Client-ID": process.env.TWITCH_CLIENT_ID,
        },
      },
    );
    // 200 OK = Successfully retrieved the subscriptions
    // 400 Bad Request
    // 401 Unauthorized
    let json = await res.json();
    console.log(`${res.status}:\n${JSON.stringify(json, null, 2)}`);
    if (!res.ok) return false;
    after = json.pagination?.cursor;
  } while (after);
  return true;
}

async function getToken() {
  let clientCredentials = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${process.env.TWITCH_CLIENT_ID}&client_secret=${process.env.TWITCH_CLIENT_SECRET}&grant_type=client_credentials`,
    {
      method: "POST",
    },
  );
  if (clientCredentials.status >= 200 && clientCredentials.status < 300) {
    let clientCredentialsJson = await clientCredentials.json();
    token = {
      access_token: clientCredentialsJson.access_token,
      expires_in: clientCredentialsJson.expires_in,
      token_type: clientCredentialsJson.token_type,
    };
    return token;
  }
}

await getToken();
let subscriptions = await getSubscriptions();
