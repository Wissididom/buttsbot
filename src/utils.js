export async function getUser(id, clientId, accessToken) {
  let apiUrl = id
    ? `https://api.twitch.tv/helix/users?id=${id}`
    : `https://api.twitch.tv/helix/users`;
  let response = await fetch(apiUrl, {
    headers: {
      "Client-ID": clientId,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to get user: ${response.status}`);
  }
  let user = (await response.json()).data[0];
  if (!user) {
    throw new Error(`User not found: ${id}`);
  }
  return user;
}

// Gets an app access token through the client credentials flow
export async function requestToken() {
  let response = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: process.env.TWITCH_CLIENT_ID,
      client_secret: process.env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials",
    }),
  });
  if (!response.ok) {
    throw new Error(`Failed to get token: ${response.status}`);
  }
  return await response.json();
}
