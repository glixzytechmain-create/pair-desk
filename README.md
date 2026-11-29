# PairDesk 🤖

**PairDesk** is an autonomous 24/7 AI-powered executive assistant that connects directly to your WhatsApp via QR code pairing. It monitors missed messages, converses about your background and work, and safeguards your privacy with a **Zero-Conversation-Storage Architecture**.

Connected to Firebase project: `studio-8863994191-eaf6e`
GitHub repository: `https://github.com/glixzytechmain-create/pair-desk.git`

---

## ⚡ Key Features

1. **WhatsApp QR Code Pairing (Zero External Setup)**
   - No Meta Business API approval, no Twilio credentials, and no external webhook tunnels needed.
   - Scan the QR code with WhatsApp on your phone (*Linked Devices* -> *Link a Device*), and your WhatsApp is connected!

2. **The 10-Second Delay Rule**
   - When you are **Online**, the assistant waits **10 seconds** before replying.
   - If **you reply from your phone** during those 10 seconds, the AI cancels and stays completely silent.
   - If 10 seconds pass without your reply, the AI steps in as your assistant:
     > *"Hey! Priyank isn't available right now. I'm his AI assistant. How can I help you?"*

3. **Status Control (Instant AI Reply when Offline/Busy)**
   - Toggle your status on the dashboard:
     - 🟢 **Online**: 10-second delay countdown.
     - 🟡 **Busy / In Deep Work**: Instant 2-second AI reply.
     - 🔵 **Away / In a Meeting**: Instant 2-second AI reply.
     - 🔴 **Offline**: Instant 2-second AI reply.

4. **Zero-Knowledge Privacy Architecture 🛡️**
   - Strictly **NO conversation data** is stored in Firestore or on disk.
   - All conversation context is processed strictly in-memory (volatile RAM) and discarded immediately after replying.
   - Only user account information and your custom Knowledge Base are persisted.

5. **Firebase Integration (`studio-8863994191-eaf6e`)**
   - Cloud Firestore automatically synchronizes your Knowledge Base (Bio, Role, FAQs, and Status notes).

6. **Multi-Channel Roadmap**
   - Phase 1: **WhatsApp** (Native Linked Device WebSocket via Baileys) — Active now!
   - Phase 2: **Telegram** (grammY Bot / MTProto API)
   - Phase 3: **Instagram** (Meta Graph DM API)

---

## 🚀 How to Run

```bash
cd whatsapp-assistant
npm install
npm start
```

Open the Web Dashboard in your browser:
👉 **[http://localhost:3005](http://localhost:3005)**

---

## 📱 Linking Your WhatsApp

1. Open **[http://localhost:3005](http://localhost:3005)** in your browser (or check your terminal).
2. Open **WhatsApp** on your mobile phone.
3. Tap **Settings** (iOS) or **Three Dots** (Android) -> **Linked Devices**.
4. Tap **Link a Device** and scan the QR code shown on the screen.
5. Your WhatsApp is now connected and protected by PairDesk!
