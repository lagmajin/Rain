# シーン形状の入力と診断表示

`rain3d-proto.html` を開く前に、`window.rainSceneMeshes` に建物などのメッシュ配列を設定する。各要素は `{positions: [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...], translation: [x,y,z]}`。`positions` はインデックス展開済みの三角形で、座標はワールドのメートル単位、Y 軸が上。平行移動は省略可能。メッシュは自動で撮影画像に合わせられないので、変換やスケールは入力側で合わせる。

表示用に `colors: [r0,g0,b0, r1,g1,b1, ...]` を加えると、各頂点の 0〜1 の sRGB 色を補間する。未指定時は灰色。`uvs` と画像データ URL の `texture` を指定すると色テクスチャを使える。`normalTexture` と `armTexture` はそれぞれ接空間法線、アンビエントオクルージョン・粗さ・金属度を与える。`textureWrap: "repeat"` は繰り返し表示。画面微分から接線を近似し、粗さと金属度を簡易照明に反映するため、元の PBR レンダラーや透明な窓の再現ではない。法線マップはシルエットや衝突形状を変えない。

`?mode=storm&mesh=voxel&occupancy=texture&showmesh=1` では、表面と閉じた内部を 32×16×32 の風格子に変換する。格子範囲は X = −10〜10 m、Y = 0〜12 m、Z = 1〜29 m。範囲外は切り捨てられる。穴のあるメッシュの内部は閉じた立体として保証されない。雨粒の衝突と風の境界はこの粗い格子による近似であり、表示される三角形と完全には一致しない。`mesh=solid` は閉じたメッシュについてセル中心の内外判定を使う。`mesh` を省略すると各メッシュの外接箱を使う。

`showmesh=1` は入力メッシュを簡易材質で表示し、描画上も背後の雨と飛沫を遮蔽する。反射パスにも同じ形状を描く。これは診断用で、元の写真の材質・ライティングの再現ではない。省略時は従来の背景の見た目を維持する。遮蔽計算だけを目的に、既存の `window.rainSceneGeometry` に軸平行箱の `min` / `max` を渡す方法も使える。

`dropVariety=0〜1` は粒ごとの見かけの幅、長さ、輝度のばらつき、`micro=0〜2` はメッシュ手前の未解像の雨による減衰と散乱の強さを調整する。`subgrid=0〜1` は風格子より小さい連続的な空気の揺れで、粒子は空気抵抗を通じて反応する。いずれも既定は1。微細な雨の密度は風で運ばれる雨密度場を利用し、格子外は滑らかな近似に戻す。8区間の透過・散乱は映像向けの近似で、厳密な光散乱や観測値に合わせた雨量ではない。`capture_mesh_scene.py` では `--drop-variety`、`--micro`、`--subgrid` で指定できる。

「遠景の雨」スライダー、URL の `farRain=0〜2`、または `--far-rain` は背景の遠景雨の見え方を調整する。既定は1.25。雨粒や風の物理計算、建物メッシュ手前の散乱は変更しない。

「雨・路面の汚れ」スライダー、URL の `grime=0〜1`、動画書き出しの `--grime` は、雨とレンズ上の水滴の色、および実際の雨粒の着地点に蓄積した汚れによる路面色・反射を調整する。既定は0でレンズのオン・オフとは独立。汚れの捕集は、一様な大気濃度を最大100 µg/m³、捕集効率0.2と仮定し、雨粒の断面積と対地移動距離から計算する。どちらも映像向けの仮定で、実際のスモッグの粒径・風に対する相対速度・濃度分布を観測した値ではない。スライダーは濃度が全履歴で一定だった場合の倍率として、過去の堆積にも即時反映する。

`rainPollutionUg()` は取り込み累計、空中の雨粒と飛沫、路面、建物・上方への再循環等、収支差を返す。飛沫が生じると親雨粒の汚れを水量比で分配し、風に流された飛沫が着水した場所に戻す。路面の水量と汚れは同じ125 mm格子に蓄え、入力メッシュから抽出した高さと累積水量から計算した水深の和を比較し、周囲の低い水位へ同じ割合で移す。メッシュが欠損した隣接セル間では地形の段差を仮定しない。格子端は閉境界で、流量と水深の関係は安定性を考慮した近似。初期の水たまりの深さはこの水量に含まれず、流速の慣性・排水・浸透・地面からの再飛散も未対応。汚れの地表表示は非物理的な可視化で、初期の雨は2秒間予備計算される。大気は無限供給源、雨粒数も降雨量計で校正されていないため、単位が µg でも実際の地域の汚染負荷とは比較できない。

