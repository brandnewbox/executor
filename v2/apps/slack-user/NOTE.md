# Slack (as you)

Our patched Slack app (`../slack`) with a **user-token** sign-in: Slack's `oauth/v2_user/authorize`
and `oauth.v2.user.access`, grant read from `authed_user`. The account acts as the person who signs
in, so DMs (`conversations.history` on an IM), `search.messages` and private channels work. The
`slack` app stays the bot account; this is a separate app so its accounts keep working.

Same Slack OAuth client as `slack` (issuer `https://slack.com`). The Slack app needs these scopes
under **User Token Scopes** and the redirect `https://executor.brandnewops.com/api/oauth/callback`.
