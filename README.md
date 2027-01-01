# 🔥 Truth & Dare

Ek chhota sa online Truth & Dare game — **koi login nahi, koi server nahi**.
Ek banda Create Team karta hai, code milta hai, baaki log code daal ke join kar lete hain.

👉 **Khelo:** https://dhruvaggarwal419.github.io/truth-dare-game/

## Kaise khelein

1. Sab log link kholo, naam daalo.
2. Ek banda **Create Team** — 5 letter ka code aayega.
3. Baaki sab wahi code daal ke **Join Team**.
4. Host **Start Game** dabaye. Bas.

Phone pe saath me call laga lo, maza double.

## 4 options

| | Kya hota hai |
|---|---|
| 💬 **Truth** | Baaki sab ek-ek sawaal likhte hain → game random ek chunta hai → jiski baari hai wo jawab type karta hai. Sabko dikh jaata hai. |
| 🔥 **Dare** | Baaki sab dare likhte hain → ek random chunta hai → dare karne wala **photo proof** daalta hai (zaroori hai) → jisne dare diya tha wahi "Dare completed" pe click karega, tab hi aage badhega. |
| ⚖️ **Situation** | Baaki sab **do-do naam** likhte hain → ek jodi chuni jaati hai → jiski baari hai wo sirf **ek** ko bacha sakta hai. Doosra jal jaata hai 🔥 (animation ke saath). |
| 🎭 **Blopper** | Baaki sab **paanch-paanch naam** likhte hain → ek set chuna jaata hai → jiski baari hai wo har naam ko ek slot pe rakhta hai: ❤️ दिल, 🧠 दिमाग, 🐶 कुत्ते की शक्ल, 🤝 फ्रेंड, 💩 टट्टी. |

**Rule:** ek cycle me chaaron alag-alag use karne padenge (kisi bhi order me). Truth le liya to agli baari sirf Dare / Situation / Blopper. Chaaron khatam → sab dobara khul jaate hain.

Poori **history** save rehti hai — sawaal, jawab, kisne pucha, dare ki photo, sab. Upar **History** button me.

## Technical

- Plain HTML + CSS + JS. Koi build nahi, koi backend nahi, koi database nahi.
- Realtime sync **MQTT over WebSocket** se, public brokers pe (EMQX → HiveMQ → Mosquitto, ek fail ho to agla).
- Jisne room banaya wo **host** hai: usi ke browser me game state rehti hai aur `retained` message ke through sabko broadcast hoti hai. Baaki log sirf actions bhejte hain.
- Dare ki photo browser me hi compress hoti hai (~900px JPEG) aur alag topic pe retained jaati hai.
- Dark theme, phone + laptop dono pe fit.

### Dhyan rakhne ki baatein

- **Host ka tab khula rehna chahiye.** Host band karega to game ruk jaayega (baakiyon ko aakhri state dikhti rahegi).
- Public broker hai — room code hi security hai. Kuch bhi sach me private mat likhna.
- Koi submit karne me late kar raha ho to baaki koi bhi *"Ab hi pick karo"* daba sakta hai.

### Local pe chalana

```bash
python3 -m http.server 8777
# kholo http://localhost:8777
```
