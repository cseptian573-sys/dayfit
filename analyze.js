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
    const { base64Data, mimeType, mode } = req.body || {};
    if (!base64Data) {
      return res.status(400).json({ error: 'Data foto tidak ditemukan.' });
    }

    const isLabelMode = mode === 'nutrition_label';

    const prompt = isLabelMode
      ? [
          'Kamu adalah pembaca Label Informasi Nilai Gizi (Nutrition Facts) kemasan makanan/minuman yang presisi.',
          'Baca teks angka pada tabel Informasi Nilai Gizi di foto kemasan ini secara akurat.',
          'Ambil nilai PER TAKARAN SAJI (per serving), bukan per 100g kecuali hanya tersedia per 100g.',
          'Jawab HANYA dalam format JSON valid:',
          '{',
          '  "is_food": true,',
          '  "name": "Nama produk jika terlihat, atau Produk Kemasan",',
          '  "unit": "sajian / bungkus / botol / kotak (sesuai takaran saji di label)",',
          '  "grams": 100,',
          '  "kcal": 150,',
          '  "protein": 5.0,',
          '  "carbs": 20.0,',
          '  "fat": 6.0,',
          '  "components": "Ringkasan teks takaran saji & jumlah sajian per kemasan dari label",',
          '  "confidence": "tinggi",',
          '  "note": "Dibaca langsung dari tabel Informasi Nilai Gizi kemasan."',
          '}'
        ].join('\n')
      : [
          'Kamu adalah ahli gizi Indonesia yang teliti. Analisis foto makanan/minuman ini langkah demi langkah secara realistis.',
          'Panduan estimasi:',
          '1. Gunakan patokan skala visual di foto (ukuran piring, mangkuk, sendok, gelas, atau potongan) untuk menaksir berat gram setiap komponen.',
          '2. Pecah semua komponen yang terlihat ke dalam array "items" (lauk utama, karbohidrat, sayur, saus/bumbu kacang/dressing, kecap, gorengan, atau minyak terlihat).',
          '3. Perhitungkan metode masak (goreng, tumis berminyak, bersantan, bakar, kukus, rebus) saat menghitung kalori dan lemak per komponen.',
          '4. Gunakan acuan nilai gizi realistis masakan Indonesia (TKPI / USDA) dan jangan meremehkan kalori saus/bumbu kacang/minyak.',
          'Jawab HANYA dalam format JSON valid dengan skema berikut:',
          '{',
          '  "is_food": true,',
          '  "name": "Nama hidangan utama yang spesifik dalam Bahasa Indonesia",',
          '  "unit": "porsi / piring / mangkuk / potong / gelas",',
          '  "items": [',
          '    {',
          '      "name": "Nama komponen",',
          '      "portion": "Takaran lokal (mis. 2 potong, 3 sdm)",',
          '      "grams": 80,',
          '      "kcal": 155,',
          '      "protein": 8.5,',
          '      "carbs": 6.0,',
          '      "fat": 10.5',
          '    }',
          '  ],',
          '  "confidence": "tinggi / sedang / rendah",',
          '  "note": "Catatan singkat faktor ketidakpastian (mis. takaran minyak atau saus)"',
          '}',
          'Jika gambar bukan makanan/minuman, set "is_food": false dan jelaskan singkat di "note".'
        ].join('\n');

    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
    let data = null;
    let usedModel = '';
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
            temperature: 0.15
          }
        })
      });

      if (apiRes.ok) {
        data = await apiRes.json();
        usedModel = modelName;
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

    const items = Array.isArray(parsed.items) ? parsed.items : [];
    let totalGrams = 0, totalKcal = 0, totalProtein = 0, totalCarbs = 0, totalFat = 0;

    const componentParts = items.map((it) => {
      const g = Math.max(0, Math.round(Number(it.grams) || 0));
      const k = Math.max(0, Math.round(Number(it.kcal) || 0));
      const p = Math.max(0, Number(it.protein) || 0);
      const c = Math.max(0, Number(it.carbs) || 0);
      const f = Math.max(0, Number(it.fat) || 0);
      totalGrams += g; totalKcal += k; totalProtein += p; totalCarbs += c; totalFat += f;
      const portionStr = it.portion ? ` ${it.portion}` : '';
      return `${String(it.name || 'Komponen').trim()}${portionStr} (~${g}g, ${k} kkal)`;
    });

    const grams = totalGrams > 0 ? totalGrams : Math.max(10, Math.round(Number(parsed.grams) || 100));
    const kcal = totalKcal > 0 ? totalKcal : Math.max(0, Math.round(Number(parsed.kcal) || 0));
    const protein = Number((totalKcal > 0 ? totalProtein : (Number(parsed.protein) || 0)).toFixed(1));
    const carbs = Number((totalKcal > 0 ? totalCarbs : (Number(parsed.carbs) || 0)).toFixed(1));
    const fat = Number((totalKcal > 0 ? totalFat : (Number(parsed.fat) || 0)).toFixed(1));

    return res.status(200).json({
      name: String(parsed.name || 'Makanan Terdeteksi').trim(),
      components: componentParts.length > 0 ? componentParts.join(' · ') : String(parsed.components || '').trim(),
      unit: String(parsed.unit || 'porsi').trim(),
      grams, kcal, protein, carbs, fat,
      confidence: String(parsed.confidence || 'sedang').toLowerCase(),
      note: `${String(parsed.note || 'Perkiraan berdasarkan visual foto.').trim()} (Model: ${usedModel})`
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Terjadi kesalahan saat menganalisis foto.' });
  }
}
