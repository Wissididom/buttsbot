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
