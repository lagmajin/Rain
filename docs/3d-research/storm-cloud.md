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

## 圧力初期値の学習

    python docs/3d-research/pressure_network.py
    python docs/3d-research/electrified_cloud.py --pressure n4 --out preview/neural-storm.mp4

最初のコマンドは重みを再学習し比較する。動画だけなら同梱の pressure_weights.txt を使える。圧力の既定は j20。--classic で以前の描画。--neural は陰影用の別スイッチ。新描画は雲底近くの水平方向の密度、薄い筋の除去、境界の摂動と高さによる陰影を描画だけに適用。湿度・電荷・発火判定には戻さない。

前ステップの圧力からJacobi 1回分の差 x を作り、6近傍平均作用素の5次Chebyshevフィルタで補正 h を予測。h と x の線形結合を対称ReLUに通し、出力係数を seed 93 の30時点で16回のJacobi補正に最小二乗で合わせた。n4 は推論後に重み0.5のJacobi 1回と通常3回。n2 は同じ学習係数を転用して1+1回。c4 は学習出力を使わず h を使う。最初の補正を重みなしにすると長時間で非有限値が出た。残差の厳密な収束保証はない。

RTX 4070 Ti、160×112×96、CUDAイベント、各方式120ステップ予熱、10回の追加予熱後に圧力50反復または更新25反復の平均を5組測定。各中央値を3回取りさらに中央値。圧力は同じ右辺を反復して処理時間のみ比較。更新には流体・混相・電荷移流を含み、放電探索・描画・音声・転送・学習を除く。予測用に配列3枚約19.7 MiB追加。

|方式|圧力 ms|更新 ms|凝結物量の時系列相対L1誤差 % 41 / 72|雲頂平均絶対差 41 / 72（セル）|
|---|---:|---:|---:|---:|
|j20|0.3039|1.7283|0 / 0|0 / 0|
|j10|0.1579|1.5478|25.49 / 17.74|2.36 / 3.84|
|c4|0.1892|1.6482|1.05 / 0.29|0.12 / 0.19|
|n4|0.1967|1.6319|0.68 / 0.24|0.07 / 0.11|
|n2|0.1582|1.6023|0.96 / 0.29|0.11 / 0.18|

360ステップを4刻みで評価。凝結物は液滴＋氷晶＋霰の総和、雲頂は層の総和が1を超える最上段。投影後の発散RMSはj20→n4で0.002293→0.002300、0.002443→0.002452。seed 41 のj20/n4は両方176,208,252,296に発光、後半2回の区間数は36→24と9→16。seed 72 のj20は156,192,260,336、n4は156,196,260,352。時間計測はGPU負荷で変動し、特にc4とn4の更新差から優劣は決められない。

## 粒径分布を持つ雲

    python docs/3d-research/electrified_cloud.py --droplets --pressure n4 --out preview/droplet-storm.mp4
    python docs/3d-research/check_droplets.py

