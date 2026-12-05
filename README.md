# Dayfit — Panduan Deploy Gratis ke Vercel (iPhone Ready)

Paket ini sudah siap di-deploy ke **Vercel** agar API Key Gemini tersimpan permanen dan aman di server (tidak perlu isi API Key di aplikasi).

## Langkah Deploy (3 Menit)

1. **Upload folder ini ke GitHub** (buat repository baru — boleh **Private** supaya khusus pribadi — lalu upload semua isi folder `dayfit-vercel`).
2. **Import ke Vercel:**
   - Buka [vercel.com](https://vercel.com), login gratis (bisa pakai GitHub).
   - Klik **Add New → Project**, pilih repository `dayfit` lo.
   - Buka bagian **Environment Variables**, tambahkan:
     - **Key:** `GEMINI_API_KEY`
     - **Value:** *(tempel Gemini API Key lo dari aistudio.google.com/apikey)*
   - Klik **Deploy** dan tunggu ~30 detik sampai dapat link `https://nama-app.vercel.app`.
3. **Pasang di Home Screen iPhone:**
   - Buka link Vercel tersebut di **Safari** iPhone.
   - Tap tombol **Share** (ikon kotak + panah ke atas) → pilih **Add to Home Screen** (*Tambah ke Layar Utama*).
   - Selesai! Buka **Dayfit** dari Home Screen dan langsung pakai fitur foto makanan tanpa pernah isi API Key lagi.
