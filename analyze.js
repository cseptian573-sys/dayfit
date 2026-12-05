export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method tidak diizinkan. Gunakan POST.' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({
      error: 'GEMINI_API_KEY belum diatur di Environment Variables Vercel. Tambahkan di Settings -> Environment Variables lalu Redeploy.'
    });
  }

  try {
    const { base64Data, mimeType } = req.body || {};
    if (!base64Data) {
      return res.status(400).json({ error: 'Data foto tidak ditemukan.' });
    }

    const prompt = [
      'Kamu adalah ahli gizi Indonesia. Analisis foto makanan/minuman ini secara akurat.',
      'Identifikasi nama hidangan spesifik (termasuk kuliner Indonesia seperti batagor, siomay, nasi padang, gado-gado, soto, dll), perkiraan komponen yang terlihat, ukuran porsi realistis, dan kandungan gizinya.',
      'Jawab HANYA dalam format JSON valid dengan skema berikut:',
      '{',
      '  "is_food": true,',
      '  "name": "Nama makanan spesifik dalam Bahasa Indonesia",',
      '  "components": "Ringkasan komponen terlihat (mis. 3 potong tahu & siomay goreng, bumbu kacang, kecap)",',
      '  "unit": "porsi / piring / mangkuk / potong / gelas",',
      '  "grams": 220,',
      '  "kcal": 445,',
      '  "protein": 18.5,',
      '  "carbs": 42.0,',
      '  "fat": 22.5,',
      '  "confidence": "tinggi / sedang / rendah",',
      '  "note": "Catatan singkat tentang perkiraan porsi atau minyak/saus"',
      '}',
      'Jika gambar bukan makanan/minuman, set is_food: false dan jelaskan singkat di note.'
    ].join('\n');

    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'];
    let data = null;
    let lastErr = '';

    for (const modelName of candidateModels) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: prompt },
              { inlineData: { mimeType: mimeType || 'image/jpeg', data: base64Data } }
            ]
          }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2
          }
        })
      });

      if (apiRes.ok) {
        data = await apiRes.json();
        break;
      }

      let errMsg = `HTTP ${apiRes.status}`;
      try {
        const errJson = await apiRes.json();
        if (errJson.error && errJson.error.message) errMsg = errJson.error.message;
      } catch (e) {}
      lastErr = errMsg;

      if (apiRes.status === 403 || (apiRes.status === 400 && /api key/i.test(errMsg))) {
        return res.status(403).json({ error: 'GEMINI_API_KEY di Vercel tidak valid atau belum aktif.' });
      }
      if (apiRes.status === 429) {
        return res.status(429).json({ error: 'Kuota API Gemini sedang penuh. Tunggu sebentar lalu coba lagi.' });
      }
    }

    if (!data) {
      return res.status(502).json({ error: `Gagal menghubungi Gemini AI (${lastErr || 'model tidak tersedia'}).` });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.is_food === false) {
      return res.status(422).json({ error: parsed.note || 'Objek pada foto tidak terdeteksi sebagai makanan atau minuman.' });
    }

    return res.status(200).json({
      name: String(parsed.name || 'Makanan Terdeteksi').trim(),
      components: String(parsed.components || '').trim(),
      unit: String(parsed.unit || 'porsi').trim(),
      grams: Math.max(10, Math.round(Number(parsed.grams) || 150)),
      kcal: Math.max(0, Math.round(Number(parsed.kcal) || 0)),
      protein: Math.max(0, Number((Number(parsed.protein) || 0).toFixed(1))),
      carbs: Math.max(0, Number((Number(parsed.carbs) || 0).toFixed(1))),
      fat: Math.max(0, Number((Number(parsed.fat) || 0).toFixed(1))),
      confidence: String(parsed.confidence || 'sedang').toLowerCase(),
      note: String(parsed.note || 'Perkiraan berdasarkan visual foto.').trim()
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Terjadi kesalahan saat menganalisis foto.' });
  }
}
