# Panduan instalasi vSender untuk Google Chrome

## Pasang dari kode sumber

1. Unduh ZIP repository dari GitHub dan ekstrak.
2. Buka `chrome://extensions` di Google Chrome.
3. Aktifkan **Developer mode**.
4. Klik **Load unpacked** lalu pilih folder **extension** yang berisi `manifest.json` (bukan folder repository di atasnya).
5. Klik ikon vSender pada toolbar dan buka `https://web.whatsapp.com/`.

**Perhatian:** Folder `extension` harus lengkap, termasuk `icons`, `libs`, dan `src`.

## Mengirim pesan

1. Pastikan daftar kontak telah menyetujui menerima pesan.
2. Siapkan file CSV/XLSX dengan kolom nomor telepon internasional (contoh `6281234567890`) dan nama.
3. Upload file di tab Setup, pilih kolom nomor, ketik pesan dengan variabel `{{nama}}`.
4. Tinjau preview dan pengaturan jeda, kemudian klik Start.
5. Pantau tab Progress, dan hentikan kampanye bila terjadi masalah.

## Troubleshooting

- **WhatsApp belum terhubung:** buka `https://web.whatsapp.com/`, login, refresh halaman, lalu buka ulang popup.
- **Manifest tidak ditemukan:** pilih folder `extension` yang benar saat Load unpacked.
- **Kontak tidak terbaca:** pastikan file benar-benar CSV/XLSX, header ada, dan nomor sesuai format internasional.
- **Pengiriman gagal:** pastikan tab WhatsApp Web tetap terbuka. Perubahan antarmuka WhatsApp dapat memengaruhi interaksi DOM.
- **Update lokal:** unduh versi terbaru, ganti isi folder hasil ekstrak, lalu klik Reload di `chrome://extensions`.

## Batasan

Ekstensi bekerja lewat WhatsApp Web, bukan WhatsApp Business Platform resmi. Tidak ada jaminan anti-blokir. Gunakan hanya untuk penerima yang memberikan izin dan patuhi persyaratan layanan WhatsApp.
