# Rain の独立した対流雲

CUDA と対応する CuPy、NumPy、SciPy、ffmpeg を用意してリポジトリ直下から実行する。

    python docs/3d-research/storm_cloud.py
    python docs/3d-research/storm_cloud.py --orbit --out preview/cloud-orbit.mp4
    python docs/3d-research/check_storm_cloud.py

既定で50ステップ予熱後300フレームを出力。--orbit は350ステップで固定。--latent、--wind、--seed、--stride で潜熱係数、風、流入の乱れ、1フレームの更新数を指定する。通常出力と同名の npz に最終場を z,y,x の順で保存。速度成分は x,y,z、上方向は y。160×112×96、速度は格子/ステップ。温度偏差、水蒸気、液滴は無次元。

## 参考にした考え方

- PyroLab volume/solver.h の湿った地表流入・潜熱と上空の安定層。セミラグランジュ移流、浮力と液滴荷重、Jacobi 20回の圧力投影をCUDAで実装。[Dobashiらの雲の生成](https://imelab.sakura.ne.jp/doba/projects/cloud_control/control_cloud.pdf)を参照。
- ArtifactCore StarfieldGenerator の多重スケールのゆらぎを3次元の乱れに変更。GraphicsLab 31_generic_path の流れる密度と太陽方向の自己遮蔽を体積に適用。
- Artifact volumetricCloud_renderCS の散乱次数の近似を参考に、直接透過と光学厚を小さくした補助項を使用。StarLab の光学厚に沿う指数減衰を、区間ごとの 1−exp(−Δτ) で手前から合成。
- ArtifactStudio planetary_atmosphere_scattering_rd の球形大気と分子・エアロゾルの高度減衰を背景に使用。背景は行ごとに事前積分し、夕方の色は演出。

各リポジトリの独立コミットやソースを取り込まず、選んだ手法を新規実装。密度の生成は流体、細部の揺らぎは描画時の補助ノイズ。移流の数値拡散と境界吸収があり、水の総量は保存しない。気象予測、電荷・降水、雷との結合、厳密な多重散乱は対象外。

seed 41、風0.34、350ステップで水平面の液滴総和が1を超える最上層は、潜熱なし82、係数1.2で90。後者の投影後の発散ノルムは投影前の約16%。雲底は初期試作の0から13へ移った。気象観測値との校正は行っていない。

## 混相と雲内放電

    python docs/3d-research/electrified_cloud.py
    python docs/3d-research/check_electrified_cloud.py
    python docs/3d-research/cloud_network.py

preview/storm.mp4、同名の WAV と CSV を出力。--threshold は無次元の発火閾値、--seed は流入と分岐の乱数、--neural は学習した陰影。通常の雲と同じ依存に加えて雷鳴用 SciPy を使用。雲の時間は早送り。既定12秒の成長後は7秒間場を固定し、雷鳴を聞きながら視点を回す。

[NOAA NSSL](https://www.nssl.noaa.gov/education/svrwx101/lightning/faq/) の混相による帯電を参考にした。水滴・氷晶・霰は格子内の量。高度と熱偏差から温度を仮定し、凍結、着氷、融解を簡略化。融解分は即蒸発させる。氷晶と霰の落下差0.385、両者の量と過冷却水量の積、−16℃付近に山を持つ係数で正負同量を移す。極性反転や実測の電荷量は扱わない。氷相と電荷は方向分割の風上法。融解後も電荷は残り、粒子と電荷の対応は近似。端での氷相の吸収と液相の移流誤差で水総量は厳密には保存しない。

4ステップごとに4³セルを平均し、ゼロ境界の離散Poisson方程式を正弦変換で解く。雲内の最大電場が0.034以上のとき、電位差を重みに両極方向へ確率的に伸長。経路近傍で同量の正負電荷を除去。電場の逐次再解法や地面との接続は行わない。雷光は経路距離から得た近似光源を視線積分。音は18 m/セル、聴取点900 m手前を仮定し既存の衝撃波を中和量で重み付け。気象場の時空間尺度と同期した実測の雷撃電流ではない。

seed 41 で176、208、252、296ステップに発光。帯電効率ゼロで0回。360ステップ後の正負は +367.07276225 と −367.07276244。従来の補間移流では電荷がずれたため面の流束を共有。実写 [Logroño](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm) の0/274/549/823フレームと [Rende](https://commons.wikimedia.org/wiki/File:Cumulonimbus_Lightning_2017-08-29_seen_from_Rende,_Italy.webm) の70/74/77フレームを比較。低層の横のつながりと、雷光の手前に残る影を参考にした。まだ孤立した細い巻き上がりと滑らかな外縁が残る。

### 陰影近似

seed 93の6時点の太陽方向の透過を教師に8点積分から固定ReLU 12個の出力重みを最小二乗で学習。seed 41の300ステップ目、RTX 4070 Ti、CUDAイベント5組の中央値。陰影100反復の1回分と、描画とCPU転送10反復の1回分。通常0.121/2.008 ms、学習版0.109/1.916 ms、同じ8点で直接指数関数0.047/1.783 ms。学習版のRGB絶対誤差平均0.454、最大58、直接版0.801、最大63（255段階）。GPUの動作状態による変動があり1視点での評価。学習コストを含まず、流体・電荷の更新は全方式共通。
