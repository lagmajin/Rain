# 3D 版 Rain 理論研究 4: 参考文献とメモ

今回の調査で見つけた資料と、それぞれ何の参考になるかのメモです。リンク先の内容は検索結果の抜粋をもとにしています。本文をすべて読んだわけではありません。

## 降水粒子の物理

- **Atlas ら（1973）の雨滴終端速度の実験式** — 雨粒の直径と落下速度の関係 `v_t(D) = 9.65 − 10.3 exp(−0.6 D)`。2D 版 `rain.js` の土台と同じ考え方。
- **Marshall–Palmer 分布（1948）** — 雨粒の粒径分布 `N(D) = N_0 exp(−ΛD)`。降水強度と粒径の関係を説明する。
  - 参考: https://clima.github.io/CloudMicrophysics.jl/dev/Microphysics1M
- **ガンマ分布による粒径分布の改良（Ulbrich 1983 ほか）** — 自然の雨は指数分布よりガンマ分布が合うという議論。
  - 参考: https://hess.copernicus.org/articles/8/1001/2004/hess-8-1001-2004.pdf
- **雨滴の運動方程式と乱流風の中の軌跡（2022）** — 抗力係数をレイノルズ数の関数にし、扁平変形の補正も入れた 3D の運動方程式。風の中の雨粒の扱いの参考。
  - https://amt.copernicus.org/articles/15/5861/2022
- **雪片の終端速度の観測（2010）** — `V = aD^b` の指数 `b` は約 0.18 で、係数 `a` が気象条件で変わる。雪の速度モデルの根拠。
  - https://journals.ametsoc.org/view/journals/atsc/67/5/2010jas3342.1.xml
- **雪片の落下速度のパラメータ化（2025）** — 雪片の抵抗から終端速度を求める研究。雪の空気抵抗の参考。
  - https://acp.copernicus.org/articles/25/16729/2025
- **フラクタルな雪片の終端速度** — 雪片の質量が `D^D_f` で増えるとすると `v_t ∝ D^((D_f−2)/2)`。粒径による速度差が小さいことの説明。
  - https://journals.le.ac.uk/index.php/pst/article/download/5153/5048/20372
- **雪の飛雪シミュレーション** — 雪粒子に働く重力と抗力の式。空気力と揚力は重力・抗力より 2 桁ほど小さいという整理。
  - https://www.greenleaf.dk/pdf/snow.pdf

## 体積雲・霧

- **Maxime Heckel「Real-time dreamy Cloudscapes with Volumetric Raymarching」** — レイマーチの基礎、青ノイズによるずらし、HG 位相関数。入門として読みやすい。
  - https://blog.maximeheckel.com/posts/real-time-cloudscapes-with-volumetric-raymarching
- **Real-time volumetric cloud rendering for games and simulations（2025）** — 天気マップと手続き型 3D ノイズ、単一散乱＋環境光の式。レイマーチの式が明快。
  - https://erk.fe.uni-lj.si/2025/papers/loboda(real_time_volumetric).pdf
- **Beer–Lambert と HG 位相関数の解説** — 透過率と散乱の基本式。
  - https://www.mysimulator.uk/content/articles/volumetric-rendering.html
- **Unreal Engine の体積雲リファレンス** — 位相関数の前後 2 つ、多重散乱の寄与と遮蔽の考え方。
  - https://dev.epicgames.com/documentation/unreal-engine/volumetric-clouds-reference
- **NVIDIA「An Approximate Mie Scattering Function」** — HG 関数を Mie 散乱の近似に使う方法。虹や前方散乱の見え方の参考。
  - https://research.nvidia.com/labs/rtr/approximate-mie
- **three.js `webgpu_volume_cloud`** — 3D テクスチャをレイマーチする体積雲の作例。
  - https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_volume_cloud.html
- **webgpu_realtime_clouds** — 計算シェーダーによる体積雲。時間蓄積を使うのでシーク再現性とは相性が悪い点に注意。
  - https://github.com/joshbrew/webgpu_realtime_clouds

## 雨・雪の描画

- **three.js `webgpu_compute_particles_rain`** — 計算シェーダーで雨粒を動かし、板と波紋を描く作例。
  - https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_compute_particles_rain.html
- **Voxolith の atmosphere** — 雨・雪を解析的な粒としてレイマーチし、深度で隠す。粒のデータを送らない方式。
  - https://voxolith.github.io/docs/renderer/atmosphere
- **threejs-weathering** — three.js 向けの雨・雪・雷・濡れた材質の部品集。API の参考。
  - https://askalice.github.io/threejs-worldgen/weathering
- **three-precip.js / three-wet.js（GameSystems）** — 粒の位置を頂点シェーダーだけで決め、濡れ・水たまり・波紋・積雪を標準マテリアルに足す設計。
  - https://github.com/kblood/GameSystems/blob/main/docs/weather_system.md
- **DriftEngine の fog and weather** — 風・雨の筋・雷・水たまりの映り込みをまとめた例。
  - https://driftengine.dev/examples/weather
- **ABYSSAL（natural-disasters）** — WebGL2 だけで体積雲、海面、雨、稲妻、露出、ブルーム、AgX を実装した作例。ファイル構成の参考。
  - https://github.com/Token-Gremlin/natural-disasters
- **Plume3D の weather demo** — 雨と雪を 1 つのシェーダーで扱い、落下を GPU で時刻から計算する例。
  - https://docs.plume3d.com/examples/weather-demo

## 自分のプロジェクト内の関連ファイル

- 2D 版の式: `rain.js`（終端速度・風）、`particles.js`（抵抗・刻み）、`mixed.js`（雹・みぞれ）、`collisions.js`（着弾・積雪）、`contact.js`（飛沫）、`surface.js`（路面反射・波紋）、`storm.js`・`atmosphere.js`（雲・光・霧）、`winter.js`（つらら・霜）、`rainbow.js`、`studio.js`（稲妻・後処理）、`weather.js`（時刻の関数）。
- 既存の研究メモ: `docs/3d-version.md`（全体像）

## 次に調べるとよいこと

- スクリーンスペース反射と平面反射の誤差・処理量の比較。
- 雨粒の筋を「板」で描くときの最小の太さと、ちらつき（時間的なエイリアシング）の抑え方。
- 雪面のきらめき（法線分布と鏡面反射）の実用的な近似。
- ブラウザーでの WebGL2 と WebGPU の対応状況（2026 年時点の更新）。
- 手持ち動画のカメラ合わせの軽い近似（消失点と水平線だけを使う方法）。
