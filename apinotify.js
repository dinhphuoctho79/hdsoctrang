// api/notify.js — Cầu nối bảo mật nhận thông báo từ index.html gửi lên Telegram
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Notify-Secret');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ hỗ trợ POST' });

  // Nếu có đặt biến NOTIFY_SECRET trên Vercel thì kiểm tra khóa bảo mật
  if (process.env.NOTIFY_SECRET && req.headers['x-notify-secret'] !== process.env.NOTIFY_SECRET) {
    return res.status(401).json({ error: 'Sai khóa bảo mật X-Notify-Secret' });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return res.status(500).json({ error: 'Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID trên Vercel' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const text = String(body?.text || '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: 'Nội dung text đang trống' });

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const data = await tgRes.json();
    if (!tgRes.ok || !data.ok) {
      return res.status(502).json({ error: data.description || 'Lỗi từ Telegram API' });
    }
    return res.status(200).json({ ok: true, message_id: data.result?.message_id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};