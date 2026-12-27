# Сторонние библиотеки (локальные копии)

Все файлы лежат рядом с сайтом, без CDN и внешних запросов во время работы.

| Файл | Проект | Версия | Лицензия | Источник |
|---|---|---|---|---|
| `pdf-lib.min.js` | pdf-lib | 1.17.1 | MIT (`LICENSE-pdf-lib.txt`) | https://github.com/Hopding/pdf-lib |
| `pdf.min.mjs`, `pdf.worker.min.mjs` | PDF.js (pdfjs-dist) | 4.10.38 | Apache-2.0 (`LICENSE-pdfjs.txt`) | https://github.com/mozilla/pdf.js |
| `jszip.min.js` | JSZip | 3.10.1 | MIT / GPLv3 (`LICENSE-jszip.txt`) | https://github.com/Stuk/jszip |
| `fontkit.umd.min.js` | @pdf-lib/fontkit (foliojs/fontkit) | 1.1.1 | MIT (`LICENSE-fontkit.txt`) | https://github.com/foliojs/fontkit |
| `fonts/DejaVuSans*.ttf` | DejaVu Sans (Regular, Bold, Oblique, BoldOblique, Mono) | 2.37.3 | свободная лицензия DejaVu (`fonts/LICENSE.txt`) | https://dejavu-fonts.github.io/ |

`fontkit` и шрифты DejaVu используются вкладкой «Markdown → PDF»: шрифты встраиваются в документ (с кириллицей и латиницей), чтобы PDF одинаково выглядел на любом устройстве.
