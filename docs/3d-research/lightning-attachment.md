# 雲内電荷と上向きリーダーの試作

`python docs/3d-research/lightning_attachment.py --seed 31` で8秒の可視化と経路JSONを生成する。SciPy、NumPy、Pillow、ffmpegが必要。

雲の電荷は上部の正、中央の負、下部の弱い正の3つのガウス分布で近似し、無次元Poisson方程式 ∇²φ = −ρ を36³格子で解く。地表と上向きリーダーは電位0、雲内の下降リーダーは−1とする。上面と側面にはゼロ法線勾配を置く。リーダーの一格子の伸長ごとに電位を解き直し、電位差の2乗で候補を確率選択する。地表直上の最大電界が無次元しきい値0.025を超えた位置から上向きリーダー1本を開始し、互いが隣接すると接続する。しきい値、電荷、スケールは未校正。固定電位の導電路は簡略化で、電荷保存、発熱、放電の時間、雷撃電流は未計算。

参考となる観測では地表から上向きの放電が伸び、下降経路と接続する。[NOAAの高速撮影と説明](https://www.noaa.gov/jetstream/lightning/how-lightning-is-created/jetstream-max-lightning-process-keeping-in-step)と[高速映像を用いた接続過程の研究](https://doi.org/10.1029/2019GL085072)を参照。雲の正負電荷の概念配置は[カナダ天然資源省](https://natural-resources.canada.ca/forests-forestry/wildland-fires/lightning-more-information?wbdisable=false)を参照。

NOAAが記述する下降枝と上向き放電の接続をこのモデルでも生成できる。一方、動画は成長順を8秒に引き延ばした模式図であり、映像と同じ事象やフレームの定量比較ではない。自然雷は曲線状で、多数の上向き候補や明るい帰還雷撃が見られるが、今回は格子状の経路と単一の上向き候補のみを表示する。実写動画そのもののフレーム確認・定量比較は未実施。
