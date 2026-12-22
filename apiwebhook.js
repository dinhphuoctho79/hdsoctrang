// api/webhook.js — Bot Telegram 2 chiều: /dat, /lich, /chi, /thu, /baocao, /id
function getVNNow() {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now); // YYYY-MM-DD
  return { dateStr, monthStr: dateStr.slice(0, 7) };
}

function addDaysISO(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatVND(n) {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(n || 0))) + 'đ';
}

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function parseMoney(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return 0;
  if (s.endsWith('tr') || s.endsWith('m')) {
    const num = parseFloat(s.replace(/(tr|m)$/, '').replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1000000) : 0;
  }
  if (s.endsWith('k')) {
    const num = parseFloat(s.replace(/k$/, '').replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1000) : 0;
  }
  const digits = s.replace(/[.,]/g, '');
  const num = parseInt(digits, 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function detectRole(tgUserId) {
  const id = String(tgUserId || '');
  if (process.env.OWNER1_TG_ID && id === String(process.env.OWNER1_TG_ID)) {
    return { id: 'owner1', actorId: 'owner1', label: 'Đình Hậu (Chủ 1)' };
  }
  if (process.env.OWNER2_TG_ID && id === String(process.env.OWNER2_TG_ID)) {
    return { id: 'owner2', actorId: 'owner2', label: 'Mỹ Hồng (Chủ 2)' };
  }
  if (process.env.DRIVER_TG_ID && id === String(process.env.DRIVER_TG_ID)) {
    return { id: 'driver', actorId: 'drv_main', label: 'Nguyễn Công Dinh (Tài xế)' };
  }
  return null;
}

async function sbFetch(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY');

  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
    ...(options.headers || {}),
  };
  // Chỉ gửi Authorization: Bearer với khóa JWT service_role cũ (eyJ...)
  // Khóa mới sb_secret_... KHÔNG phải JWT nên chỉ truyền qua header apikey
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }

  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...options,
    headers,
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${txt.slice(0, 180)}`);
  return txt ? JSON.parse(txt) : [];
}

async function reply(chatId, text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

const EXPENSE_MAP = {
  xang: 'Xăng / Dầu',
  dau: 'Xăng / Dầu',
  cau: 'Cầu đường / Phí BOT',
  bot: 'Cầu đường / Phí BOT',
  rua: 'Rửa xe / Vệ sinh nội thất',
  baoduong: 'Bảo dưỡng / Sửa chữa',
  sua: 'Bảo dưỡng / Sửa chữa',
  guixe: 'Gửi xe / Bến bãi',
  nuoc: 'Nước suối / Tiếp khách',
};

const INCOME_MAP = {
  tamung1: 'Tạm ứng — Đình Hậu (Chủ 1)',
  tamung2: 'Tạm ứng — Mỹ Hồng (Chủ 2)',
  quyvien: 'Quỹ viện cấp bổ sung',
};

const REQ_LABELS = {
  owner1: 'Đình Hậu (Chủ 1)',
  owner2: 'Mỹ Hồng (Chủ 2)',
  clinic: 'Khách viện',
};

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, service: 'HD Luxury Telegram Webhook' });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Bảo vệ webhook bằng secret token (nếu đã cấu hình)
  if (
    process.env.TELEGRAM_WEBHOOK_SECRET &&
    req.headers['x-telegram-bot-api-secret-token'] !== process.env.TELEGRAM_WEBHOOK_SECRET
  ) {
    return res.status(401).json({ error: 'Invalid webhook secret' });
  }

  let update = req.body;
  if (typeof update === 'string') {
    try {
      update = JSON.parse(update);
    } catch {
      update = {};
    }
  }

  const msg = update?.message || update?.edited_message;
  if (!msg || !msg.text) return res.status(200).json({ ok: true });

  const chatId = String(msg.chat.id);
  const rawText = msg.text.trim();
  const parts = rawText.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0]; // Bỏ đuôi @ten_bot nếu có

  // Lệnh /id luôn cho phép để tiện lấy Chat ID & User ID khi cài đặt lần đầu
  if (cmd === '/id') {
    await reply(
      chatId,
      `🆔 THÔNG TIN ID TELEGRAM\n• Chat ID nhóm/chat này: ${chatId}\n• User ID của bạn: ${msg.from?.id}\n• Tên: ${msg.from?.first_name || ''}`
    );
    return res.status(200).json({ ok: true });
  }

  // Chỉ cho phép nhóm chung đã cấu hình (nếu TELEGRAM_CHAT_ID đã khai báo)
  const allowedList = (process.env.ALLOWED_CHAT_IDS || process.env.TELEGRAM_CHAT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedList.length > 0 && !allowedList.includes(chatId)) {
    return res.status(200).json({ ok: true });
  }

  const roleInfo = detectRole(msg.from?.id);
  const senderName = roleInfo ? roleInfo.label : msg.from?.first_name || 'Thành viên';
  const { dateStr: today, monthStr: month } = getVNNow();

  try {
    if (cmd === '/start' || cmd === '/help') {
      await reply(
        chatId,
        [
          '🏢 BOT QUẢN LÝ XE — HD LUXURY SÓC TRĂNG',
          'Chủ 1: Đình Hậu • Chủ 2: Mỹ Hồng • Tài xế: Nguyễn Công Dinh',
          '━━━━━━━━━━━━━━',
          '📌 Các lệnh dùng nhanh:',
          '• /lich (hoặc /lich ngaymai) — Xem lịch chạy',
          '• /dat 14:30 Đón chị Lan sân bay — Đặt nhanh',
          '• /dat ngaymai 08:00 90 | Họp đối tác | Viện -> Cần Thơ',
          '• /chi 450k xang Petrolimex ST — Ghi khoản CHI',
          '• /thu 5tr tamung1 Đình Hậu ứng — Ghi khoản THU',
          '• /baocao — Tổng kết lịch & tồn quỹ ngay',
          '• /id — Xem Chat ID & User ID',
        ].join('\n')
      );
    } else if (cmd === '/lich') {
      const arg = (parts[1] || '').toLowerCase();
      let targetDate = today;
      if (arg === 'ngaymai' || arg === 'mai') targetDate = addDaysISO(today, 1);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) targetDate = arg;

      const trips = await sbFetch(
        `trips?trip_date=eq.${targetDate}&order=trip_time.asc`
      );
      if (!trips.length) {
        await reply(chatId, `📅 Ngày ${targetDate}: Chưa có lịch chạy nào.`);
      } else {
        const lines = trips.map((t) => {
          const ic =
            t.status === 'completed' ? '✅' : t.status === 'in_progress' ? '🚗' : t.status === 'cancelled' ? '❌' : '⏳';
          return `${ic} ${t.trip_time} (${t.duration_mins || 60}p) [${REQ_LABELS[t.requester] || 'Viện'}] ${t.customer}\n   ↳ ${t.pickup} → ${t.dropoff}`;
        });
        await reply(chatId, `📅 LỊCH TRÌNH NGÀY ${targetDate} (${trips.length} chuyến)\n━━━━━━━━━━━━━━\n${lines.join('\n')}`);
      }
    } else if (cmd === '/dat') {
      const argText = rawText.replace(/^\/dat(@\w+)?\s*/i, '').trim();
      if (!argText) {
        await reply(
          chatId,
          'Cú pháp:\n• Ngắn gọn: /dat 14:30 Đón chị Lan sân bay\n• Đầy đủ: /dat ngaymai 08:00 90 | Họp đối tác | Viện -> Cần Thơ'
        );
        return res.status(200).json({ ok: true });
      }

      const segments = argText.split('|').map((s) => s.trim());
      const headTokens = segments[0].split(/\s+/);
      let tripDate = today;
      let idx = 0;

      if (['homnay', 'nay'].includes((headTokens[idx] || '').toLowerCase())) {
        tripDate = today;
        idx++;
      } else if (['ngaymai', 'mai'].includes((headTokens[idx] || '').toLowerCase())) {
        tripDate = addDaysISO(today, 1);
        idx++;
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(headTokens[idx] || '')) {
        tripDate = headTokens[idx];
        idx++;
      }

      const timeToken = headTokens[idx] || '';
      if (!/^\d{1,2}:\d{2}$/.test(timeToken)) {
        await reply(chatId, '⚠️ Thiếu giờ đón dạng HH:MM. Ví dụ: /dat 14:30 Đón chị Lan sân bay');
        return res.status(200).json({ ok: true });
      }
      const [hh, mm] = timeToken.split(':');
      const tripTime = `${String(hh).padStart(2, '0')}:${mm}`;
      idx++;

      let durationMins = 60;
      if (/^\d{2,3}$/.test(headTokens[idx] || '')) {
        durationMins = Math.max(15, Math.min(720, parseInt(headTokens[idx], 10)));
        idx++;
      }

      const customer = segments[1] || headTokens.slice(idx).join(' ') || 'Chuyến mới từ Telegram';
      const routeRaw = segments[2] || '';
      let pickup = 'HD Luxury, Sóc Trăng';
      let dropoff = 'Theo yêu cầu';
      if (routeRaw.includes('->')) {
        const [p, d] = routeRaw.split('->').map((s) => s.trim());
        pickup = p || pickup;
        dropoff = d || dropoff;
      } else if (routeRaw) {
        dropoff = routeRaw;
      }

      const requester = roleInfo?.id === 'owner1' ? 'owner1' : roleInfo?.id === 'owner2' ? 'owner2' : 'clinic';

      // Kiểm tra trùng khung giờ trước khi lưu
      const existing = await sbFetch(
        `trips?trip_date=eq.${tripDate}&status=neq.cancelled&order=trip_time.asc`
      );
      const newStart = timeToMinutes(tripTime);
      const newEnd = newStart + durationMins;
      const conflict = existing.find((t) => {
        const s = timeToMinutes(t.trip_time);
        const e = s + Number(t.duration_mins || 60);
        return newStart < e && s < newEnd;
      });

      const id = `tr_tg_${Date.now()}`;
      await sbFetch('trips', {
        method: 'POST',
        body: JSON.stringify({
          id,
          trip_date: tripDate,
          trip_time: tripTime,
          duration_mins: durationMins,
          requester,
          customer,
          pickup,
          dropoff,
          status: 'pending',
          note: `Đặt qua Telegram bởi ${senderName}`,
        }),
      });

      let notice = `✅ ĐÃ ĐẶT LỊCH MỚI\n• Ngày: ${tripDate} lúc ${tripTime} (${durationMins}p)\n• Người đặt: ${senderName}\n• Nội dung: ${customer}\n• Lộ trình: ${pickup} → ${dropoff}`;
      if (conflict) {
        notice += `\n\n⚠️ CẢNH BÁO TRÙNG GIỜ với chuyến ${conflict.trip_time} (${REQ_LABELS[conflict.requester] || 'Viện'} — ${conflict.customer})!`;
      }
      await reply(chatId, notice);
    } else if (cmd === '/chi' || cmd === '/thu') {
      const isIncome = cmd === '/thu';
      const amount = parseMoney(parts[1]);
      const catKey = (parts[2] || '').toLowerCase();
      const note = parts.slice(3).join(' ') || `Ghi nhanh từ Telegram bởi ${senderName}`;

      if (!amount || !catKey) {
        await reply(
          chatId,
          isIncome
            ? 'Cú pháp: /thu 5tr tamung1 Đình Hậu ứng\n(Mã loại: tamung1, tamung2, quyvien)'
            : 'Cú pháp: /chi 450k xang Petrolimex Sóc Trăng\n(Mã loại: xang, cau, bot, rua, baoduong, guixe, nuoc)'
        );
        return res.status(200).json({ ok: true });
      }

      const category = isIncome
        ? INCOME_MAP[catKey] || 'Hoàn ứng / Thu khác'
        : EXPENSE_MAP[catKey] || 'Chi phí khác';

      await sbFetch('transactions', {
        method: 'POST',
        body: JSON.stringify({
          id: `tx_tg_${Date.now()}`,
          tx_date: today,
          type: isIncome ? 'income' : 'expense',
          category,
          amount,
          actor_id: roleInfo ? roleInfo.actorId : 'drv_main',
          note,
        }),
      });

      await reply(
        chatId,
        `${isIncome ? '💰 ĐÃ GHI KHOẢN THU' : '💸 ĐÃ GHI KHOẢN CHI'}\n• Số tiền: ${isIncome ? '+' : '-'}${formatVND(amount)}\n• Danh mục: ${category}\n• Ghi chú: ${note}\n• Người ghi: ${senderName}\n• Ngày: ${today}`
      );
    } else if (cmd === '/baocao') {
      const [trips, txs] = await Promise.all([
        sbFetch(`trips?trip_date=eq.${today}&order=trip_time.asc`),
        sbFetch('transactions?select=tx_date,type,amount&limit=1000'),
      ]);
      const active = trips.filter((t) => t.status !== 'cancelled');
      const done = trips.filter((t) => t.status === 'completed');
      const tInc = txs.filter((x) => x.tx_date === today && x.type === 'income').reduce((s, x) => s + Number(x.amount), 0);
      const tExp = txs.filter((x) => x.tx_date === today && x.type === 'expense').reduce((s, x) => s + Number(x.amount), 0);
      const mExp = txs.filter((x) => String(x.tx_date).startsWith(month) && x.type === 'expense').reduce((s, x) => s + Number(x.amount), 0);
      const bal = txs.reduce((s, x) => s + (x.type === 'income' ? Number(x.amount) : -Number(x.amount)), 0);

      await reply(
        chatId,
        [
          `📊 BÁO CÁO NHANH NGÀY ${today}`,
          '🏢 HD LUXURY SÓC TRĂNG',
          '🚐 Tài xế: Nguyễn Công Dinh',
          '━━━━━━━━━━━━━━',
          `• Chuyến hôm nay: ${done.length}/${active.length} hoàn thành`,
          `• Thu hôm nay: +${formatVND(tInc)}`,
          `• Chi hôm nay: -${formatVND(tExp)}`,
          `• Chi tháng ${month}: ${formatVND(mExp)}`,
          `• TỒN QUỸ HIỆN TẠI: ${formatVND(bal)}`,
        ].join('\n')
      );
    }
  } catch (err) {
    await reply(chatId, `⚠️ Có lỗi xử lý: ${err.message}`);
  }

  return res.status(200).json({ ok: true });
};