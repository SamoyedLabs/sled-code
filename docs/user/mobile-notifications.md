# Mobile notifications

Get push alerts, Live Activities, and home-screen widgets on iOS and Android when agents finish, fail, or need your approval or input. An alert quotes the agent, so you can often decide without opening the app: the question and its choices, the command waiting for approval, its last message, or the error.

## Prerequisites

- Sign in to **T3 Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services). This also turns on **Publish agent activity** for every host you are connected to. A host that still sends nothing is listed there with **Turn on for…**.
- A personal relay needs an Apple push key and an app build with push turned on.

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Answer from the card (iOS 18+)**: Press **Deny**, **Approve**, one of two short answers, or **Try again** on the Lock Screen or in the open Dynamic Island. iOS unlocks the phone first, and Sled Code stays closed. If your computer cannot be reached, the question comes back.
- **Several chats, one card (iOS)**: Pinned chats come first, and the card has room for four. When a chat needs you, it takes over the card. Tap a chat to open it. If you swipe the card away, it stays away until new work starts.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- On iOS, a thread's alert shows its project's icon, with the app's icon in the corner. The phone learns a project's own picture while the app is open, and shows the project's initials until then. A bot's alert shows its initials.
- On iOS, a colored dot on the icon shows the status: orange needs approval, purple is waiting for your answer, green finished, red failed.
- An agent that is waiting on you alerts you again for each new question or approval. On iOS these alerts are time-sensitive, so they can break through a Focus that allows it. A plan waiting for your review counts as waiting on you.
- Turn on **Only when a thread needs you** to skip alerts for finished turns.
- An alert is muted only while its thread is open on your phone. Viewing a thread on another device does not silence your phone.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.
