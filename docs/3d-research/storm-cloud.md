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
