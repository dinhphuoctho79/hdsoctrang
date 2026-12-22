// api/sync.js — Đồng bộ 2 chiều thời gian thực giữa index.html (Android/iOS/PC) và Supabase
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sync-Secret');
}

async function sbFetch(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trên Vercel');
  }

  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
    ...(options.headers || {}),
  };
  // Khóa JWT cũ (eyJ...) cần Authorization: Bearer; khóa mới sb_secret_... chỉ dùng header apikey
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }

  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...options,
    headers,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : [];
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  // Nếu bạn đặt biến SYNC_SECRET trên Vercel thì bắt buộc web phải gửi đúng khóa
  if (process.env.SYNC_SECRET) {
    const clientSecret = req.headers['x-sync-secret'] || req.query?.secret || '';
    if (clientSecret !== process.env.SYNC_SECRET) {
      return res.status(401).json({ error: 'Sai khóa đồng bộ X-Sync-Secret' });
    }
  }

  try {
    // 1. GET: Tải toàn bộ dữ liệu mới nhất từ Supabase về giao diện web
    if (req.method === 'GET') {
      const [trips, transactions, profiles, members] = await Promise.all([
        sbFetch('trips?order=trip_date.desc,trip_time.asc&limit=500'),
        sbFetch('transactions?order=tx_date.desc,id.desc&limit=1000'),
        sbFetch('vehicle_profile?id=eq.drv_main'),
        sbFetch('members?order=id.asc'),
      ]);

      return res.status(200).json({
        ok: true,
        trips,
        transactions,
        vehicle_profile: profiles[0] || null,
        members,
        syncedAt: new Date().toISOString(),
      });
    }

    // 2. POST: Thêm / cập nhật / xóa từ web lên Supabase
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      }

      const { action, payload } = body || {};
      if (!action) return res.status(400).json({ error: 'Thiếu trường action' });

      if (action === 'upsert_trip' && payload?.id) {
        const row = {
          id: String(payload.id),
          trip_date: payload.date || payload.trip_date,
          trip_time: payload.time || payload.trip_time,
          duration_mins: Number(payload.duration ?? payload.duration_mins ?? 60),
          requester: payload.requester || 'owner1',
          customer: String(payload.customer || ''),
          phone: String(payload.phone || ''),
          pickup: String(payload.pickup || ''),
          dropoff: String(payload.dropoff || ''),
          status: payload.status || 'pending',
          km: Number(payload.km || 0),
          note: String(payload.note || ''),
          updated_at: new Date().toISOString(),
        };
        const data = await sbFetch('trips?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(row),
        });
        return res.status(200).json({ ok: true, data: data[0] || row });
      }

      if (action === 'delete_trip' && payload?.id) {
        await sbFetch(`trips?id=eq.${encodeURIComponent(payload.id)}`, { method: 'DELETE' });
        return res.status(200).json({ ok: true });
      }

      if (action === 'upsert_tx' && payload?.id) {
        const row = {
          id: String(payload.id),
          tx_date: payload.date || payload.tx_date,
          type: payload.type === 'income' ? 'income' : 'expense',
          category: String(payload.category || 'Chi phí khác'),
          amount: Math.round(Number(payload.amount || 0)),
          actor_id: payload.actorId || payload.actor_id || 'drv_main',
          note: String(payload.note || ''),
          receipt_url: String(payload.receipt || payload.receipt_url || ''),
          updated_at: new Date().toISOString(),
        };
        const data = await sbFetch('transactions?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(row),
        });
        return res.status(200).json({ ok: true, data: data[0] || row });
      }

      if (action === 'delete_tx' && payload?.id) {
        await sbFetch(`transactions?id=eq.${encodeURIComponent(payload.id)}`, { method: 'DELETE' });
        return res.status(200).json({ ok: true });
      }

      if (action === 'update_driver' && payload) {
        const row = {
          id: 'drv_main',
          driver_name: String(payload.name || payload.driver_name || 'Nguyễn Công Dinh'),
          driver_phone: String(payload.phone || payload.driver_phone || ''),
          vehicle: String(payload.vehicle || ''),
          plate: String(payload.plate || ''),
          status: payload.status || 'available',
          odo: Number(payload.odo || 0),
          inspection: String(payload.inspection || ''),
          maintenance: String(payload.maintenance || ''),
          updated_at: new Date().toISOString(),
        };
        const data = await sbFetch('vehicle_profile?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(row),
        });
        return res.status(200).json({ ok: true, data: data[0] || row });
      }

      return res.status(400).json({ error: `Không hỗ trợ action: ${action}` });
    }

    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};