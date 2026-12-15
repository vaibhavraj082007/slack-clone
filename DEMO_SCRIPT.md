# Slackly — 90-second demo recording script

Two browser windows side by side: **A = Ada** (Host), **B = Ben**. Use a clean workspace; pre-create Ben's account, and Ada signs up live in the first beat. Keep actions snappy and show each realtime result in the other window before moving on.

| Time | Window | Action / narration |
| --- | --- | --- |
| 00–08s | A | Show the login screen. Type email + password, click **Create account** (or **Continue with Google**). Say: "Signup creates the profile and joins public channels automatically." |
| 08–14s | A | Land in `#general`. Point at sidebar avatars and green presence dots. Switch theme once to show dark/light. |
| 14–24s | B | Sign in as Ben in the second window; show Ada's dot turn green in A. In B, type "Shipped the invite flow 🚀" and press Enter. In A, point as the message appears live. Reply from A: "Nice work, @Ben!" |
| 24–34s | A | Hover the last message, click 💬 (Reply in thread). Type "Following up here so #general stays clean." → Reply. Switch to B and show the 💬 1 reply chip, open the thread, reply "Got it." in B. |
| 34–40s | B | Hover Ada's message, click 😊 → 👍. Show the reaction chip with count update live in A. Click it once in A to show toggling. |
| 40–46s | A | Click 📎, pick a small PNG, show the image render and the `attachments` upload. It appears in B too. |
| 46–58s | A | Click ＋ next to Channels, type `launch-room`, tick **Private**, Create. Show the 🔒 in the sidebar. Header shows member count. Click **Invite**, type `Ben`, click his row. In B the private channel appears — say "only invited members can see it." |
| 58–68s | B | In `#launch-room`, send "Agenda: demo, Q&A, next steps." In A, hover your earlier message, click ✏️, append " (updated brief)", press **Enter**. Show **✏️ → (edited)** and the live change in B. |
| 68–78s | A | Click **✨ Summarize** in the header. Show the loading state, then the modal with exactly 5 bullets. Mention: "The Worker verifies my token, reads messages under RLS, and calls Anthropic." |
| 78–84s | B | Click **Leave** in the private channel; show it disappears from Ben's sidebar and the member count changes in A. |
| 84–90s | A | Click your name at the bottom left, open **Profile settings**, change the display name and upload an avatar. Close and show the new avatar in the sidebar and messages. End on the chat view. |

## Tips

- Record at 1440×900 or 1280×800, browser zoom 100%, hide tabs/bookmarks bar.
- Pre-load a few messages in `#general` so the summary has enough content.
- If the Worker is not deployed yet, skip 68–78s and show the friendly error toast instead.
- Keep the Anthropic key and any Supabase secret off screen at all times.