半径3、7、13、22 µmに対応する液水量を4成分で移流。*.sizes.csv に4ステップごとの各区分の水量と実効半径を出す。[拡散成長](https://acp.copernicus.org/articles/25/5273/2025/)を参考に半径二乗を過飽和度に比例して更新し、隣接区分の体積で個数を内分。最小径未満は質量を残して個数を減らし、最大径で打ち切る。余剰蒸気の一部から小粒を追加し、交換量を飽和差の72%以下に制限する。蒸気と潜熱へ同じ交換量を反映し、凍結・着氷時は比例配分。半径二乗の係数180や核生成率は演出用で実時間の校正はない。合体や個別の沈降は未実装。局所交換を検査しており全域の保存保証はない。

[光学量と粒径の関係](https://repository.library.noaa.gov/view/noaa/51447/noaa_51447_DS2.pdf)から投影面積に比例する液水量/半径の和を消散に使用。さらに描画のみで未飽和域の霞と孤立した薄い筋を抑え、氷晶が多い上層では薄い輪郭を残す。発火判定にはこの描画処理を使わない。Logroño の実写で見た丸い塔と風下の薄い雲頂を目標にした。実写より低い雲の水平のつながりが少なく、周辺の巻き上がりが残る。

seed 41、n4。以前の176/208/252/296から180/240/276/296ステップに発光が移動。最終実効半径8.16 µm。水量0.01、飽和比0.92の単一粒径テストで1更新後の残量比は0、59.3、87.5、95.6%。RTX 4070 Ti、予熱100、40更新ずつ5組のCUDAイベント中央値はj20が2.015 ms、n4が1.900 ms（放電探索・描画を除く）。

## 周囲空気の混合と氷晶の昇華

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --out preview/mixing.mp4
    python docs/3d-research/check_mixing.py

解像できる巻き込みには従来の3D移流を使う。[雲縁の混合と蒸発冷却](https://journals.ametsoc.org/view/journals/atsc/65/3/2007jas2322.1.xml)は浅い積雲の研究。深い対流への適用は仮説。[Smagorinsky型](https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir6783.pdf)の格子単位の拡散率 Cs²√(2S:S)/0.7 を0.16以下に制限し、両側の算術平均で温度偏差・水蒸気・各粒径・氷相・電荷を六面で交換する。速度への渦粘性は含まない。氷晶には[拡散律速の昇華](https://www.redmondphysicalsciences.com/nelson1998Subl.pdf)を参考に氷飽和不足に応じた緩和を入れた。蒸気へ戻して潜熱を引き、電荷はトレーサーに残す。霰は対象外。係数と飽和曲線は未較正。

seed 41、n4、360更新、y>25で描画補正前の消散が(0.008,0.06)のセル数は従来298675、混合のみ289568、昇華のみ152082、併用150915。側面だけの筋の長さや画素数は測っていない。Logroñoの実写と比べて風下に隙間が大きく、細い巻き上がりも残る。放電は併用で200/240/280。CUDAイベントで予熱100、40更新を交互に10組計測した中央値はj20 2.597、n4 2.525 ms。順番固定5組では2.564、2.603 msとなり高速化は小さく変動する。描画と放電探索を除外。

## 地表供給と対流セル

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --out preview/thermal.mp4
    python docs/3d-research/check_convection.py --level 55 --out preview/updraft55.csv

[連続する浮力塊と乾燥空気の巻き込み](https://journals.ametsoc.org/view/journals/atsc/77/11/JAS-D-19-0243.1.xml)を参考に、周期的な加熱を静止した不均一な暖域に置換。地表各列の無次元供給率Rを0〜1に制限し、毎回0.014(1−R)を回復、格子高11の上向き速度wで0.055 max(w,0)Rを消費する。Rが減ると加熱と加湿が弱まり、氷晶と霰の荷重も浮力を減らす。混合による蒸発冷却と凝結加熱は既存モデルを使用。これは現象論的な境界条件で、地表熱収支や降水冷気外出流を解いていない。係数は映像用。供給が弱い試作では放電なし。最終版のseed 41は152/160/216/244/336で発光。

4ステップごとに断面内で上向き速度>0.4、液水＋氷晶>0.01、四近傍16セル以上を抽出。90断面中、複数検出は高さ55でseed 41が39→69、42が46→49、高さ40で41が52→58。重複面積順に一対一対応し、5回以上続きピーク面積が両端の2倍以上で終了時までに消えた区間は高さ55で41が2→1、42が0→1。断面の通過・合流・分裂も含み、3Dの寿命や崩壊頻度は確定できない。[Logroño実写](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm)の複数時点と定性比較。序盤に複数の塔が育つ一方、後半の雲頂は滑らかで側面に穴が残る。

## 雲縁の一方向AMR

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --amr --out preview/amr.mp4
    python docs/3d-research/check_amr.py --out preview/amr-reuse.csv

[大気境界層の適合格子研究](https://link.springer.com/article/10.1007/s10546-018-0335-9)を参考にした2段階の近似。親と六近傍で雲水＋氷晶の最大値>0.003、最小値<0.105、差>0.003を毎更新抽出。親ごとに2³子セルで温度偏差・水蒸気・液水・氷晶を逆追跡し、細格子外は旧親格子から補間。凝結と蒸発を一括近似し、子平均を親に合わせる。周囲との差による鉛直浮力を減衰付きで積分し移流に加え、変位を描画に最大1.6親セル反映。消散比の1.5乗と局所陰影は演出。圧力、粒径区分、氷相の生成、放電は親のみ。細格子の圧力投影、粗細界面の流束補正、親へのフィードバックは未実装。

seed 41、RTX 4070 Ti、n4、100更新予熱後260更新、同期した実時間の中央値。交互順、描画は5更新ごと52回、720p転送込み、放電探索・符号化除外。更新（光学比の準備込み）2.398→3.649 ms、描画1.625→2.083 ms。細分化率平均13.89%、最大17.64%。可変長作業配列の都度確保から65536親単位の交互バッファに替え、AMR更新の95パーセンタイル56.42→4.60 ms。2組の常駐配列は最大容量時に約246 MiB追加（配列サイズ試算、アロケータや一時配列を除く）。動画ハッシュ一致。60更新ごとの親と子平均の最大絶対差2.39e-7以下、親の状態一致。Logroñoの実写に対して細かな凹凸の改善は小さい。後半の塔が合体する大きな形状は変化しない。

## 速度の双方向AMR

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --two-way --out preview/coupled.mp4
    python docs/3d-research/check_coupling.py --out preview/coupled-timings.csv

[適合格子の圧力投影](https://ccse.lbl.gov/Publications/almgren/abch.imacs/abstract.html)を参考にした局所近似。--two-way は --amr を含む。子の速度増分を三成分に拡張し、格子幅0.5、単位時間で圧力補正を重み0.8のJacobi法で24反復する。パッチ外への増分流束はゼロ。親の流れは通過できる。親面に子4面の平均を加え、子の残差から線形補間した分を引く。親のn4は次の更新で再投影する。全格子同時の圧力解法やスカラー流束の双方向補正は含まない。

seed 41、RTX 4070 Ti、順番を交替し100更新後260更新の同期実時間中央値。放電探索と検証を除き一方向3.754 ms、双方向5.015 ms。720p描画転送52回で2.356→2.455 ms。20更新ごとに採取した後半13点の発散RMS中央値は子の増分0.002103→0.000525、親全体0.002256→0.002267。別実行12反復では子0.002133→0.000762、親0.002256→0.002275。子残差の面平均の最大絶対値は検査点で1e-6未満。最終密度マスクのIoUは0.755。発光は156/172/244。Logroño実写の複数時点との定性比較で、後半の雲頂の盛り上がりに差が出るが、実写の小さな塔が重なる形や水平な雲底は再現しきれない。

## 粗細の連成圧力と熱・水分の交換

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --out preview/composite.mp4
    python docs/3d-research/check_composite.py --out preview/composite-timings.csv

[Almgrenらの適合格子投影法](https://ccse.lbl.gov/Publications/almgren/abchw96/abstract.html)を参考にした一定密度・同一時間刻みの近似。n4の親予測後、未細分の親と細分領域の子を同じ圧力補正系に置き、同じ旧反復値から重み0.8で24回更新。親子の面法線方向の中心間距離3/4、面積1/4で、単位体積当たりの係数は親1/3、子8/3。接線方向の位置ずれを無視した二点近似で、親圧力そのものは次のニューラル予測用に保持する。

補正後の面速度で温度偏差、水蒸気、雲水の風上流束を見積もり、四小面平均と親の差の35%を隣接する親に逆符号で加える。水分は面ごとに供給側の16%で制限し、粒径区分と子の平均を再同期。35%は安定性を考慮した仮定。元の半ラグランジュ移流の厳密な面流束はないため、補正部分に限る保存性。温度偏差はエネルギーそのものではない。氷相流束や全域の収支は保証しない。

RTX 4070 Ti、seed 41、条件順を循環。100更新後の同期実時間中央値（監査回を除く247更新、描画52回、720p転送込み、放電探索と符号化を除く）。旧版／圧力のみ連成／流束も補正で更新5.103／7.366／7.994 ms、描画2.218／2.210／2.191 ms。20更新間隔で予熱後13点の親発散RMS中央値0.002267／0.000320／0.000334。子の圧力方程式の残差は補正前0.002504、補正後0.000736。流束補正による差分の総和の絶対値を絶対値の総和で割った値は予熱後3種とも最大6.65e-8、初期を含めると9.89e-6未満。子平均と親の一致、非負性、粒径別水量も検査。

最終密度>0.03の親セル数149199／150925／144630。流束補正込みの最終雲水量は前回比約3.6%減。雲の拡大は一律には起きなかった。[Logroñoの実写](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm)の複数時点と定性比較。中盤の塔の立ち上がりに変化はあるが、実写にある雲底の連なりや細かな雲頂の起伏はまだ少ない。発光156/180/244。

## 降水蒸発とコールドプール

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --cold-pool --frames 450 --out preview/pool.mp4
    python docs/3d-research/check_pool.py --out preview/pool-timings.csv
    python docs/3d-research/pool_view.py preview/pool.mp4 preview/pool-plan.mp4

[Torriらの研究](https://arxiv.org/abs/1511.02815)を参考にした無次元近似。融解水と暖域でしきい値0.055を超えた雲水の一部を降水にする。落下速度0.92、各軸2半ステップで輸送、下端を排水。未飽和なら雨を蒸発させ同量の蒸気を加え、潜熱を引く。負の浮力と地表での広がりは既存の3D流体と圧力投影から生じる。湿った地表を仮定し、下層風と飽和不足に応じて外部から水蒸気を追加。地面の貯水・熱収支や実時間は未較正。降水輸送・蒸発単独のテストで蒸気、雨、排水の合計と潜熱を検査。全域の水量保存保証はない。

seed 41。下6層平均の蒸発冷却トレーサー>0.02かつ温度偏差<−0.01を青、外側7セルを帯、格子高10の上向き速度を橙で表示。12更新ごとに速度>0.18の四近傍6セル以上を抽出し、帯に触れ、前回の強い上昇域から2セル超離れたものを白丸で示す。比較条件にも完全版の同じ帯を適用。444更新で1件、冷却なし、追加加湿なし、旧版は0件。中心付近13×13の最大速度は432→456で0.180→0.244、540でも0.188。高さ20では同じ期間の12更新刻みで0.18に達せず、立体追跡や因果の証明は未達。帯の強い上昇セル平均は完全版133、冷却なし161。450更新の雲領域は完全版132305、旧版175612。Logroño実写より細かな丸い塔が少なく、側面に筋や空洞が残る。

RTX 4070 Ti、n4、連成AMR、100更新予熱後350更新を2条件交互に同期計測。中央値は旧版24.94→25.26 ms、720p描画転送70回は5.77→5.82 ms。放電探索と符号化を除く。同時負荷を統制していないため同一実行内で比較する。動画の放電156/196/248、最後7秒はカメラのみ移動。診断動画は上記の固定条件専用。

## 鉛直分布と地表気塊

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --cold-pool --cape --frames 450 --out preview/cape.mp4
    python docs/3d-research/check_cape.py --out preview/cape-test.csv
    python docs/3d-research/check_cape_branch.py --out preview/cape-branch.csv

sounding.py の sounding(z,t,rh,p0) は高度m、気温K、相対湿度0〜1、地上気圧Paを受け取る。[湿潤断熱減率](https://unidata.github.io/MetPy/latest/api/generated/metpy.calc.moist_lapse.html)と[CAPE/CINの定義](https://unidata.github.io/MetPy/latest/api/generated/metpy.calc.cape_cin.html)を参考に静水圧、飽和まで乾燥断熱、以降液水の擬似断熱で積分。仮温度差から最初の飽和正浮力層を採用し交点は格子単位。MetPyとの数値一致は未検証。既定は301 K、--surface-rh .78、--lapse 6.6 K/km、11800 m以上等温。10 m刻みでLCL 540 m、LFC 870 m、EL 12350 m、CAPE 3502 J/kg、CIN −14.9 J/kg。減率3でCAPEゼロを検査。

120 mごとに温度を氷相へ、浮力を速度場へ渡す。地表由来の移流トレーサーと湿りに応じて、局所浮力と0.18倍の鉛直浮力を混合。低層の最大混合率55%では初期試作で放電せず、低層12%から上層55%に設定。無次元流体への写像は映像用で、音源の距離尺度や時間軸とは別。実測のサウンディングではない。

seed 41、RTX 4070 Ti、100更新後344更新を交互計測。同期実時間中央値25.09→25.95 ms、720p転送込み描画68回5.53→5.72 ms。探索と符号化は除く。放電192/244/280。[Logroñoの実写](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm)の複数時点と定性比較。中盤の丸い塔に比べ後半の側面が筋状。

別実験では444更新後に地表加熱・加湿を切り、格子高10の旧候補周辺25点を180更新追跡。平均高度のピークは旧14.10、新19.27だが、新版で同じ候補を検出していない。そこで444まで旧条件で再現して切替。履歴がない地表由来率を高さ10まで1、15まで線形減衰と仮定すると平均ピーク14.26、最高15.97。高度20到達なし。冷気や残留運動は継続するため純粋な自由対流の証明にはならない。

## 気塊の履歴による浮力

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 450 --cold-pool --history --edge .95 --out preview/history.mp4
    python docs/3d-research/check_history.py --out preview/history-timings.csv
    python docs/3d-research/check_history.py --branch --out preview/history-branch.csv

--history は --cape を含む。親格子で乾燥温位と水蒸気混合比を移流し、地表供給と降水の蒸発冷却を反映。環境気圧から温度を復元し、凝結分と潜熱を最大4回のNewton反復で求める。液相の擬似断熱近似。[仮温度](https://unidata.github.io/MetPy/latest/api/generated/metpy.calc.virtual_temperature.html)の環境との差で浮力を計算。格子内で混ざった履歴であり個々の分子の追跡ではない。既存の無次元雲水場とは別の補助場で、凝結は直接雲水に加算しない。放射、氷相潜熱や水量の完全な整合は未検証。地表供給の係数は演出用。--edge は粒径描画で水平二方向からの密度の支えが小さい筋を減衰する。

seed 41、n4、連成AMR、RTX 4070 Tiで100更新後350更新を交互に計測。共有曲線→履歴で中央値21.50→20.91 ms、描画転送70回4.81→4.67 ms。探索と符号化は除く。細分化範囲や形状も変わるため単独の高速化とは言えない。履歴2面で52.5 MiB追加。高さ12〜63、120〜450で30更新間隔、処理前の消散0.002〜0.08のセルの消散総和13853→7187、0.4超では676199→674780。雲縁の長さとは異なる。Logroño実写との定性比較では細い筋が一部残り、後半は雲頂が低い。

動画とは別に旧モデルで履歴のみ受動移流。444更新の冷気縁を再現してから加熱・加湿を止め、前回と同じ地表由来率の仮定で浮力を切替。25点の平均高度ピーク14.60、最高50.94。初期上昇域内の14点中2点が20を越えたが、横移動後の再上昇で雲水＋氷晶は最大0.00120、判定値0.01未満。境界の影響や他の流れへの乗り移りも排除できず、雲の自律成長は確認できない。

## 凝結・蒸発と描画の共通化

    python docs/3d-research/electrified_cloud.py --cs .23 --sublimation --pressure n4 --convection --composite --frames 450 --unified --edge .95 --out preview/unified.mp4
    python docs/3d-research/check_unified.py --budget --out preview/unified-budget.csv
    python docs/3d-research/check_unified.py --native --out preview/unified-native.csv
    python docs/3d-research/check_unified.py --out preview/unified-ms.csv
    python docs/3d-research/check_history.py --branch --unified --out preview/unified-branch.csv

--unified は履歴、粒径、降水を有効化する。[飽和調整](https://ethz.ch/content/dam/ethz/special-interest/usys/iac/iac-dam/documents/edu/courses/weather_and_climate_models/FS2024/04c_Param_Large_scale_clouds_2024.pdf)で圧力一定、蒸発は液水が尽きるまで、凝結は蒸気が尽きるまでに制限。地表の混合比を水分単位とし、粒径分布を調整後の液水総量に合わせる。子格子は親の交換量を補間して平均を同期。氷相の潜熱も温位へ戻す。濃い雲の消散は描画用に圧縮。従来の無次元温度偏差と物理温位の併用は近似で、厳密な保存型の熱力学ソルバーではない。

450更新、単精度で液相調整直前直後の最大絶対差は混合比3.20e-9 kg/kg以下、局所比エンタルピー0.020 J/kg以下。監査は全セル等重み。水蒸気＋雲水＋氷晶＋霰＋雨＋累積排水は6054.26→6347.25。供給6458.11、既知の境界減衰4523.98を除いた差は−1641.15。cp(T+2490rv−333ri)の総和の未説明差は約−4.38e9。いずれも移流・混合・境界・相調整の段階に集中し、後続の氷相・降水・AMRの差は水−0.0019、熱+1.40e5。温位移流に伴う圧力仕事や温度境界緩和を差し引いていない。領域総質量・総エネルギーの保存は未達。

seed 41。前回候補444更新で水蒸気を保持して移行し供給停止。25点中1点で雲水＋氷晶が0.01超、最大0.109、ただし横移動が大きい。履歴側蒸気へ切り替える案は初期蒸気が約20%増えたため不採用。統合版を最初から動かし312更新で生まれた9点を供給停止後180更新追跡。最高格子高41.54、雲水＋氷晶最大1.91e-5、自律的な雲の発達は未確認。Logroño実写の複数時点より側面が柱状で、雲頂に小さな丸い起伏が少ない。動画は供給継続、放電148/236/316/444。RTX 4070 Ti、100更新予熱後350更新の交互同期中央値8.66→10.51 ms、転送込み描画70回2.08→2.35 ms。探索・符号化・監査なし。

## 保存型の熱・水分移流

    python docs/3d-research/electrified_cloud.py --cs .23 --sublimation --pressure n4 --convection --composite --frames 450 --conservative --edge .95 --out preview/fv.mp4
    python docs/3d-research/check_fv.py
    python docs/3d-research/check_unified.py --budget --out preview/fv-before.csv
    python docs/3d-research/check_unified.py --budget --fv --out preview/fv-budget.csv
    python docs/3d-research/check_unified.py --native --fv --out preview/fv-front.csv
    python docs/3d-research/check_unified.py --native --fv --earliest 300 --out preview/fv-second.csv
    python docs/3d-research/check_unified.py --native --switch --out preview/fv-switch.csv
    python docs/3d-research/check_unified.py --fv --out preview/fv-time.csv

--conservative は --unified を含む。[有限体積法とリミター](https://www.clawpack.org/master/)に基づく実装。親格子で温位偏差（基準300 K）、温度偏差、水蒸気、雲粒4区分を同一の面速度で移流。閉じた外面、minmod勾配、各セルの全流出Courant数 C が0.9以下になるよう時間分割。面値には勾配の半分に (1−C) を掛ける。AMRの細部、速度、冷却履歴の補間は残る。運動量や全エネルギーの完全保存は対象外。

静止、一様鉛直流、符号混在の速度場で移流単独を検査。単精度で温位偏差の合計5000 Kに対し−0.0161 K。300 Kに戻す丸めもあるため、温位は水分と別の絶対誤差で判定。全領域の監査は等質量セルと仮定。前節の境界損失で液水にも蒸発潜熱を掛けていたため修正し、旧版も再計測。給湿、加熱、境界減衰、温度緩和、温位偏差輸送時の気圧による温度変化を差し引く。旧版では出発点の上下2層から、新版では鉛直面流束から後者を計算。450更新で1セル平均の累積差は水分−9.54e−4→−1.27e−9 kg/kg、熱−2191→+0.096 J/kg。CSVの水はearly_water+late_water、熱はheat_residual+late_heatを合計し1720320で割る。実大気の総量ではない。

RTX 4070 Ti、seed 41、n4、連成AMR。100更新後350更新の交互同期中央値15.08→18.41 ms、720p描画転送70回3.14→3.24 ms。放電探索・監査・符号化を除く。動画では供給継続、発光148/160/200/272/308/444。448更新の液水は26.2%増。[Logroño実写](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm)と定性比較し、丸い雲頂が重なる一方、左側は計算領域の縁に沿った直線が見える。

別実験で264、300更新の冷気縁から各6、7点、従来条件の312更新から9点を追跡。加熱と地表給湿を止めて180更新後までの最高格子高は14.17、14.28、38.51。雲水＋氷晶は全て0.01未満。最初の領域は外周減衰に近い。自律的な塔の発達は未確認。

## 風上からの湿潤流入と領域サイズ

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 450 --cold-pool --conservative --padding 40 --inflow-rh .88 --edge .95 --out preview/wide.mp4
    python docs/3d-research/check_inflow.py --padding 16 --out preview/open-controls.csv
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --budget --out preview/wide-budget.csv
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --native --out preview/wide-front.csv
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --out preview/wide-time.csv
    python docs/3d-research/check_fv.py

padding は水平各端に追加するセル数（4の倍数）。中央の初期ノイズ・熱源の幅を保ち、追加部ではノイズを鏡映する。鉛直112層は共通。風上・風下の法線風速を各高度で同じ値に固定し、外側6セルで背景風へ緩和する。[流入値指定、流出時ゼロ勾配](https://doc.openfoam.com/2312/tools/processing/boundary-conditions/rtm/derived/inletOutlet/inletOutlet/)を水蒸気と温位偏差などに適用。雨・氷・雲水は流出のみ。地表の流入相対湿度を指定し、環境との差を高さ1.5 kmで1/eにする。これは実験用の仮定。風向は正のx方向に限定。横の二面と上端の緩衝層は残り、圧力波を完全に通す境界ではない。

[Torriらの冷気外出流による対流開始の研究](https://arxiv.org/abs/1511.02815)を参考に、冷気縁の上昇と湿気の効果を分けて検査。seed 41、192×112×128で12更新ごとに検出。閉鎖時の初回は276、環境湿度で開放すると168、流入地表RHを78%から88%に上げても168。開放2条件の検出時刻4回は全て一致。444更新の雲水＋氷晶の全格子和は42585→42728（+0.33%）。同じ湿潤流入で雨の蒸発冷却だけを止めた感度試験では検出0回。判定には低温の条件も含むため、全ての上昇流が消えたという意味ではない。開放時にはx端の減衰も外れるため、早期化を給湿だけには帰属できない。

別試験で168更新後に地表の熱源・給湿を切り、流入を環境湿度に戻した。背景風と既存の雲は残る。高度10セルから16点の軌跡を180更新追い、領域を出た時点で打ち切る。最高到達高度の中央値17.16セル、最大33.19セル。鉛直120 m換算で2.06 kmと3.98 km。5点が途中流出。最大高度の点はその時点で負浮力かつ雲水＋氷晶がほぼゼロ。前線近傍の上昇検出だけでは深い対流の自立は示せない。

収支では各移流の直前に風上と風下の状態を読み、流入蒸気、流出蒸気＋雲水、氷、雨を計上。流入出熱には顕熱と蒸気潜熱を含め、氷の融解熱を別に補正する。水分と熱の残差は前節と同じ列を各領域のセル数で規格化。192×112×128の450更新では−1.60e−9 kg/kg、+0.0686 J/kg。RTX 4070 Ti、n4と連成AMR、前節同様の交互測定で元の格子から25.64→38.09 ms/更新、720p描画転送4.50→5.17 ms。別実行間でGPU負荷は変動する。

動画用に240×112×176へ広げた場合、同じ450更新で流入水蒸気4753.69、流出蒸気＋雲水4916.20、氷341.67、雨9.82（混合比の格子和）。地表等の正味供給9037.06、緩衝層損失5972.73。水分残差−1.41e−9 kg/kg、熱残差+0.0747 J/kg。元サイズとの交互測定は13.55→36.94 ms/更新、描画2.65→4.55 ms。セル数2.75倍。n4を両方に使用し、ニューラル単独の効果は未測定。

    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --native --duration 360 --out preview/wide-long.csv
    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 732 --cut-at 372 --cold-pool --conservative --padding 40 --inflow-rh .88 --edge .95 --out preview/cut.mp4
    python docs/3d-research/track_overlay.py preview/wide-long.csv preview/track.ass --padding 40 --frames 732
    cd preview
    ffmpeg -i cut.silent.mp4 -i cut.wav -vf "tmix=frames=4:enable='gte(n,540)',ass=track.ass" -c:v libx264 -crf 15 -c:a aac -b:a 192k -movflags +faststart ascent.mp4

この領域で最初に検出した372更新で地表供給を切り、入口の湿度を環境に戻す。追跡点は速度を補間して移動し、その位置での浮力を黄（正）と青（ゼロ以下）で表示。雲に隠れている点も投影する。最高高度表示はその時刻に領域内にいる点の最大。初期高度1.2 km、14点の個別最高高度の中央値4.35 km、最大5.62 km（556更新）。552更新で正浮力2/14、642更新で0/7、732更新で1/3。11点が流出し、最高点は横の緩衝層に近い。既存の雲との混合や圧力による持ち上げもあり、独立した積乱雲の持続を断定できない。末尾7秒は音響用に雲を固定してカメラだけ回転。映像時間は物理時間と異なる。

[Logroño実写](https://commons.wikimedia.org/wiki/File:Timelapse_CUMULONIMBUS_sobre_Logro%C3%B1o._Convecci%C3%B3n_07-05-2018.webm)の0、274、549、823フレームを参照。低い雲列から塔が突出し上部が横へ流れる。計算でも上部の広がりは見えるが、側面に長い滑らかな筋が残り、実写ほど小さな膨らみが独立していない。映像の形の定性比較であり、現地の温湿度や成長速度との照合はしていない。比較版は両映像とも1120×630を左80・上12から切り出している。追跡版は端の点が見えるように全画幅を使用。

追跡版左下は画面外を含む軌跡。横軸は供給停止後0〜360更新。雲水＋氷晶の格子和は372更新の70767から732更新の23448まで減少。流出の寄与もある。後半に同じ地表付近で放電判定が4更新ごとに繰り返される問題が残る。動画では18秒以降に4フレーム平均を適用して明滅を抑えた。雷鳴と放電イベント自体はそのまま。

## 冷気縁を追う移動窓と降水電流

    python docs/3d-research/check_window.py
    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 732 --follow --ground-charge --cold-pool --conservative --padding 40 --inflow-rh .88 --edge .95 --out preview/moving.mp4
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --budget --follow --steps 732 --out preview/moving-budget.csv
    python docs/3d-research/check_window.py --out preview/fixed-charge.csv
    python docs/3d-research/check_window.py --follow --out preview/follow-charge.csv
    python docs/3d-research/track_overlay.py preview/moving.front.csv preview/moving.ass --window preview/moving.window.csv --padding 40 --frames 732
    cd preview
    ffmpeg -i moving.silent.mp4 -i moving.wav -vf "ass=moving.ass" -c:v libx264 -crf 15 -c:a aac -b:a 192k -movflags +faststart follow.mp4

[WRFの移動ネスト](https://www.sce.com/sites/default/files/AEM/Supporting%20Documents/2023-2025/WRF%20User%20Guide.pdf)を参考に、単一の計算窓を整数セル単位で動かす。外部に親の気象モデルは置かず、追加帯を環境の鉛直分布と背景風で初期化する。CloudWindow は水平凝結物重心だけでも使える。実験では最初に検出した冷気縁の上昇域を追う。地表の固定熱源と給湿を停止し、風上からは環境湿度で流入を続ける。追跡位置の中央値とその近傍の雲水＋氷晶の重心を65対35で混ぜ、8更新ごとに各軸最大4セル移動。係数は追従制御の仮定。入れ替え時はAMRの親参照表を動かし、子状態の並べ替えを省く。移動中の地表履歴を窓の外で保存する機能はない。戻った場合は環境値から再開する。

窓の座標と世界座標を別々に記録。雷鳴源は放電時の世界座標で固定し、表示カメラだけを平滑追従させる。表示の点は奥行きにかかわらず重ねる。動画の末尾7秒は雷鳴の余韻用のカメラ移動。実時間換算の映像ではない。

[RELAMPAGOでの降水粒子の電荷測定](https://doi.org/10.1029/2022EA002407)を参考に、融解した割合の電荷を正負別に雨へ移し、雨と同じ分割流束で運ぶ。地表の吸収量を積算して大気の電場計算から除く。放電時は氷・雨の双方から正負同量を減らす。電荷はモデル単位。蒸発で水が尽きても残留電荷は降雨速度で運ぶ近似で、イオン輸送や地表コロナ電流は扱わない。静穏な暖かい底面の試験で初期 +0.04 と −0.08 のうち5更新で +0.039916 と −0.079831 が着地。残留分との和を絶対誤差1e−6以内で確認。

seed 41、n4と連成AMR、240×112×176。372更新の冷気縁から14点を追跡。移動は32回、世界座標で最終的にx方向+120、z方向−40セル。全点が360更新後まで残った。最大高度3.25 kmは512更新で、そのときの最高点は負浮力で雲水＋氷晶はほぼゼロ。窓内の雲水＋氷晶の和は70767から38001に減少し、これは領域交換も含む。独立した深い対流の持続は確認できない。実写は前節と同じLogroñoの4時点を参照。風下への広がりは見えるが、実写のような孤立した塔の再成長は弱く、水平に長い層が残る。

732更新の収支は等乾燥質量セルを仮定。窓の移動ごとに、取り込む環境の水・熱と外れる帯の全相の水・熱を集計し、別途全体の差分で検算。二軸移動時は中間の角を一度取り込んですぐ出すため、正味を使う。移動に伴う水分の格子和の変化は+9538.09、熱は+2.04e10。これを境界流束や物理過程と分けて補正した累積残差は1セル平均で水分−1.61e−7 kg/kg、熱+0.202 J/kg。水分の総残差−0.7622のうち−0.7613が飽和調整後の過程（移動を含む）にある。移動更新だけの残差は−0.0668。上端での氷の減衰は未分離であり、丸め誤差だけとは説明できない。地表への電荷移動は窓の外へ出た地表分を含む。大気全体の電荷の開放境界収支は未計測。

固定窓で電荷だけを変更した場合、旧試験の追跡3919行は全列一致（最高5.62 km、最終3点）。新電荷モデルでは固定・移動とも放電15回、最後は512更新。旧版で後半に反復した地表付近の放電は解消した。移動窓の地表積算は正+302.49、負−1195.60（モデル単位）。移動窓では周囲の環境値の補充と減衰層までの距離が変わる。固定窓での大きな上昇が物理的かどうかは、さらに広い固定領域との比較が必要。

RTX 4070 Tiで順次実行。373〜732更新の物理＋追跡の同期中央値は固定129.22、移動148.46 ms。描画、放電探索、収支監査は除外。移動前の同条件101〜372更新で物理中央値が107.48と125.78 msに変動しており、差の全てを移動コストとは見なせない。移動版の追跡部分の中央値は通常6.69 ms、窓を動かす更新42.32 ms。追跡部分の平均は固定6.40、移動10.03 ms。両方でn4を使用。

## 密度成層と巻き込みの感度

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 732 --anelastic --follow --ground-charge --cold-pool --conservative --padding 40 --inflow-rh .88 --edge .95 --out preview/strata.mp4
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --budget --anelastic --follow --steps 732 --out preview/strata-budget.csv
    python docs/3d-research/check_mass_flux.py preview/mass-time.csv
    python docs/3d-research/check_stratification.py preview/sgs1.csv preview/strata.window.csv --factor 1
    python docs/3d-research/check_stratification.py preview/sgs0.csv preview/strata.window.csv --factor 0
    python docs/3d-research/check_stratification.py preview/sgs2.csv preview/strata.window.csv --factor 2
    python docs/3d-research/track_overlay.py preview/strata.front.csv preview/strata.ass --window preview/strata.window.csv --padding 40 --frames 732
    cd preview
    ffmpeg -i strata.silent.mp4 -i strata.wav -vf "ass=strata.ass" -c:v libx264 -crf 15 -c:a aac -b:a 192k -movflags +faststart anelastic.mp4

[非弾性近似の連続式](https://mesolab.org/1.3_ASME433%20%28Atmos%20Dyn%20I%29/6.%282.5%29%20Derivation%2C%20Scale%20Analysis%20and%20Approximation%20of%20Continuity%20Equation.pdf)から、静水圧プロファイルの乾燥空気密度 p/(Rd T (1+rv/0.622)) を地表値で規格化し、質量流束 M=ρ₀u に対して D G φ=D M、M′=M−Gφ を解く。鉛直面は隣接密度の算術平均。親のn4予測と反復補正、連成AMRも質量流束で計算。子内部は親密度、親の上面では共通面密度。圧力は力積の近似。既存の浮力ブレンド、格子速度、境界減衰を含み、気象予報用の完全な方程式系ではない。

有限体積輸送、混合、雨・氷と電荷、AMR流束差、窓の交換に密度を反映した。分割輸送と混合では隣接密度の小さい方で交換量を制限。温位の差を共通面のエクスナー関数で換算し、両側に等量の顕熱を加減する。地表の流出水は重み1。732更新の乾燥質量重み総和2667730.55で規格化し、水分残差−2.28e−9 kg/kg、熱+0.195 J/kg。上端氷損失は格子和0.5583。これを除外した水分残差は−2.12e−7 kg/kg。前節とは収支の重みと集計対象が異なる。

[巻き込みと雲の希釈の研究](https://acp.copernicus.org/articles/21/14039/2021/acp-21-14039-2021.html)を参考に、解像できる流れを残して格子未満の混合だけを変える。seed 41、240×112×176、300更新の冷気縁で地表供給を止めて流入を環境湿度へ戻し、同じ13点を追跡。係数はCs²を倍率変更し、拡散率の上限0.16は共通。対照は標準の移動窓履歴を再生。全条件で732更新まで全点が残った。

| 混合倍率 | 各点の最高高度の中央値 km | 最終平均高度 km | 最終雲水＋氷晶の密度重み付き格子和 |
|---|---:|---:|---:|
| 0 | 4.30 | 2.62 | 25534 |
| 1 | 4.33 | 2.85 | 24883 |
| 2 | 4.18 | 2.10 | 24345 |

4更新おきに更新前の各点の位置で過程別に補間。384〜440更新の混合による1更新あたりの平均水蒸気変化は順に0、−2.2、−3.8 mg/kg、温位変化は0、−0.00192、−0.00281 K。平均浮力は−0.00549、−0.00629、−0.00702 m/s²。標準でこの期間は平均して正味凝結。444〜520更新で平均が蒸発側に変わり、平均鉛直速度は全条件で負。混合は希釈に寄与するが、単独の原因と断定できない。凝結物の重みと圧力変化、解像された巻き込みは残る。測定は異なる軌跡の集団比較であり、巻き込み率の直接観測ではない。

標準では514更新で最高4.79 km。仮温位由来の浮力−0.052 m/s²。全域の雲水＋氷晶の単純和は300更新77182から732更新41739へ減った。移動窓に含まれる領域が変わるので水量収支とは区別する。前節と同じLogroño実写の4フレームと比較。上部が横に広がるが、孤立した塔が再成長する様子は弱い。旧版と検出時刻・追跡する気塊が異なり、最高高度の差を密度だけに帰属できない。

RTX 4070 Ti、192×112×128、連成AMR、n4、物理のみ交互測定。81〜240更新の中央値は一定密度20.73 ms、成層23.78 ms（+14.7%）。成層側は温位混合も含む。本編サイズの標準試験では301更新以降の診断なし更新の物理中央値44.79 ms。単独検査で鉛直流による水分パルスの重み付き和540.52691→540.52693、単純和1000→1088.29。矩形速度パルスの質量発散L2ノルムは親格子のn4圧力補正で7.91→2.40。有限反復の残差がある。

## 気塊の鉛直運動量収支

    python docs/3d-research/electrified_cloud.py --droplets --cs .23 --sublimation --pressure n4 --convection --composite --frames 732 --anelastic --follow --momentum --ground-charge --cold-pool --conservative --padding 40 --inflow-rh .88 --edge .95 --out preview/momentum.mp4
    python docs/3d-research/check_unified.py --fv --padding 40 --inflow-rh .88 --budget --anelastic --follow --momentum --steps 732 --out preview/momentum-budget.csv
    python docs/3d-research/check_momentum.py preview/matched.csv --steps 480 --schedule preview/momentum.window.csv
    python docs/3d-research/check_momentum.py preview/no-load.csv --steps 480 --case no-load --schedule preview/momentum.window.csv
    python docs/3d-research/check_momentum.py preview/no-sgs.csv --steps 480 --case no-sgs --schedule preview/momentum.window.csv
    python docs/3d-research/check_momentum.py preview/no-damping.csv --steps 480 --case no-damping --schedule preview/momentum.window.csv
    python docs/3d-research/track_overlay.py preview/momentum.front.csv preview/forces.ass --window preview/momentum.window.csv --padding 40 --frames 732
    cd preview
    ffmpeg -i momentum.silent.mp4 -i momentum.wav -vf "ass=forces.ass" -c:v libx264 -crf 15 -c:a aac -b:a 192k -movflags +faststart forces.mp4

[上昇流の運動方程式](https://doi.org/10.1029/2008GL036692)と[LESの渦粘性](https://doi.org/10.1007/s10546-025-00919-8)を参考に、単位質量あたりの鉛直運動量を格子速度で集計。既存の浮力ブレンドと雲水・氷晶・霰の荷重に加え、--momentum で雨の荷重と鉛直速度の乱流拡散を有効にする。--follow との併用では冷気縁で地表供給を切った時点から有効。雲水と同じ係数0.026を雨にも使用。格子未満の拡散はひずみから得たスカラー拡散率に0.7を掛け、隣り合う鉛直速度の差に比例する運動量を小さい側の面密度で交換する。全応力テンソルは解かない。速度に0.984を掛ける既存の減衰は独立に記録。

momentum-budget.forces.csv は更新前座標で移流、浮力、雲水、氷・霰、雨、一律減衰、拡散、境界、親格子の圧力差、AMRによる補正を積算し、更新後の速度場で位置移動分を加える。外へ出た点は除外。圧力項は内点で −Δφ/ρ面、固定境界ではその拘束を含む。浮力はコードが実際に速度へ加えた値で、別表の仮温位由来の浮力とは異なる。732更新で5604点時刻の最大閉合誤差4.59e−8。乾燥質量加重の累積残差は水分−2.23e−9 kg/kg、熱+0.192 J/kg。

seed 41の13点について381〜449更新の累積寄与を平均すると、一律減衰−0.0888、荷重計−0.0785、移流と追跡位置−0.0348、圧力+0.0518、AMR−0.0051、浮力+0.0024、乱流拡散+0.00007。平均速度は+0.1523から−0.0006へ。同じ初期条件と窓経路で荷重なしは480更新まで正、乱流拡散なしは449、一律減衰なしは430更新で初めて負。減衰を外すと軌道と圧力場も変わる。今回の失速に荷重が寄与したという感度試験で、自然界での普遍的な順位は示さない。

本編は732更新までに1点が流出し、最高4.92 km。窓内雲水＋氷晶の単純和は約77182から31613まで減少した。Logroñoの実写の4時点に比べ、横に広がる上部が目立ち、独立した塔の再成長は弱い。自律的に成長し続ける深い対流は未確認。動画と収支の軌跡は一致。下記切替追加後の再コンパイルでは丸め差により軌跡がわずかに変わるため、対照同士は同一ビルドで比較する。

## 雨と雷の局所モデルの切替

    python docs/3d-research/weather_surrogate.py
    python docs/3d-research/check_weather_modes.py preview/weather-modes.csv

上記の雲動画コマンドへ --rain-mode neural と --lightning-mode neural を独立に追加できる。既定は両方 full。実行中は Storm.set_weather_modes(rain="full",lightning="neural") などで両方を設定。雨は統合熱力学モデルの雨滴蒸発・給湿用飽和蒸気圧、雷は氷晶と霰の衝突帯電の温度応答のみ。雨の輸送、電場、放電経路、雷鳴は物理計算のまま。森のWebGLシーンとは別。圧力予測は --pressure n4 で維持し、--pressure j20 で従来反復に戻せる。

−80〜48 ℃の4097点で固定ReLU基底128個の出力層を最小二乗学習。推論は区間ごとの傾きと切片に変換し、範囲外では解析式へ戻す。混相柱の単段比較で蒸発量・帯電量の相対L2誤差は0.014%、0.062%。RTX 4070 Tiの同期中央値は雨0.687→0.685 ms、帯電1.031→1.040 ms。192×112×128の同じ発達過程で設定を往復し、最初の80更新を除く40回ずつの中央値は従来48.28 ms、運動量追加48.72 ms、両局所モデルをニューラル化して運動量追加47.67 ms。高速化の確証はない。描画、追跡収支、電場探索は除外。長時間の軌道一致は未検証。
