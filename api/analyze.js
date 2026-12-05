export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method tidak diizinkan. Gunakan POST.' });
  }
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY belum diatur di Environment Variables Vercel.' });
  }
  try {
    const { base64Data, mimeType, mode } = req.body || {};
    if (!base64Data) return res.status(400).json({ error: 'Data foto tidak ditemukan.' });

    const isBarcodeMode = mode === 'barcode_read';
    const isLabel = mode === 'nutrition_label';

    const prompt = isBarcodeMode
      ? [
          'Baca angka BARCODE (EAN-13, EAN-8, atau UPC) yang tercetak pada kemasan di foto ini secara presisi.',
          'Jawab HANYA JSON valid: {"found":true,"barcode":"8998009010125","product_hint":"Nama produk jika terlihat"}',
          'Jika tidak ada barcode terbaca, jawab {"found":false,"barcode":""}.'
        ].join('\n')
      : isLabel
      ? [
          'Kamu adalah pembaca tabel Informasi Nilai Gizi (Nutrition Facts) kemasan makanan/minuman Indonesia yang presisi.',
          'Baca angka RESMI per takaran saji langsung dari label kemasan di foto (kalori, protein, karbohidrat, lemak, gula, serat, natrium).',
          'Jawab HANYA JSON valid: {"is_food":true,"name":"Nama produk sesuai kemasan","unit":"1 sajian","confidence_pct":98,"sugar":12,"fiber":2,"sodium":180,"health_tip":"Ringkasan singkat dan netral info gizi produk ini.","items":[{"name":"Nama produk (Label Resmi)","portion":"1 takaran saji","grams":100,"kcal":150,"protein":5.0,"carbs":20.0,"fat":6.0}],"note":"Dibaca dari tabel Informasi Nilai Gizi resmi kemasan."}'
        ].join('\n')
      : [
          'Kamu adalah ahli gizi Indonesia yang sangat teliti untuk menganalisis MAKANAN maupun MINUMAN dari foto.',
          'Panduan akurasi tinggi:',
          '1. Untuk makanan: pecah setiap komponen (karbohidrat, lauk protein, sayur, saus/bumbu/santan/minyak goreng) berdasarkan skala piring/sendok/potongan.',
          '2. Untuk minuman (kopi susu, teh manis, boba, jus, susu, kemasan): hitung perkiraan volume (ml), kandungan susu/krimer, sirup/gula aren, dan topping.',
          '3. Gunakan acuan nilai gizi realistis TKPI / USDA. Pastikan perhitungan kalori konsisten dengan makro (4*protein + 4*carbs + 9*fat).',
          '4. Sertakan juga data kesehatan tambahan: total gula (gram), serat (gram), natrium (mg), dan 1 kalimat health_tip yang informatif dan netral.',
          'Jawab HANYA JSON valid:',
          '{"is_food":true,"name":"Nama spesifik makanan/minuman","unit":"porsi / gelas","confidence_pct":93,"sugar":8.5,"fiber":4.2,"sodium":420,"health_tip":"Ringkasan singkat profil gizi.","items":[{"name":"Komponen","portion":"2 potong / 250 ml","grams":80,"kcal":155,"protein":8.5,"carbs":6.0,"fat":10.5}],"note":"Catatan singkat estimasi"}',
          'Jika foto bukan makanan/minuman, set is_food: false dan jelaskan singkat di note.'
        ].join('\n');

    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
    let data = null, usedModel = '', lastErr = '';
    for (const modelName of candidateModels) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mimeType || 'image/jpeg', data: base64Data } }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
        })
      });
      if (apiRes.ok) { data = await apiRes.json(); usedModel = modelName; break; }
      let errMsg = `HTTP ${apiRes.status}`;
      try { const j = await apiRes.json(); if (j.error?.message) errMsg = j.error.message; } catch (e) {}
      lastErr = errMsg;
      if (apiRes.status === 403 || (apiRes.status === 400 && /api key/i.test(errMsg))) {
        return res.status(403).json({ error: 'GEMINI_API_KEY di Vercel tidak valid atau belum aktif.' });
      }
      if (apiRes.status === 429) return res.status(429).json({ error: 'Kuota API Gemini sedang penuh.' });
    }
    if (!data) return res.status(502).json({ error: `Gagal menghubungi Gemini AI (${lastErr || 'model tidak tersedia'}).` });

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());

    if (isBarcodeMode) {
      const digits = String(parsed.barcode || '').replace(/\D/g, '');
      return res.status(200).json({ found: Boolean(parsed.found && digits.length >= 6), barcode: digits, productHint: String(parsed.product_hint || '') });
    }

    if (parsed.is_food === false) return res.status(422).json({ error: parsed.note || 'Foto tidak terdeteksi sebagai makanan atau minuman.' });

    const rawItems = Array.isArray(parsed.items) && parsed.items.length ? parsed.items : [{
      name: parsed.name || 'Makanan/Minuman Terdeteksi', portion: parsed.unit || '1 porsi',
      grams: Number(parsed.grams) || 150, kcal: Number(parsed.kcal) || 0,
      protein: Number(parsed.protein) || 0, carbs: Number(parsed.carbs) || 0, fat: Number(parsed.fat) || 0
    }];
    const items = rawItems.map((it, i) => ({
      id: `ai_it_${i}`,
      checked: true,
      name: String(it.name || 'Komponen').trim(),
      portion: String(it.portion || '1 porsi').trim(),
      grams: Math.max(5, Math.round(Number(it.grams) || 100)),
      kcal: Math.max(0, Math.round(Number(it.kcal) || 0)),
      protein: Math.max(0, Number((Number(it.protein) || 0).toFixed(1))),
      carbs: Math.max(0, Number((Number(it.carbs) || 0).toFixed(1))),
      fat: Math.max(0, Number((Number(it.fat) || 0).toFixed(1)))
    }));

    return res.status(200).json({
      name: String(parsed.name || items[0].name).trim(),
      unit: String(parsed.unit || 'porsi').trim(),
      confidencePct: Math.min(99, Math.max(60, Math.round(Number(parsed.confidence_pct) || 92))),
      sugar: Math.max(0, Number((Number(parsed.sugar) || 0).toFixed(1))),
      fiber: Math.max(0, Number((Number(parsed.fiber) || 0).toFixed(1))),
      sodium: Math.max(0, Math.round(Number(parsed.sodium) || 0)),
      healthTip: String(parsed.health_tip || 'Data gizi dihitung per komponen terlihat.').trim(),
      items,
      note: `${String(parsed.note || 'Perkiraan visual foto.').trim()} (${usedModel})`
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Terjadi kesalahan saat menganalisis foto.' });
  }
}
