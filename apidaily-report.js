// api/daily-report.js — Gửi lịch trình sáng 06:45 & chốt quỹ tối 20:00 (giờ VN)
function getVNNow() {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return { dateStr, monthStr: dateStr.slice(0, 7) };
}

function formatVND(n) {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(n || 0))) + 'đ';
}

async function sbFetch(path) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY');

  const headers = { apikey: key };
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }

  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { headers });
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status}`);
  return res.json();
}

module.exports = async (req, res) => {
  // Xác thực bằng Authorization: Bearer <CRON_SECRET> (Vercel Cron) HOẶC ?secret=<CRON_SECRET> (cron-job.org)
  const expected = process.env.CRON_SECRET;
  if (expected) {
    const authHeader = req.headers.authorization || '';
    const querySecret = req.query?.secret || '';
    if (authHeader !== `Bearer ${expected}` && querySecret !== expected) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const mode = req.query?.mode === 'morning' ? 'morning' : 'evening';
  const { dateStr: today, monthStr: month } = getVNNow();

  try {
    const [trips, txs] = await Promise.all([
      sbFetch(`trips?trip_date=eq.${today}&order=trip_time.asc`),
      sbFetch('transactions?select=tx_date,type,amount&limit=1000'),
    ]);

    const label = { owner1: 'Đình Hậu (Chủ 1)', owner2: 'Mỹ Hồng (Chủ 2)', clinic: 'Khách viện' };
    let msg = '';

    if (mode === 'morning') {
      const lines = trips.length
        ? trips.map((t) => `• ${t.trip_time} (${t.duration_mins || 60}p) [${label[t.requester] || 'Viện'}] — ${t.customer}`).join('\n')
        : 'Hôm nay chưa có lịch nào. Chúc Đình Hậu, Mỹ Hồng & Nguyễn Công Dinh ngày mới tốt lành!';
      msg = `🌅 LỊCH TRÌNH SÁNG ${today}\n🏢 HD LUXURY SÓC TRĂNG\n🚐 Tài xế: Nguyễn Công Dinh\n━━━━━━━━━━━━━━\n${lines}`;
    } else {
      const active = trips.filter((t) => t.status !== 'cancelled');
      const done = trips.filter((t) => t.status === 'completed').length;
      const tInc = txs.filter((x) => x.tx_date === today && x.type === 'income').reduce((s, x) => s + Number(x.amount), 0);
      const tExp = txs.filter((x) => x.tx_date === today && x.type === 'expense').reduce((s, x) => s + Number(x.amount), 0);
      const mExp = txs.filter((x) => String(x.tx_date).startsWith(month) && x.type === 'expense').reduce((s, x) => s + Number(x.amount), 0);
      const bal = txs.reduce((s, x) => s + (x.type === 'income' ? Number(x.amount) : -Number(x.amount)), 0);

      msg = [
        `🌙 BÁO CÁO CHỐT NGÀY ${today}`,
        '🏢 HD LUXURY SÓC TRĂNG',
        '🚐 Tài xế: Nguyễn Công Dinh',
        '━━━━━━━━━━━━━━',
        `• Chuyến hôm nay: ${done}/${active.length} hoàn thành`,
        `• Thu hôm nay: +${formatVND(tInc)}`,
        `• Chi hôm nay: -${formatVND(tExp)}`,
        `• Chi tháng ${month}: ${formatVND(mExp)}`,
        `• TỒN QUỸ HIỆN TẠI: ${formatVND(bal)}`,
      ].join('\n');
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: msg }),
    });
    if (!tgRes.ok) throw new Error(`Telegram HTTP ${tgRes.status}`);

    return res.status(200).json({ ok: true, mode, date: today });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};