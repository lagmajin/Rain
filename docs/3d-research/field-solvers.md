# Learned relaxation for rain and lightning

Run in docs/3d-research. The two switches are independent and default to full.
For the browser use windMode=neural. The periodic FFT branch stays exact.
For standalone lightning use lightning_attachment.py --potential-mode neural.
The forest capture uses the existing full tree or solves the neural tree before loading the page.

The network predicts the residual gain from depth, not the entire field in one evaluation.
train_fields.py fits a six-unit tanh readout through an unrolled red/black stencil.
For a normalized neighbor mode mu, update a += gain*(mu*b-a), then
b += gain*(mu*a-b). Minimize both final residuals plus a small error and
weight penalty. Inference is baked into field-weights.js. The actual field
updates still use the scene mask, spacing and physical right hand side.

Wind uses 22 learned sweeps followed by 8 ordinary SOR sweeps. It has no
runtime convergence guarantee. Potential uses an initial ordinary sweep,
then blocks of 8 learned + 2 ordinary sweeps with the original residual check.
After 100 learned-block sweeps it continues with the original solver.
Residual tolerance does not imply identical stochastic branching.

## Reproduce in PowerShell

Use a JSON file containing [] for the forest. mix_fields.py uses Windows Arial,
FFmpeg drawtext and the standalone 180 m thunder model with relative levels.
Keep the default seed 31 and start time zero for this comparison.

~~~powershell
python compare_fields.py
foreach ($m in 'full','neural') {
  python capture_mesh_scene.py ../../preview/pines.json "../../preview/field-$m.mp4" --background misty_pines --mode storm --sound --seconds 7 --fps 30 --debris 1.3 --lightning --field-probe --wind-mode $m --potential-mode $m
}
python field_probe.py ../../preview/field-full.npz ../../preview/field-neural.npz
python mix_fields.py ../../preview/field-full.mp4 ../../preview/field-neural.mp4
~~~

For the fixed-gain control use --wind-mode full --pressure-iterations 30.
The probe samples 2048 particle slots every eight frames, comparing positions
when the vertical wrap counter agrees. Horizontal wraps can cause outliers.
Wind timing is the median of seven batches of 24 updates plus one blocking
readback per batch, after warmup. It does not measure whole-frame throughput.
The lightning replay uses the full sequence of conductor masks. Its time
includes diagnostics but skips candidate selection. The free runs include it.

## One forest run, seed 31

bench_fields.py rotates the order of three solvers in one context, with three
warmups then twelve batches each of 48 updates + readback. Median ms per
update was 0.698 full, 0.301 fixed30, 0.310 learned30. This includes driver
overhead. In the seven-second captures, mean post-projection divergence RMS
was 7.01e-7, 0.00476, 0.00291 respectively. Versus full, fixed30 and learned30
had vector RMS errors 0.00224 and 0.00139 m/s, particle median offsets 0.52
and 0.84 mm. Lower field error did not improve every trajectory statistic.

With the same conductor masks the full and learned runs used 14437 and 7227
sweeps, taking 19.57 and 9.65 s in one replay with other workloads active.
Dimensionless potential RMS difference was 0.0133. Both free runs connected,
sharing 52 initial edges, then diverging to 622 and 302 total edges. Mean
symmetric nearest vertex distance was 1.90 cells. The local residual threshold
of 0.0002 did not constrain accumulated path differences.

## Tip-local refinement

Use --potential-mode tip in either capture_mesh_scene.py or lightning_attachment.py.
The initial cloud field uses the reference solve once. Before each subsequent
global solve, run 20 ordinary red/black sweeps in a cube of half-width eight
cells around each newly fixed conductor, including upward initiations. Hold
the one-cell halo fixed except at physical boundaries. The learned global
solver still checks the original tolerance. This is a local preconditioner,
not mesh subdivision. The initialization differs from neural too, so this
comparison measures the combined changes.

Run python compare_tips.py for seeds 31, 32, 33. It saves float32 reference
fields under preview/tips (about 300 MB total), replays conductor histories,
and plots the free paths in paths.png. The diagnostic chart uses Windows Arial.
For the movie use the capture commands above with --wind-mode neural on both
sides, --potential-mode full and tip respectively, and then run
python mix_fields.py ../../preview/tips/full.mp4 ../../preview/tips/tip.mp4 --tip.

|Seed|Replay seconds full / neural / tip|Tip RMS neural / tip|Path distance neural / tip|Shared initial edges neural / tip|
|---|---|---|---|---|
|31|12.992 / 7.240 / 5.321|0.00857 / 0.00676|1.898 / 2.001|52 / 52|
|32|11.258 / 8.563 / 6.304|0.00983 / 0.00755|2.446 / 2.367|44 / 36|
|33|16.946 / 7.500 / 6.069|0.00917 / 0.00739|2.224 / 1.319|81 / 96|

Single wall-clock measurements including diagnostics with concurrent rendering.
Tip RMS compares dimensionless potentials within two cells per axis of the
latest growth site against full on fixed histories. Path distance averages
both nearest-vertex directions in 3D grid units on free runs. All nine runs
connected. Better local potential agreement did not guarantee the same tree.
