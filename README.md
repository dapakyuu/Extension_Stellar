# Stellar

Ekstensi Chrome untuk mencari lirik lagu di YouTube dan menampilkannya sebagai karaoke di samping video, lengkap dengan romaji untuk lagu Jepang.

## Fitur

- **Smart Search**: mencari ke LRCLIB, Musixmatch, NetEase, Megalobiz, Better Lyrics, YouTube Music, Genius, dan subtitle YouTube sekaligus. Hasil yang paling cocok dengan video ada di urutan teratas.
- **Pencarian manual** dengan judul dan artis sendiri.
- **Karaoke**: baris lirik mengikuti lagu, dengan offset waktu yang bisa diatur.
- **Romaji** untuk lirik berbahasa Jepang.
- Panel bisa digeser dan diatur transparansinya.

## Pasang

1. Unduh repo ini (**Code → Download ZIP**), lalu ekstrak.
2. Buka `chrome://extensions` dan aktifkan **Developer mode**.
3. Klik **Load unpacked**, lalu pilih folder hasil ekstrak.
4. Buka video di YouTube, klik ikon Stellar, lalu **Open Lyrics Panel**.

## Struktur

```
manifest.json      izin dan daftar script
content.js         panel lirik, karaoke, dan romaji
drag.js            menggeser panel
background.js      permintaan ke sumber lirik
popup.*            jendela saat ikon diklik
lyrics/            pencarian, pencocokan judul, dan sumber lirik
node_modules/      hanya tiga pustaka romaji yang dibutuhkan ekstensi
```

Romaji memakai [kuroshiro](https://github.com/hexenq/kuroshiro) dan [kuromoji.js](https://github.com/takuyaa/kuromoji.js).
