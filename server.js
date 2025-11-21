import express from "express";
import bodyParser from "body-parser";
import axios from "axios";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(bodyParser.json());

const {
  VERIFY_TOKEN,
  WHATSAPP_PHONE_ID,
  WHATSAPP_ACCESS_TOKEN,
  PAGE_ACCESS_TOKEN,
  INSTAGRAM_ACCESS_TOKEN,
  OPENAI_API_KEY,
  GOOGLE_SHEET_WEBHOOK,
  PORT = 3000
} = process.env;

// Helper: OpenAI
async function askOpenAI(systemPrompt, userMessage) {
  try {
    const resp = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage }
        ],
        max_tokens: 500
      },
      {
        headers: { "Authorization": `Bearer ${OPENAI_API_KEY}` }
      }
    );
    return resp.data.choices[0].message.content.trim();
  } catch (err) {
    console.error("OpenAI error:", err?.response?.data || err.message);
    return "سامحني، صار خطأ تقني.";
  }
}

// Send WhatsApp
async function sendWhatsApp(to, text) {
  const url = `https://graph.facebook.com/v17.0/${WHATSAPP_PHONE_ID}/messages`;
  try {
    await axios.post(url,
      { messaging_product: "whatsapp", to, text: { body: text } },
      { headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}` } }
    );
  } catch (err) { console.error("WhatsApp send error:", err?.response?.data || err.message); }
}

// Send Messenger
async function sendMessenger(recipientId, text) {
  const url = `https://graph.facebook.com/v17.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`;
  try {
    await axios.post(url, { recipient: { id: recipientId }, message: { text } });
  } catch (err) { console.error("Messenger send error:", err?.response?.data || err.message); }
}

// Send Instagram
async function sendInstagramThread(igUserId, text) {
  const url = `https://graph.facebook.com/v17.0/${igUserId}/messages`;
  try {
    await axios.post(url,
      { message: text, recipient: { id: igUserId } },
      { headers: { Authorization: `Bearer ${INSTAGRAM_ACCESS_TOKEN}` } }
    );
  } catch (err) { console.error("Instagram send error:", err?.response?.data || err.message); }
}

// Save to Google Sheet
async function saveToGoogleSheet(obj) {
  if (!GOOGLE_SHEET_WEBHOOK) return;
  try { await axios.post(GOOGLE_SHEET_WEBHOOK, obj); }
  catch (err) { console.error("Google Sheet webhook error:", err?.response?.data || err.message); }
}

// System prompt
const SYSTEM_PROMPT = `
أنت بوت مبيعات باللهجة الجزائرية.  
اسأل الاسم، رقم الهاتف، الولاية، البلدية، المنتج والكمية.  
أعطِ السعر حسب جدول التوصيل أو اطلب من backend إذا غير معروف.  
كن ودود ومهذب.
`;

// Webhook verification
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode && token && mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("WEBHOOK_VERIFIED");
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

// Webhook receiver
app.post("/webhook", async (req, res) => {
  try {
    const body = req.body;

    // WhatsApp
    if (body.object === "whatsapp_business_account" || (body.entry && body.entry[0]?.changes?.[0]?.value?.messages)) {
      const msg = body.entry[0].changes[0].value.messages[0];
      const from = msg.from; const text = msg.text?.body || "";
      const ai = await askOpenAI(SYSTEM_PROMPT, text);
      await sendWhatsApp(from, ai);
      await saveToGoogleSheet({ platform: "whatsapp", from, message: text, reply: ai, timestamp: new Date().toISOString() });
      return res.sendStatus(200);
    }

    // Messenger
    if (body.object === "page") {
      const msg = body.entry[0].messaging[0];
      const senderId = msg.sender.id;
      const text = msg.message?.text || "";
      const ai = await askOpenAI(SYSTEM_PROMPT, text);
      await sendMessenger(senderId, ai);
      await saveToGoogleSheet({ platform: "messenger", from: senderId, message: text, reply: ai, timestamp: new Date().toISOString() });
      return res.sendStatus(200);
    }

    // Instagram
    if (body.entry && body.entry[0]?.changes) {
      const m = body.entry[0].changes[0].value.messages[0];
      if (m) {
        const from = m.from; const text = m.text?.body || "";
        const ai = await askOpenAI(SYSTEM_PROMPT, text);
        await sendInstagramThread(from, ai);
        await saveToGoogleSheet({ platform: "instagram", from, message: text, reply: ai, timestamp: new Date().toISOString() });
      }
      return res.sendStatus(200);
    }

    res.sendStatus(200);
  } catch (err) { console.error("Webhook error:", err); res.sendStatus(500); }
});

app.listen(PORT, () => { console.log(`Server running on port ${PORT}`); });
