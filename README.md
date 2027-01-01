# 🔥 Truth & Dare

A small online Truth & Dare game for a group of friends. **No login, no sign up, no server.**
One person creates a team, gets a 5 letter code, and everyone else joins with that code.

👉 **Play:** https://dhruvaggarwal419.github.io/truth-dare-game/

## How to play

1. Everyone opens the link and types a name.
2. One person taps **Create Team** — a 5 letter code appears.
3. Everyone else types that code and taps **Join Team**.
4. The host taps **Start Game**. That's it.

Get on a call together while you play. It is much better with voices.

## The five cards

| | What happens |
|---|---|
| 💬 **Truth** | Everyone else writes a question. The game picks one at random. Whoever's turn it is types an answer. The question, the answer and who asked are shown to all. |
| 🔥 **Dare** | Everyone else writes a dare. One is picked at random. The player has to do it and upload a **photo as proof** — the game will not move on without it. Then the person who gave that dare taps "Dare completed". |
| ⚖️ **Situation** | Everyone else writes **two names**. One pair is picked. The player can save only **one** of them. The other one burns 🔥, with an animation. |
| 🎭 **Blooper** | Everyone else writes **five names**. One set is picked. The player puts each name on a slot: ❤️ Heart, 🧠 Brain, 🐶 Dog Face, 🤝 Friend, 💩 Poop. |
| ❓ **Anonymous** | The wild card. The game secretly rolls one of two games and **nobody knows which** until the reel stops. |

### What Anonymous can turn into

| | What happens |
|---|---|
| 🗳️ **Most Likely** | Everyone else writes a "Who here…" question, one is picked, and then **everybody votes** for one person — including the person whose turn it is. Nobody sees any vote until the results, which come up as bars with a 👑 on the winner. |
| 💭 **One Word** | Everyone describes the person whose turn it is in **exactly one word**. The words are then revealed **without names**, so nobody knows who wrote what. |

**Turn rule:** in one round you must use all five cards, in any order. Pick Truth and it greys out
until you have used the other four. Once all five are gone, they open again. The five dots under
each player's name show what they have used. Anonymous counts as Anonymous, whichever game it rolls.

## Extras

- 🎲 **Let fate pick** — can't decide? One tap and the game spins and picks a card for you.
- 💡 **Surprise me** — stuck for an idea? One tap fills in a ready-made prompt for that mode.
- 😂🔥💀👏😳 **Reactions** — everyone can react live to any reveal, and the reactions are saved.
- 🔊 **Sound and animation** — suspense reels, confetti, a fire sound when a name burns, a drumroll
  before vote results. All generated in the browser, no audio files. Mute button in the top bar.
- 📜 **History** — every question, answer, dare photo, burn, vote and word is kept. Top left button.
- ⏳ **Nothing opens early** — questions, words and vote results only open once **everyone**
  has answered. If someone really is away, a skip button appears after 30 seconds, asks you to
  confirm, and the result is then clearly marked as opened early with the missing names.
- 🔄 **Refresh is safe** — close the tab, reload, lose signal, whatever. Open the link again and you
  drop straight back into the same room, same turn. The host can refresh too.

## Technical

- Plain HTML, CSS and JS. No build step, no backend, no database.
- Realtime sync runs over **MQTT on WebSockets** using public brokers
  (EMQX → HiveMQ → Mosquitto; if one fails it moves to the next).
- Whoever created the room is the **host**. The game state lives in that browser and is broadcast
  as a `retained` message. Everyone else only sends actions, which the host validates and applies.
- Dare photos are compressed in the browser (about 900px JPEG) and published on a separate
  retained topic, so the state message stays small.
- Dark theme, fits both phone and laptop.

### Things to know

- A refresh is fine, but **the host should not close the tab for long.** The game state lives in
  that browser. If the host reloads, the room comes straight back; if the host closes it for good,
  the game stops.
- It runs on a public broker, so the room code is the only thing keeping it private.
  Don't put anything genuinely private in there.

### Run it locally

```bash
python3 -m http.server 8777
# open http://localhost:8777
```

### Tests

The game rules live in one reducer (`applyAct` in `app.js`). To check them without a browser:

```bash
node test/reducer.test.js
```