飛沫は各雨粒の着水につき最大4粒の独立した3D粒子を追跡し、大きさ・発生確率・方向・速度をばらつかせる。発生する総水量は親粒の一定割合以内に制限し、空気抵抗と風を受けて再着水した位置に二次波紋を作る。粒数や速度の係数は映像用の近似で、実写から校正した分布ではない。

路面の実写比較には [Rain falling on road - gnangarra.webm](https://commons.wikimedia.org/wiki/File:Rain_falling_on_road_-_gnangarra.webm)（Gnangarra、CC BY 2.5 AU）を使用し、映像を縮小してCGの路面部分と並べた。実写は昼間の路面、CGは夜の街路で、画角・降雨量・露光が異なる。汚染濃度や沈着量の観測値はないため、汚れの量を実写で検証したものではない。

画面右上の「レンズ効果」で被写界深度・色収差・ブルーム・ゴースト・回折・レンズ表面の水をまとめて切り替える。水滴とくもりは個別に調整できる。URL では `lens=0`、`lensDrops=0〜1`、`lensFog=0〜1`、`lensDiffraction=0〜1`、動画書き出しでは `--lens off`、`--lens-drops`、`--lens-fog`、`--lens-diffraction` を使う。くもりの量は雨プリセットと突風から推定した水煙に対して、増加と乾燥で異なる時定数を持ち、水跡で部分的に拭われる。これは雨密度や湿度の実測、気温による凝結の計算ではなく、水量収支にも入らない。

動く水滴は画面上の楕円体の表面と厚さを使い、空気から水、平面の水からガラスへの屈折を近似する。背景は画面画像の標本なので遮蔽やレンズの実形状を通る光線追跡ではない。ぼけは5点の絞り標本を使い、固定した前玉距離の仮定とカメラの focus・aperture に連動する。小さな静止水滴の輪郭ぼけは別の簡易近似。いずれも校正したレンズの被写界深度ではなく、色分散や多重内部反射も含まない。

レンズ水滴は60 Hzの画面空間モデル。小さい粒は付着し、大きい粒は重力方向と画面に投影した風の影響で動く。位置による付着のむらと粒ごとに異なるゆっくりした変形で、動きと輪郭にばらつきを付ける。接触した粒は半径の3乗を量の代理として合算し、速度もその重みで合成する。粒の移動距離に応じて代理量の一部を水跡へ移し、水滴が既存の水跡を通過すると近傍の膜の一部を粒に戻す。直前に自分が残した水跡はすぐには回収しない。回収量の分だけ膜が減り、水滴の速度も静止膜の取り込みに合わせて変える。膜の量に応じて低解像度テクスチャを描く。膜は指数的に減衰し、最大14秒で残量を除去する。生成量は粒・描画待ち・膜・画面外・蒸発・寿命切れ・上限による破棄の和で確認できる。回収量は累積の移動量であり収支に加算しない。水跡は曇りを部分的に拭う。固定 seed、固定刻み、後方シーク時の再計算で同じ時刻を再現する。画面上の半径や付着・回収・蒸発係数は見た目のための仮定で、実レンズの水量、膜厚、物性を校正した物理モデルではない。

実写の動きの参考として、slavikfi (Vjatseslav Robtsenkov) の [Raindrops against the window in the night city, Las Palmas](https://commons.wikimedia.org/wiki/File:Raindrops_against_the_window_in_the_night_city,_Las_Palmas.webm)（CC0、18秒）を使用した。5〜9秒には付着した小粒と、形を変えながら下に流れる大きな水の筋が見える。実写は窓ガラスでレンズではなく、風速、表面の傾き、露光、撮影倍率は不明。並列動画は視覚的な比較であり、速度や物理精度の定量検証ではない。

回折には [LightRaysLensFlareSim の daylight.py](https://github.com/lagmajin/LightRaysLensFlareSim/blob/8b2d0de28b93ca900d2cab032564953dc4460483/daylight.py) の7枚絞り・F9・33波長の点像を事前計算して使う。現在のシーン画像から光源中心を標本化して明るさを推定し、元の光源と二重になる中心部を除いて控えめに加える。この合成は、実レンズの校正済み光線追跡でも厳密な光量保存でもない。`bake_lens_psf.py` に参照元 `daylight.py` とこのプロジェクト内の出力先を渡すと `rain-lens-psf.js` を再生成できる。参照した ArtifactStudio の Lens Surface / SurfaceFX は画面固定の要素を seed と時刻から評価する構成で、参照元には変更を加えていない。

路面は別途 `window.rainGroundGeometry = {positions: [...]}` で高さ場として渡す。−8〜8 m × 1〜13 m の領域を標本化し、流出可能な縁までの凹みから水深分布を作る。これは地形の凹みに基づく水たまりの近似であり、降雨量・排水・浸透から水量を推定するものではない。路面の交点と描画は現状 Y = 0 の平面なので、急勾配の地形は正しく表現できない。

`autoground=1` を付けると、入力メッシュのうち高さ 0±0.3 m 内にあり、法線の鉛直成分の絶対値が 0.7 以上の三角形を路面候補として自動分離する。候補は風の建物障害物から除く。地面の上下や法線の向きが逆でも判定できるが、段差・地下・低い屋根などは誤分類され得る。推定路面に欠損がある場所は既存の手続き的な水たまりで補い、候補がなければ全面に適用する。この補完は推定形状や水量の観測値ではない。明示的な `rainGroundGeometry` は自動検出より優先され、欠損部は従来どおり乾いた領域として扱う。これは物体の意味を理解する分類ではないため、地面の高さ、抽出結果、表示される被覆率を確認する。

`capture_mesh_scene.py` は同じメッシュ JSON を診断表示とシミュレーションに渡して動画にする。自動路面分類を既定で有効にし、検出三角形数を表示する。`--no-auto-ground` で無効化、`--ground ground.json` で路面を明示指定できる。Playwright、Chromium、ffmpeg が必要。例：

CC0 の [Modular Factory Facade](https://polyhaven.com/a/modular_factory_facade)（James Ray Cock）と [Asphalt 01](https://polyhaven.com/a/asphalt_01)（Charlotte Baglioni、Dario Barresi）は `prepare_cc0_facade.py` で組み合わせられる。`--boundary` の3個の軸平行箱は回転した建物を粗く近似して風と雨の境界に使用し、表示メッシュと厳密には一致しない。`--road-material` で舗装の色・法線・高さを既存の路面描画に渡す。高さ画像は見た目の法線だけに使い、水深・流路・衝突面を変更しない。

[Grab3D Row Houses](https://grab3d.com/models/buildings/row-houses/) も CC0 の軽量モデルとして試せる。`prepare_cc0_row_houses.py` は GLB の形状・材質を取り込み、3 個の軸平行箱で建物の風と雨の境界を近似する。屋根・出窓・植栽などの細部は表示されるが、その形状は境界には反映されない。素材は様式化されており、実写の街並みではない。

[Poly Haven Modular Urban Apartments Facade](https://polyhaven.com/a/modular_urban_apartments_facade) は `prepare_cc0_urban.py` で窓付き壁、張り出したひさし、側壁と屋根へ組み立てられる。前後に段差を付けた3区画の表示形状に対し、風と雨の境界は3個の粗い箱で近似する。実写の街並みをスキャンしたモデルではない。材質の照明や窓は簡易描画。

```powershell
python docs/3d-research/prepare_cc0_row_houses.py preview/cc0-row-houses/row-houses.glb preview/cc0-row-houses.json --boundary preview/cc0-row-houses-boundary.json
python docs/3d-research/capture_mesh_scene.py preview/cc0-row-houses.json preview/cc0-row-houses-storm.mp4 --boundary preview/cc0-row-houses-boundary.json --road-material preview/cc0-asphalt99.json --seconds 12 --fps 30
```

```powershell
python docs/3d-research/prepare_cc0_facade.py preview/cc0-facade/modular_factory_facade_1k.gltf preview/cc0-factory99.json --boundary preview/cc0-factory99-boundary.json --road-dir preview/cc0-asphalt --road-output preview/cc0-asphalt99.json
python docs/3d-research/capture_mesh_scene.py preview/cc0-factory99.json preview/cc0-storm99.mp4 --boundary preview/cc0-factory99-boundary.json --road-material preview/cc0-asphalt99.json --seconds 12 --fps 30
```

```powershell
python docs/3d-research/mesh_to_rain_scene.py scene.ply scene.json --scale 1 --translate 0 0 0
python docs/3d-research/capture_mesh_scene.py scene.json preview/scene.mp4 --ground ground.json --seconds 9 --fps 30
```

変換には trimesh、NumPy、Pillow が必要。テクスチャがあれば各頂点で一度だけ色を標本化するため、細かな模様や UV 継ぎ目を十分に再現できない。`--faces` に NumPy の面番号配列を渡せば、選択された面だけを変換できる。メッシュの軸方向、縮尺、位置は利用者が事前に確認する。

撮影画角・スケール・場所・天候・露光を合わせた実写との比較は別工程。異なる街並みの動画を使う場合、時間変化などの限定的な指標を比較できても、同じ場面の再現精度や物理的正しさを証明することはできない。

9 秒以上の診断動画なら `python docs/3d-research/compare_scene.py preview/scene.mp4` で、公開されている香港の夜間映像と路面映像 2 本の選択領域を比較できる。雨幕は 100 ms 差分の上下方向相関、路面は高周波成分の 40 ms 差分などを集計する。撮影条件と領域は一致していないため、数値差の原因を雨の物理だけに帰属することはできない。動画と出力 JSON の対象区間も確認する。

試験に用いた万世橋交番の三角形と頂点色は [FUNES Open 3D Architecture Dataset](https://huggingface.co/datasets/FUNESWORLD/open-3d-architecture-dataset) の撮影データの一部から抽出したもの。用途には同データセットのライセンスが適用され、商用利用には別途許可が必要。抽出したメッシュは欠損があり、縮尺・配置も仮設定のため、物理量や実写との形状一致を保証しない。
## 屋外音響

再生時は「雨と風の音」を有効にし、「屋外の反響」で一次反射だけを切り替える。動画は capture_mesh_scene.py の --sound で反射あり、--sound --no-reflections で反射なし。両方とも伝播遅延、距離減衰、遮蔽、空気吸収を適用する。

音声開始時の静的な形状を使う。window.rainAcousticBoxes に [{min:[-1,0,3],max:[1,4,3.2],material:"wood"}] のような箱を渡せる。省略時は rainSceneGeometry、次に各メッシュの外接箱と acousticMaterial を使う。松林では幹の箱も加わる。複数の建物を材質別にまとめたメッシュでは外接箱が広くなるため、個別の箱を推奨。window.rainGroundMaterial は soil、stone、water、wood、foliage のいずれか。false で地面反射なし。window.rainAudioSources は雨左・雨右・風左・風右の順の4点、各 [x,y,z] メートル。受音点はカメラ。

音速343 m/s、950 Hz付近で分けた2帯域の振幅係数を使用。地面は水平面の鏡像法、箱は共通の面の代表点を使った近似。係数は映像用の仮定。個々の粒までの経路、回折、多重反射、動く遮蔽物は未計算。

「多重反射・回折」は屋外の反響が有効なとき、二次反射と遮蔽物の縁を経由する音を追加する。--first-order で追加分をオフにできる。箱の面から別の箱または地面へ反射する経路を評価する。回折は箱を挟んで反対側に音源と受音点があるとき、縁を経由する余分な距離を波長で割って帯域別の減衰を近似する。追加経路は音源ごとに低域利得の大きい順に最大12本。3回以上の反射、位相の厳密な回折、動的な形状変更は未対応。

「3・4次反射と低音の波動計算」は上の2項目が有効なときに使用する。--legacy-acoustics で従来の二次反射と縁の迂回近似に戻せる。代表面間の経路を4回まで展開し、三次8本、四次4本を音源ごとに上限として採用。音声開始時に遮蔽された経路の水平断面で2次元波動方程式を差分計算する。格子間隔は最小16cm、時間刻みは格子間隔の0.65倍を音速で割った値。剛壁と外周の減衰層を使い、自由場に対する短いパルス応答のエネルギー比の平方根を低音の利得に使う。高域と到達時間は経路近似。上下の回折、長い残響、位相の再現は対象外。広い遮蔽物では計算範囲と観測時間によって回り込みが過小になる。風切り音は両モード共通。

「3D回折」は低域の相対利得を求めるパルス計算を3次元にする。--wave-2d で旧水平断面に戻せる。6近傍、最小格子間隔19cm、音速×刻み/格子間隔は0.55。接地した箱は底まで延ばし、地面の反射は従来の経路計算で別に扱う。低域の合計利得を縁の経路に配分するため、方向ごとの位相や到達時刻は波動解から直接復元していない。音声開始時に静的な場を計算する。広い場や多数の障害物では開始まで時間がかかる。

HDR背景と多重散乱を使うとき、上半球の余弦重み付き平均と、各雨格子上方4点の密度から天空光の減衰を近似する。?rainSky=0 で固定環境光へ戻る。全方向の光輸送や地表照明の再計算は含まない。

## 雨の幕と表面照明

`?mode=storm&bg=misty_pines&showmesh=1&occupancy=texture&lens=1&lensDrops=1&lensFog=.39` で森を表示。背景は [Poly Haven Misty Pines](https://polyhaven.com/a/misty_pines) の 4K HDRI（CC0）。録画時は空配列 [] を保存した JSON を capture_mesh_scene.py に渡し、--background misty_pines --seconds 20 --fps 30 --fov 86.77228 --aim-x 0 --aim-y .18707 --lens on --lens-drops 1 --lens-fog .39 --far-rain 1.5 --micro 1.15 --sound を指定する。

多重散乱の前に格子点から上半球へ16方向、各方向最大10点で雨の透過率を求める。HDR上半球の64×32標本を近い方向に割り当て、輝度と投影立体角で加重する。格子外は透明、固体は雨の消散に含めない。水平面の天空光の比率を樹木などにも共有する近似で、色や法線別の可視性、固体の影は解いていない。環境光の35%を残し、残りをこの比率で調整する。ボリュームと2次以上の散乱が必要。skyMode=vertical で鉛直列、surfaceLight=0 で表面への適用を解除できる。

レンズの描画は lens=0 で無効。近景の3D雨粒が前方の矩形ガラス（glassDistance、単位m、既定0.12）を前面から通過した時点で、その世代の落下を終了する。GPUで120 Hzの移動区間ごとに循環前に判定し、ガラスに当たれば路面には着水させず、上端から別の粒を補充する。既存の水跡を保つため描画オフでも衝突判定は継続。window.rainLensHits で時刻、粒子番号、交点を確認できる。風上の作例は --aim-x 5 --aim-y 3 。

水膜は60 Hz。着滴した水を入射速度と粒径に応じて中心と扇状の小滴に分配する。分裂率は演出用。画面半径を直径に比例させ、半径の3乗を球体積に換算する。表示上限の40滴を超える場合は水膜に入れる。rainWaterMM3() の rain は路面とガラスに届いた累積量。空中の未着水の一次雨粒や領域への総流入量は含まない。road は着水量から飛沫の離脱を引き再着水を加えた水量。glassInput はGPUで独立に積算する。glass は水滴、膜（水跡と未確定分）、更新待ち、画面外流出、蒸発、寿命切れ、破棄を個別に表示する。residual は rain から road、air（飛行中の飛沫）、wall、glass の全項目を引いた差。レンズ外への流出は領域外として扱う。

impactMist（0～3、既定1）は着水で生じる水煙の光学濃度。0で停止。3D流体が有効な場合、一次着水の粒径と速度を地面の発生源に集計し、地表から75cmまでの96×12×96格子に供給する。風と同じ30 Hzで三線形補間して移流し、前後の密度を描画時に補間する。雨幕と同じ3D風速に、地表付近での短い吹き上がりと沈降の近似を加える。水面反射と通常視点の両方で視線に沿って10点積分し、重なった場所も淡く抑える。個々の微滴の質量を解くモデルではなく、水量には加算しない。上端から出た霧は再流入しない。

check_mist.py は巻き戻しと、発生源を止めて速度場を固定したときの密度重心の移動を検査する。capture_mesh_scene.py は --mode rain、drizzle、storm（既定）を選択できる。

[LUMA の光学条件](https://github.com/lagmajin/LightRaysLensFlareSim/blob/main/docs/bokeh.md) を参考に、画角と sensorMM（センサー横幅、既定36 mm）、fstop（1.4）、focus（9 m）から符号付き錯乱円半径を計算する。絞りは blades（7枚）と画面位置による口径食を使う。aperture は半径の演出用倍率。最大9画素、24標本の画面空間近似で、遮蔽の裏側は復元しない。ガラス上の水滴には別途、従来の屈折とぼけの近似を使う。

## 突風で横切る小片

    python docs/3d-research/capture_mesh_scene.py preview/pines.json preview/gustbits.mp4 --background misty_pines --mode storm --sound --seconds 6 --fps 30 --debris 1.3

pines.json は空配列。URL の debris または録画の --debris は0〜2。森の既定は1、その他は0.65。0で停止。
debrisPreset または --debris-preset に forest / urban を指定できる。背景からの既定の選択を上書きする。debrisSeed または --debris-seed は飛来物だけのシード。種類を直接選ぶなら debrisKinds=leaf,film,receipt または --debris-kinds leaf film receipt を使う。

- 森には grass（切れた草）、leaf（葉）、twig（小枝）、bark（樹皮）、seed（種子）、fleck（細片）がある。
- 都市には paper（紙）、receipt（レシート）、film（薄いフィルム）、wrapper（包装材）、carton（厚紙）、can（空き缶）に加えて葉や細片が混じる。

wind-fragments.js の createFragmentDynamics は雨や WebGL から独立して動く。source で発生位置と初速、supply で各物体の位置の風速 air、地面の高さ bed、水深 depth、表層速度 current を供給する。単位は m と s。step(t,dt) で固定刻みの更新、sample(t) で現在の描画形状を取得する。巻き戻しには snapshot / restore を使う。node check_fragments.js で風だけのテストを実行できる。

シーンでは30 Hzの風の更新ごとに、各片の位置で3D格子を補間して読み戻す。飛行中は相対風と投影面積に応じた抗力、回転、重力を近似する。衝突は移動量に応じて細分し、揺れる幹の断面と建物の境界箱、地面を調べる。枝と葉群は下記のカプセル近似で扱う。森の地形は高さと水深、都市の手続き的な路面は平面と水深を参照する。着水した浮遊物は水面モデルと同じ地上45 cmの風から推定した表層流に追従する。空き缶は浮かない設定。材料値、寿命、浮力は映像向けの仮定で、流体への反作用や水量・汚れの移動は含まない。3D流体を切った場合は平均風と突風のみを使う。旧 createWindFragments は互換用の解析的な描画モデル。

### 枝への捕捉と吸水

森では幹と枝の描画に用いる変位を使い、枝と小枝の葉群を太さのある線分で近似する。個々の葉の三角形との交差は解かない。捕捉点は線分の番号と内分比で保持する。枝に対する相対風と重さから荷重を見積もり、絡みの深さと素材で決めた保持力に対する超過分を積算して解放する。保持力と緩和時間は実測値ではない。

独立利用では canopy に {a,b,radius} の配列を渡し、両端 a,b の座標を毎刻み更新できる。配列順は固定する。supply の waterFlux は任意の水分供給量（kg/m²/s）で、省略時はゼロ。吸水の上限は乾燥質量と素材ごとの保持比で決まる。濡れは質量、色、加速、枝への荷重に反映する。乾燥は未実装。雨のシーンでは fragmentRain で設定する名目雨量（mm/h）を局所の雨密度で変調する。嵐の既定値は85。0にすると降雨からの供給を切り、着水分は別に扱う。吸水は片方向の推定で、雨や水たまりの水量からは差し引かない。

録画時の --fragment-trace は各フレームの状態、投影位置、乾燥時に対する質量比を .tracks.json に出力する。遮蔽物の裏や画面外も含む。今回の森の引き画は --setback 1.55 --aim-y .8 --fov 48。setback はカメラの後退距離（m）で、指定しないと従来位置。

## 水面の風

3D風速場と格子波が有効なら、地上45 cmの風を128×96点で標本化する。水平風から推定した表層速度で波高と時間増分を移流し、岸の傾斜と風の変動から波を励起する。短い光学的な波紋は着水点付近の現在の流速と経過時間を使ってずらす。風から流速への換算と励起係数は映像用の近似。水量輸送・飛沫には作用しない。poolWind=0 または --no-pool-wind でこの結合だけを停止できる。

python check_pool_wind.py で風の時刻再現と一様流中の波を検査する。静水深16 mm、表層速度±0.14 m/s、0.25秒後の絶対波高の重心移動は全域格子で±34.4 mm、手前で±35.2 mm。これは移流処理の試験で、実際の風から水流への換算精度は未検証。
