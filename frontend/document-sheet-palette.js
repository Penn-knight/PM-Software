export const sheetPalette=[
  'ffffff 4e83fd 14c0ff 00d6b9 34c724 b3d600 fff258 ff8800 f54a45 f14ba9 7f3bf5',
  'f8f9fa e1eaff d9f3fd d5f6f2 d9f5d6 eef6c6 faf1d1 fed4a4 fbbfbc fdddef ece2fe',
  'dee0e3 bacefd 7edafb 64e8d6 8ee085 c3dd40 fad355 ffba6b f76964 f57ac0 ad82f7',
  '8f959e 3370ff 049fd7 04b49c 2ea121 8fac02 ffc60a de7802 d83931 f01d94 6425d0',
  '373c43 245bdb 037eaa 036356 186010 667901 dc9b04 8f4f04 812520 9e1361 380d82',
  '1f2329 133c9a 006185 024b41 124b0c 495700 795101 6b3900 621c18 7a0f4b 270561'
].flatMap(row=>row.split(' ').map(rgb=>'#'+rgb.toUpperCase()));
