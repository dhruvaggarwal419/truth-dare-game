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

## The six modes

| | What happens |
|---|---|
| 💬 **Truth** | Everyone else writes a question. The game picks one at random. Whoever's turn it is types an answer. The question, the answer and who asked are shown to all. |
| 🔥 **Dare** | Everyone else writes a dare. One is picked at random. The player has to do it and upload a **photo as proof** — the game will not move on without it. Then the person who gave that dare taps "Dare completed". |
| ⚖️ **Situation** | Everyone else writes **two names**. One pair is picked. The player can save only **one** of them. The other one burns 🔥, with an animation. |
| 🎭 **Blooper** | Everyone else writes **five names**. One set is picked. The player puts each name on a slot: ❤️ Heart, 🧠 Brain, 🐶 Dog Face, 🤝 Friend, 💩 Poop. |
| 🫵 **Most Likely** | Everyone else writes a "Most likely to…" line. One is picked. The player points at one actual person in the team — including themselves. |
| 🪜 **Rank It** | Everyone else writes something to rank people on. The player then ranks the whole team 🥇🥈🥉, nobody is safe. |

**Turn rule:** in one round you must use all six, in any order. Pick Truth and it greys out until
you have used the other five. Once all six are gone, they all open again. The six dots under each
player's name show what they have used.

## Extras

- 💡 **Surprise me** — stuck for an idea? One tap fills in a ready-made prompt for that mode.
- 🐔 **Chicken out** — you can refuse. It is announced to everyone and a chicken counter sits next
  to your name forever.
- 😂🔥💀👏😳 **Reactions** — everyone can react live to any reveal, and the reactions are saved.
- 📜 **History** — every question, answer, dare photo, burn, ranking and reaction is kept. Top left button.
- ⏭️ **Don't wait** — if someone is slow to submit, anyone else can tap *"Pick one now, don't wait"*.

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

- **The host's tab has to stay open.** If the host closes it the game stops (everyone else keeps
  seeing the last state).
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
