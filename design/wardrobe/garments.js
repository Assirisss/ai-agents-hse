// Стилизованные силуэты вещей для макета. В приложении их заменят фото с удалённым фоном (BiRefNet).
// Все рисунки в одной системе координат 200 × 220, чтобы коллаж раскладывался по слотам.
(function () {
  const SH = 'rgba(0,0,0,.18)';
  const SH2 = 'rgba(0,0,0,.28)';
  const HL = 'rgba(255,255,255,.16)';
  const LINE = 'rgba(0,0,0,.22)';

  const sweaterBody =
    'M74 26 Q100 40 126 26 L154 34 Q172 40 176 62 L186 168 L164 172 L150 84 L148 196 Q100 204 52 196 L50 84 L36 172 L14 168 L24 62 Q28 40 46 34 Z';
  const coatBody =
    'M74 18 Q100 28 126 18 L156 28 Q174 36 178 58 L190 178 L168 182 L154 86 L158 214 Q100 222 42 214 L46 86 L32 182 L10 178 L22 58 Q26 36 44 28 Z';

  const G = {
    tee: (c) => `
      <path d="M74 28 Q100 44 126 28 L152 36 L180 62 L162 88 L146 78 L146 190 Q100 198 54 190 L54 78 L38 88 L20 62 L48 36 Z" fill="${c}"/>
      <path d="M54 78 L54 190 Q68 193 82 194 L76 92 Z" fill="${SH}"/>
      <path d="M74 28 Q100 50 126 28" fill="none" stroke="${LINE}" stroke-width="3"/>
      <path d="M26 70 L42 82 M174 70 L158 82" stroke="${LINE}" stroke-width="2"/>`,

    sweater: (c) => `
      <path d="${sweaterBody}" fill="${c}"/>
      <path d="M50 84 L52 196 Q66 199 80 200 L74 96 Z" fill="${SH}"/>
      <path d="M74 26 Q100 40 126 26 L122 36 Q100 48 78 36 Z" fill="${SH2}"/>
      <path d="M52 184 Q100 192 148 184 L148 196 Q100 204 52 196 Z" fill="${SH}"/>
      <path d="M16 156 L37 160 M163 160 L184 156" stroke="${LINE}" stroke-width="7"/>
      <g stroke="rgba(255,255,255,.05)" stroke-width="2">
        <path d="M70 60 V180 M84 56 V184 M98 54 V186 M112 56 V186 M126 58 V184 M140 64 V180"/>
      </g>`,

    turtleneck: (c) => `
      <path d="${sweaterBody}" fill="${c}"/>
      <path d="M76 6 L124 6 L128 32 Q100 44 72 32 Z" fill="${c}"/>
      <path d="M76 6 L124 6 L128 32 Q100 44 72 32 Z" fill="${SH}"/>
      <g stroke="rgba(255,255,255,.07)" stroke-width="2"><path d="M84 8 V36 M94 8 V39 M104 8 V39 M114 8 V37"/></g>
      <path d="M50 84 L52 196 Q66 199 80 200 L74 96 Z" fill="${SH}"/>
      <path d="M52 184 Q100 192 148 184 L148 196 Q100 204 52 196 Z" fill="${SH}"/>
      <path d="M16 156 L37 160 M163 160 L184 156" stroke="${LINE}" stroke-width="7"/>`,

    shirt: (c) => `
      <path d="${sweaterBody}" fill="${c}"/>
      <path d="M50 84 L52 196 Q66 199 80 200 L74 96 Z" fill="${SH}"/>
      <path d="M78 22 L100 48 L91 58 L70 34 Z" fill="${HL}" stroke="${LINE}" stroke-width="1.2"/>
      <path d="M122 22 L100 48 L109 58 L130 34 Z" fill="${HL}" stroke="${LINE}" stroke-width="1.2"/>
      <path d="M100 48 V198" stroke="${LINE}" stroke-width="1.5"/>
      <g fill="${SH2}"><circle cx="104" cy="66" r="2.2"/><circle cx="104" cy="90" r="2.2"/><circle cx="104" cy="114" r="2.2"/><circle cx="104" cy="138" r="2.2"/><circle cx="104" cy="162" r="2.2"/></g>
      <path d="M62 74 h22 v24 h-22 z" fill="none" stroke="${LINE}" stroke-width="1.4"/>
      <path d="M15 152 L36 156 L35 170 L14 167 Z M164 156 L185 152 L186 167 L165 170 Z" fill="${SH}"/>`,

    overshirt: (c) => `
      <path d="${sweaterBody}" fill="${c}"/>
      <path d="M50 84 L52 196 Q66 199 80 200 L74 96 Z" fill="${SH}"/>
      <path d="M76 22 L100 50 L90 62 L66 34 Z" fill="${SH}" />
      <path d="M124 22 L100 50 L110 62 L134 34 Z" fill="${SH}" />
      <path d="M100 50 V198" stroke="${LINE}" stroke-width="2"/>
      <g fill="rgba(0,0,0,.4)"><circle cx="105" cy="72" r="3"/><circle cx="105" cy="104" r="3"/><circle cx="105" cy="136" r="3"/><circle cx="105" cy="168" r="3"/></g>
      <g fill="none" stroke="${LINE}" stroke-width="1.6">
        <path d="M60 70 h26 v28 h-26 z M60 70 h26 v8 h-26"/><path d="M114 70 h26 v28 h-26 z M114 70 h26 v8 h-26"/>
        <path d="M58 132 h30 v34 h-30 z"/><path d="M112 132 h30 v34 h-30 z"/>
      </g>`,

    hoodie: (c) => `
      <path d="M66 34 Q66 2 100 2 Q134 2 134 34 Q100 50 66 34 Z" fill="${c}"/>
      <path d="M66 34 Q66 2 100 2 Q134 2 134 34 Q100 50 66 34 Z" fill="${SH2}"/>
      <path d="${sweaterBody}" fill="${c}"/>
      <path d="M50 84 L52 196 Q66 199 80 200 L74 96 Z" fill="${SH}"/>
      <path d="M78 30 Q100 46 122 30 Q100 58 78 30 Z" fill="rgba(0,0,0,.35)"/>
      <path d="M92 44 L90 78 M108 44 L110 78" stroke="rgba(255,255,255,.55)" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M66 138 L134 138 L146 178 L54 178 Z" fill="none" stroke="${LINE}" stroke-width="2"/>
      <path d="M52 184 Q100 192 148 184 L148 196 Q100 204 52 196 Z" fill="${SH}"/>`,

    blazer: (c) => `
      <path d="M74 22 Q100 30 126 22 L156 30 Q172 36 176 58 L186 170 L164 174 L152 86 L152 204 Q100 212 48 204 L48 86 L36 174 L14 170 L24 58 Q28 36 44 30 Z" fill="${c}"/>
      <path d="M86 22 L100 74 L114 22 Q100 30 86 22 Z" fill="#e8e3d8"/>
      <path d="M76 24 L100 112 L88 122 L62 40 Z" fill="${SH2}"/>
      <path d="M124 24 L100 112 L112 122 L138 40 Z" fill="${SH2}"/>
      <path d="M48 86 L48 204 Q62 207 76 208 L72 98 Z" fill="${SH}"/>
      <g fill="rgba(0,0,0,.45)"><circle cx="100" cy="132" r="3.2"/><circle cx="100" cy="158" r="3.2"/></g>
      <path d="M58 166 h30 M112 166 h30 M118 84 h20" stroke="${LINE}" stroke-width="2.2"/>`,

    coat: (c) => `
      <path d="${coatBody}" fill="${c}"/>
      <path d="M46 86 L42 214 Q58 218 74 219 L70 98 Z" fill="${SH}"/>
      <path d="M74 20 L100 104 L86 114 L60 36 Z" fill="${SH2}"/>
      <path d="M126 20 L100 104 L114 114 L140 36 Z" fill="${SH2}"/>
      <path d="M48 120 L152 120 L153 134 L47 134 Z" fill="${SH}"/>
      <rect x="94" y="118" width="14" height="18" rx="2" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="2"/>
      <g fill="rgba(0,0,0,.45)"><circle cx="88" cy="150" r="3"/><circle cx="114" cy="150" r="3"/><circle cx="88" cy="174" r="3"/><circle cx="114" cy="174" r="3"/></g>
      <path d="M58 160 L64 188 M142 160 L136 188" stroke="${LINE}" stroke-width="2"/>`,

    puffer: (c) => `
      <path d="M50 84 Q42 40 74 30 L126 30 Q158 40 150 84 L182 164 L160 172 L150 112 L150 194 Q100 202 50 194 L50 112 L40 172 L18 164 Z" fill="${c}"/>
      <path d="M70 12 L130 12 L132 36 Q100 46 68 36 Z" fill="${c}"/>
      <path d="M70 12 L130 12 L132 36 Q100 46 68 36 Z" fill="${SH}"/>
      <g fill="none" stroke="rgba(255,255,255,.1)" stroke-width="3">
        <path d="M52 62 Q100 70 148 62"/><path d="M50 92 Q100 100 150 92"/><path d="M50 122 Q100 130 150 122"/><path d="M50 152 Q100 160 150 152"/><path d="M50 180 Q100 188 150 180"/>
        <path d="M34 120 L52 116 M148 116 L166 120 M28 144 L46 140 M154 140 L172 144"/>
      </g>
      <path d="M100 14 V198" stroke="rgba(0,0,0,.5)" stroke-width="2.4"/>
      <path d="M50 112 L50 194 Q62 198 76 199 L72 118 Z" fill="${SH}"/>`,

    trousers: (c) => `
      <path d="M58 14 L142 14 L148 206 L110 208 L100 80 L90 208 L52 206 Z" fill="${c}"/>
      <path d="M58 14 L142 14 L142 28 L58 28 Z" fill="${SH}"/>
      <path d="M58 28 L52 206 L72 207 L74 40 Z" fill="${SH}"/>
      <path d="M80 32 L72 204 M120 32 L128 204" stroke="rgba(255,255,255,.09)" stroke-width="2"/>
      <path d="M100 28 V70" stroke="${LINE}" stroke-width="1.6"/>
      <g fill="rgba(0,0,0,.35)"><rect x="66" y="12" width="5" height="18" rx="1"/><rect x="129" y="12" width="5" height="18" rx="1"/></g>`,

    jeans: (c) => `
      <path d="M58 14 L142 14 L148 206 L110 208 L100 80 L90 208 L52 206 Z" fill="${c}"/>
      <path d="M58 14 L142 14 L142 28 L58 28 Z" fill="${SH}"/>
      <path d="M58 28 L52 206 L72 207 L74 40 Z" fill="${SH}"/>
      <g fill="none" stroke="#d29a4f" stroke-width="1.5" stroke-dasharray="3 3" opacity=".8">
        <path d="M60 32 Q78 34 82 54"/><path d="M140 32 Q122 34 118 54"/><path d="M100 28 V66 Q98 74 92 74"/>
        <path d="M54 198 L90 200 M110 200 L146 198"/><path d="M58 26 H142"/>
      </g>
      <circle cx="100" cy="21" r="3" fill="#b8b2a6"/>`,

    sneaker: (c, s = '#f3f0e9') => `
      <path d="M22 128 Q22 98 50 92 L88 80 Q106 74 120 90 L142 110 Q178 112 184 128 L184 140 L22 140 Z" fill="${c}"/>
      <path d="M22 128 Q22 98 50 92 L60 90 Q46 104 44 140 L22 140 Z" fill="${SH}"/>
      <path d="M18 140 L188 140 Q190 156 176 158 L30 158 Q16 156 18 140 Z" fill="${s}"/>
      <path d="M18 146 L188 146" stroke="rgba(0,0,0,.12)" stroke-width="2"/>
      <g stroke="rgba(0,0,0,.35)" stroke-width="2.4" stroke-linecap="round"><path d="M94 90 L104 84 M102 98 L112 92 M110 106 L120 100 M118 114 L128 108"/></g>
      <path d="M58 128 Q104 112 160 126" fill="none" stroke="rgba(0,0,0,.14)" stroke-width="2"/>`,

    chelsea: (c) => `
      <path d="M56 18 L120 18 L122 110 Q168 114 182 138 L182 150 L52 150 L52 116 Q50 60 56 18 Z" fill="${c}"/>
      <path d="M56 18 L70 18 Q64 70 66 150 L52 150 L52 116 Q50 60 56 18 Z" fill="${SH}"/>
      <path d="M94 22 Q90 66 98 110 L112 110 Q104 66 110 22 Z" fill="rgba(0,0,0,.32)"/>
      <path d="M106 4 Q118 4 118 18 L106 18 Z" fill="${c}" stroke="rgba(0,0,0,.3)"/>
      <path d="M48 150 L186 150 L186 162 L48 162 Z" fill="#1d1916"/>
      <path d="M48 150 L80 150 L80 168 L48 168 Z" fill="#1d1916"/>
      <path d="M126 116 Q160 120 176 136" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="3"/>`,

    loafer: (c) => `
      <path d="M20 128 Q24 104 60 100 L124 96 Q170 102 182 126 L182 140 L20 140 Z" fill="${c}"/>
      <path d="M20 128 Q24 104 60 100 L66 100 Q46 112 44 140 L20 140 Z" fill="${SH}"/>
      <path d="M90 102 Q120 92 148 102 L144 114 Q120 106 94 114 Z" fill="rgba(0,0,0,.35)"/>
      <path d="M112 104 h14 v6 h-14 z" fill="rgba(255,255,255,.2)"/>
      <path d="M16 140 L186 140 L186 150 L16 150 Z" fill="#171412"/>
      <path d="M16 140 L50 140 L50 156 L16 156 Z" fill="#171412"/>
      <path d="M130 108 Q160 112 172 126" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="3"/>`,

    tote: (c) => `
      <path d="M70 84 Q70 26 100 26 Q130 26 130 84" fill="none" stroke="${c}" stroke-width="10"/>
      <path d="M70 84 Q70 26 100 26 Q130 26 130 84" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="10"/>
      <path d="M40 82 L160 82 L172 202 L28 202 Z" fill="${c}"/>
      <path d="M40 82 L60 82 L52 202 L28 202 Z" fill="${SH}"/>
      <path d="M40 92 L160 92" stroke="rgba(255,255,255,.12)" stroke-width="2" stroke-dasharray="4 3"/>
      <path d="M46 194 L154 194" stroke="rgba(255,255,255,.1)" stroke-width="2" stroke-dasharray="4 3"/>`,

    watch: (c) => `
      <path d="M86 16 L114 16 L116 204 L84 204 Z" fill="${c}"/>
      <path d="M86 16 L94 16 L92 204 L84 204 Z" fill="${SH}"/>
      <g fill="rgba(0,0,0,.35)"><circle cx="100" cy="172" r="2.4"/><circle cx="100" cy="184" r="2.4"/><circle cx="100" cy="196" r="2.4"/></g>
      <circle cx="100" cy="106" r="40" fill="#cfc9bd"/>
      <circle cx="100" cy="106" r="40" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="2"/>
      <circle cx="100" cy="106" r="33" fill="#14120f"/>
      <g stroke="#cfc9bd" stroke-width="2.4" stroke-linecap="round"><path d="M100 78 V84 M100 128 V134 M72 106 H78 M122 106 H128"/></g>
      <path d="M100 106 L100 88 M100 106 L114 112" stroke="#ede8e0" stroke-width="2.6" stroke-linecap="round"/>
      <rect x="140" y="100" width="8" height="12" rx="2" fill="#b7b0a3"/>`,

    scarf: (c) => `
      <path d="M56 18 Q100 42 144 18 L154 38 Q120 66 114 120 L118 196 L88 196 L90 120 Q80 70 46 38 Z" fill="${c}"/>
      <path d="M56 18 Q100 42 144 18 L146 26 Q100 50 54 26 Z" fill="${SH}"/>
      <path d="M90 120 L88 196 L100 196 L102 124 Z" fill="${SH}"/>
      <g stroke="rgba(255,255,255,.12)" stroke-width="3"><path d="M90 150 L117 150 M89 162 L117 162"/></g>
      <g stroke="${c}" stroke-width="2"><path d="M90 196 V210 M95 196 V212 M100 196 V210 M105 196 V212 M110 196 V210 M115 196 V211"/></g>`,

    beanie: (c) => `
      <path d="M46 132 Q46 46 100 42 Q154 46 154 132 Z" fill="${c}"/>
      <path d="M46 132 Q46 46 100 42 Q70 60 68 132 Z" fill="${SH}"/>
      <path d="M38 124 L162 124 L162 166 L38 166 Z" fill="${c}"/>
      <path d="M38 124 L162 124 L162 166 L38 166 Z" fill="${SH}"/>
      <g stroke="rgba(0,0,0,.2)" stroke-width="2"><path d="M50 126 V164 M62 126 V164 M74 126 V164 M86 126 V164 M98 126 V164 M110 126 V164 M122 126 V164 M134 126 V164 M146 126 V164"/></g>
      <rect x="86" y="134" width="28" height="18" rx="2" fill="rgba(255,255,255,.18)"/>`,
  };

  window.garmentSVG = function (type, color, sole) {
    const draw = G[type] || G.tee;
    return `<svg viewBox="0 0 200 220" aria-hidden="true" class="garment">${draw(color, sole)}</svg>`;
  };
})();
